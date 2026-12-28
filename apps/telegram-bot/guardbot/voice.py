"""Voice-chat player.

A connected Helper account streams the downloaded track into the group's live
voice chat through pytgcalls (ntgcalls + ffmpeg). The bot owns the player panel
and the controls; the helper only joins, plays and leaves - it never writes to
the chat itself. Queues live in memory only: a restart clears them.
"""
from __future__ import annotations

import asyncio
import glob
import logging
import os
import shutil
import tempfile
import time
from collections import deque

log = logging.getLogger(__name__)

MAX_QUEUE = 25

_apps: dict[int, object] = {}      # id(telethon client) -> PyTgCalls
_players: dict[int, "Player"] = {}
_last_errors: dict[int, str] = {}  # chat_id -> last play failure, shown by Check Helper
_bots: dict[int, object] = {}      # chat_id -> the PTB bot serving that group
_bot = None                        # fallback PTB bot (any family bot can see our own groups)
_on_track_end = None               # async cb(chat_id) -> advance + panel refresh
_on_silent = None                  # async cb(chat_id, track) -> re-play a silent stream from a download
_start_locks: dict[int, asyncio.Lock] = {}
_ready: dict[int, float] = {}      # chat_id -> ts: helper already joined + promoted here
_call_owner: dict[int, tuple] = {}  # chat_id -> (id(client), helper uid): one call, one Helper


async def _claim(chat_id: int, cli) -> None:
    """Bind this chat's call to one Helper client for the call's whole life.
    any_client() rotates helpers to spread load, which is right for reads but
    fatal for voice: the engine is per-client, so leave/pause/probe fired at a
    different Helper leaves the playing account stranded inside the call."""
    if _call_owner.get(chat_id, (0,))[0] == id(cli):
        return
    uid = None
    try:
        uid = getattr(await cli.get_me(), "id", None)
    except Exception:  # noqa: BLE001
        pass
    _call_owner[chat_id] = (id(cli), uid)


def _release(chat_id: int) -> None:
    _call_owner.pop(chat_id, None)


def call_owner_uid(chat_id: int) -> int | None:
    """Telegram uid of the Helper owning this chat's call, or None. The helper
    dedupe keeps exactly this account inside and removes every other one."""
    owner = _call_owner.get(chat_id)
    return owner[1] if owner else None


def _start_lock(chat_id: int) -> asyncio.Lock:
    """Serialise starts per chat: two /music calls must never both pass the
    'nothing playing' check - the second play() would hot-swap the first
    track's source right under it."""
    return _start_locks.setdefault(chat_id, asyncio.Lock())


class Player:
    __slots__ = ("queue", "now", "panel_id", "paused", "kb_uid", "kb_reply", "kb_track", "kb_by", "kb_at", "repeat", "chan", "panel_txt", "dm_panels", "dm_media", "dm_kb")

    def __init__(self):
        self.queue = deque()
        self.now = None              # {title, performer, duration, path, tmpdir, url, by, uid, cmd_mid}
        self.panel_id = None
        self.paused = False
        self.kb_uid = None           # the requester whose bottom keyboard carries the controls
        self.kb_reply = None         # message id of the bottom-keyboard carrier under the panel (doubled as "armed" flag)
        self.kb_track = None         # the track the shown controls belong to
        self.kb_by = None            # the requester's mention (selective keyboard remove target)
        self.kb_at = 0               # when the bottom keyboard was armed: idle keyboards expire after an hour
        self.repeat = "off"          # off -> track -> queue
        self.chan = False            # a channel player: only channel admins control it
        self.panel_txt = None        # last panel text sent: skips no-op edits
        self.dm_panels = {}          # {dm chat id: message id} - private control screens to keep in sync
        self.dm_media = set()        # dm chat ids whose panel is a photo card: it takes caption edits, not text edits
        self.dm_kb = {}              # {dm chat id: message id} - the Controls message holding the bottom keyboard


def get(chat_id: int) -> "Player | None":
    return _players.get(chat_id)


def bind(bot, on_track_end, on_silent=None) -> None:
    global _bot, _on_track_end, _on_silent
    _bot, _on_track_end, _on_silent = bot, on_track_end, on_silent
    # every leftover track dir is garbage after a restart - players live in
    # memory, so sweep them instead of letting the temp dir fill the disk
    try:
        for d in glob.glob(os.path.join(tempfile.gettempdir(), "musicq-*")):
            shutil.rmtree(d, ignore_errors=True)
    except Exception:  # noqa: BLE001
        pass


def _bot_for(chat_id: int):
    """The bot that handles this group - family bots only see their own chats,
    so a clone must never lend its handle to another bot's group."""
    return _bots.get(chat_id) or _bot


def new_track(title: str, performer: str, duration: int, path: str,
              tmpdir: str, url: str = "") -> dict:
    return {"title": title, "performer": performer, "duration": duration,
            "path": path, "tmpdir": tmpdir, "url": url, "uid": 0, "cmd_mid": None}


def elapsed(track: dict | None) -> float:
    """Seconds the current track has actually been playing (pauses don't count)."""
    if not track or not track.get("started"):
        return 0.0
    import time
    end = track.get("held") or time.time()
    return max(0.0, end - track["started"])


def cleanup(track) -> None:
    if not track:
        return
    try:
        if track.get("tmpdir"):
            shutil.rmtree(track["tmpdir"], ignore_errors=True)
    except Exception:  # noqa: BLE001
        pass


async def _app(chat_id: int | None = None):
    """(PyTgCalls, telethon client) for this chat's voice work. A chat with a
    live or pending call is pinned to its owning Helper - only a chat nobody
    owns takes the rotated pick."""
    from . import userbot
    if chat_id is not None:
        owner = _call_owner.get(chat_id)
        if owner is not None:
            task = _apps.get(owner[0])
            if task is not None:
                try:
                    return await task
                except BaseException:
                    _release(chat_id)
    cli = await userbot.any_client()
    if cli is None:
        return None
    try:
        from pytgcalls import PyTgCalls
        from pytgcalls import filters as pfl
    except ImportError:
        return None
    key = id(cli)
    task = _apps.get(key)
    if task is None:
        async def _make():
            app = PyTgCalls(cli)
            await app.start()

            @app.on_update(pfl.stream_end())
            async def _ended(client, update):
                try:
                    cid = update.chat_id
                    p = get(cid)
                    if cid == 0 or p is None or p.now is None:
                        return  # ghost end (chat_id=0) or nothing of ours playing
                    # a swapped-out source also emits stream_end while the new
                    # track keeps playing - only a truly idle/ended playback counts
                    from pytgcalls.types import Call
                    try:
                        call = (await client.calls).get(cid)
                        if call is not None and call.playback != Call.Status.IDLE:
                            # ...unless the state is a zombie: a real track that ran
                            # past its full duration + grace ends no matter what
                            # ntgcalls reports. No duration means we cannot
                            # time-bound it - trust the stream_end instead of
                            # ignoring every end forever.
                            dur = (p.now or {}).get("duration") or 0
                            if dur and elapsed(p.now) < dur + 15:
                                return
                    except Exception:  # noqa: BLE001
                        pass
                    if _on_track_end is not None:
                        await _on_track_end(cid)
                except Exception as e:  # noqa: BLE001
                    log.info("voice stream-end handler failed: %s", e)

            return app, cli

        # callers share one startup task: warming the engine during the song
        # search and enqueue()'s own _app() land on the same PyTgCalls
        task = asyncio.get_running_loop().create_task(_make())
        _apps[key] = task
    try:
        return await task
    except BaseException:
        # a failed or cancelled startup must not be cached - the next caller
        # would keep re-awaiting the same dead task and voice stays broken
        # until a restart. Evict so the next call retries cleanly.
        if _apps.get(key) is task:
            _apps.pop(key, None)
        raise


async def _member(cli, chat_id: int) -> bool:
    """True when the Helper is already inside the chat."""
    try:
        peer = await cli.get_entity(chat_id)
        await asyncio.wait_for(cli.get_permissions(peer, "me"), timeout=20)
        return True
    except Exception:  # noqa: BLE001
        return False


async def _call_active(cli, chat_id: int) -> bool:
    """True when the group already runs a voice chat the Helper could join."""
    try:
        from telethon.tl import functions, types
        peer = await cli.get_entity(chat_id)
        if isinstance(peer, types.Channel):
            full = await asyncio.wait_for(
                cli(functions.channels.GetFullChannelRequest(channel=peer)), timeout=20)
        else:
            full = await asyncio.wait_for(
                cli(functions.messages.GetFullChatRequest(chat_id=peer.id)), timeout=20)
        return getattr(getattr(full, "full_chat", None), "call", None) is not None
    except Exception:  # noqa: BLE001
        return False


async def _try_join(cli, chat_id: int) -> str | None:
    """The helper joins the group through a fresh invite link - voice chats
    only accept members, this is the classic assistant-joins-via-invite step.
    Returns None on success, a short failure reason otherwise."""
    bot = _bot_for(chat_id)
    if bot is None:
        return "no bot bound"
    try:
        from telethon.errors import (InviteRequestSentError,
                                     UserAlreadyParticipantError)
        from telethon.tl.functions.messages import ImportChatInviteRequest
        link = await bot.create_chat_invite_link(chat_id)
        h = (link.invite_link or "").rsplit("/", 1)[-1].lstrip("+")
        if not h:
            return "empty invite link"
        try:
            await asyncio.wait_for(cli(ImportChatInviteRequest(h)), timeout=30)
        except UserAlreadyParticipantError:
            pass  # already inside - that is the goal
        except InviteRequestSentError:
            # join-approval group: the link minted a join request instead of a
            # membership - the bot admin can approve the Helper right away
            me = await cli.get_me()
            try:
                await bot.approve_chat_join_request(chat_id, me.id)
            except Exception as e:  # noqa: BLE001
                return f"join approval: {type(e).__name__}"
        await asyncio.sleep(1)  # let the membership land before re-probing
        return None
    except Exception as e:  # noqa: BLE001
        first = e
    # invite route failed - public groups also let the Helper join straight
    # through the username, no invite needed
    try:
        username = (await bot.get_chat(chat_id)).username
        if not username:
            return f"{type(first).__name__}: {first}"
        from telethon.errors import UserAlreadyParticipantError
        from telethon.tl.functions.channels import JoinChannelRequest
        peer = await cli.get_entity(username)
        await asyncio.wait_for(cli(JoinChannelRequest(peer)), timeout=30)
        return None
    except UserAlreadyParticipantError:
        return None
    except Exception as e:  # noqa: BLE001
        log.info("voice join failed in %s: %s / %s", chat_id, first, e)
        return f"{type(first).__name__}: {first}; join: {type(e).__name__}: {e}"


async def _promote(cli, chat_id: int) -> str | None:
    """Grant the Helper the same admin rights the serving bot itself holds
    here - the shared mirror that wipe and mention-all already use, so the
    Helper is always a full admin wherever it works. Returns None on
    success, a short failure reason otherwise."""
    from . import userbot
    bot = _bot_for(chat_id)
    if bot is None:
        return "no bot bound"
    try:
        me = await cli.get_me()
        res = await userbot.promote_in_chat(bot, chat_id, me.id)
        if res is True:
            return None
        return "bot lacks 'Add admins'" if res == "no_rights" else "promote failed"
    except Exception as e:  # noqa: BLE001
        log.info("voice helper promote failed in %s: %s", chat_id, e)
        return f"{type(e).__name__}: {e}"


async def helper_status(chat_id: int | None = None, bot=None) -> str:
    """One-line diagnostics for admins: is a Helper account reachable and
    ready for this chat's voice chat?"""
    if bot is not None and chat_id is not None:
        _bots[chat_id] = bot
    pair = await _app(chat_id)
    if pair is None:
        return "❌ No Helper account is connected - /music sends files only."
    cli = pair[1]
    try:
        me = await cli.get_me()
        who = "@" + me.username if getattr(me, "username", None) else str(getattr(me, "id", ""))
    except Exception:  # noqa: BLE001
        who = "account"
    if chat_id is None:
        return f"✅ Helper connected ({who})."
    err = _last_errors.get(chat_id)
    member = await _member(cli, chat_id)
    if not member:
        out = (f"✅ Helper connected ({who}) - not in this group yet; "
               "it joins by itself on the next /music.")
    else:
        live = await _call_active(cli, chat_id)
        out = (f"✅ Helper connected ({who}) - in the group, "
               + ("voice chat live 🟢" if live else "no live voice chat (the Helper opens one)"))
    try:
        from . import userbot
        miss = await userbot.bot_missing_rights(_bot_for(chat_id), chat_id) if _bot_for(chat_id) else []
    except Exception:  # noqa: BLE001
        miss = []
    if miss:
        out += ("\n⚠️ The bot lacks admin rights, so the Helper gets them too: " + ", ".join(miss)
                + ". Give the bot full admin and the Helper is promoted with all of them.")
    if err:
        out += f"\nLast error: {err[:140]}"
    return out


async def _seat(cli, chat_id: int) -> tuple:
    """Join + promote the Helper, then trust the seat for 30 minutes: repeat
    plays skip the entity/permissions/promote RPCs entirely."""
    join_err = None
    if not await _member(cli, chat_id):
        join_err = await _try_join(cli, chat_id)
    promote_err = None
    if join_err is None:
        promote_err = await _promote(cli, chat_id)
    if join_err is None and promote_err is None:
        _ready[chat_id] = time.time() + 1800
    return join_err, promote_err


async def seat(chat_id: int, bot=None) -> None:
    """Warm the Helper's seat in a chat while the track still resolves, so the
    later enqueue() goes straight to play()."""
    if bot is not None:
        _bots[chat_id] = bot
    if _ready.get(chat_id, 0) > time.time():
        return
    try:
        pair = await _app(chat_id)
        if pair is not None:
            await _claim(chat_id, pair[1])
            await _seat(pair[1], chat_id)
    except Exception as e:  # noqa: BLE001 - warming must never break the caller
        log.info("voice seat warm failed in %s: %s", chat_id, e)


async def _start_track(app, cli, chat_id: int, p: "Player") -> None:
    await _claim(chat_id, cli)
    track = p.queue.popleft()
    from pytgcalls.types import AudioQuality, MediaStream
    # a downloaded file plays local; a stream track hands ffmpeg the source
    # URL directly - no download wait, no length limit
    src = track.get("path") or track.get("stream")
    # resume_at: a dropped connection or a seek restarts the source mid-track
    skip = int(track.get("resume_at") or 0)
    extra = {}
    if skip > 0:
        extra["ffmpeg_parameters"] = f"-ss {skip}"
    if track.get("headers") and not track.get("path"):
        extra["headers"] = track["headers"]
    stream = MediaStream(src, AudioQuality.HIGH,
                         video_flags=MediaStream.Flags.IGNORE, **extra)

    # settle everything up front, then a single play(): every extra play()
    # while already in the call hot-swaps the source, and the killed stream
    # fires a phantom stream_end that looks exactly like track-finished
    join_err = promote_err = None
    seated = _ready.get(chat_id, 0) > time.time()
    if not seated:
        join_err, promote_err = await _seat(cli, chat_id)
    if p.chan and (join_err is not None or promote_err is not None):
        # a channel live stream only accepts admin broadcasters: a plain-member
        # Helper can never play, so skip the doomed play() and report why
        parts = []
        if join_err is not None:
            parts.append(f"join: {join_err}")
        if promote_err is not None:
            parts.append(f"promote: {promote_err}")
        raise RuntimeError("; ".join(parts))
    try:
        await asyncio.wait_for(app.play(chat_id, stream), timeout=60)
        play_err = None
    except Exception as e:  # noqa: BLE001
        play_err = e
    if play_err is not None and seated:
        # a remembered seat can still be stale - the Helper may have been
        # kicked or demoted since: join and promote for real, then retry once
        _ready.pop(chat_id, None)
        join_err, promote_err = await _seat(cli, chat_id)
        if p.chan and (join_err is not None or promote_err is not None):
            parts = []
            if join_err is not None:
                parts.append(f"join: {join_err}")
            if promote_err is not None:
                parts.append(f"promote: {promote_err}")
            raise RuntimeError("; ".join(parts))
        try:
            await asyncio.wait_for(app.play(chat_id, stream), timeout=60)
            play_err = None
        except Exception as e2:  # noqa: BLE001
            play_err = e2
    if play_err is not None:
        parts = []
        if join_err is not None:
            parts.append(f"join: {join_err}")
        if promote_err is not None:
            parts.append(f"promote: {promote_err}")
        parts.append(f"play: {type(play_err).__name__}: {play_err}")
        raise RuntimeError("; ".join(parts)) from play_err
    try:
        await app.unmute(chat_id)
    except Exception:  # noqa: BLE001
        pass
    track["started"] = time.time() - skip
    track.pop("held", None)
    track.pop("resume_at", None)
    p.now = track
    p.paused = False
    if track.get("stream") and not track.get("path"):
        asyncio.get_running_loop().create_task(_audio_watch(app, chat_id, track))


async def _audio_watch(app, chat_id: int, track: dict) -> None:
    """Joining the call proves nothing about sound: a few seconds in, the
    engine must report real played time or the stream is dead air."""
    try:
        await asyncio.sleep(12)
        p = get(chat_id)
        if p is None or p.now is not track or p.paused or _on_silent is None:
            return
        if await app.time(chat_id) >= 3:
            return
        log.info("voice: no audio after 12s in %s (%s) - falling back to a download", chat_id, track.get("title"))
        await _on_silent(chat_id, track)
    except Exception as e:  # noqa: BLE001 - a watchdog must never raise
        log.info("voice audio watch failed in %s: %s", chat_id, e)


async def enqueue(chat_id: int, track: dict, bot=None) -> str:
    """"playing" when the track went straight to the call, "queued" when it
    waits behind the current one, "novoice" when voice play is not possible
    (no helper online, no pytgcalls, join refused)."""
    if bot is not None:
        _bots[chat_id] = bot
    try:
        pair = await _app(chat_id)
    except Exception as e:  # noqa: BLE001 - engine start must never break the file path
        log.info("voice engine start failed: %s", e)
        _last_errors[chat_id] = f"engine: {type(e).__name__}: {e}"
        pair = None
    if pair is None:
        _last_errors.setdefault(chat_id, "engine: no connected Helper or pytgcalls missing")
        return "novoice"
    app, cli = pair
    p = _players.setdefault(chat_id, Player())
    if track.get("chan"):
        p.chan = True   # set before _start_track so any early panel logic sees it
    if len(p.queue) >= MAX_QUEUE:
        return "full"
    p.queue.append(track)
    async with _start_lock(chat_id):
        if p.now is not None:
            return "queued"
        own_track = p.queue[0] is track
        try:
            await _start_track(app, cli, chat_id, p)
        except Exception as e:  # noqa: BLE001
            log.info("voice play failed in %s: %s", chat_id, e)
            _last_errors[chat_id] = f"{type(e).__name__}: {e}"
            if own_track:
                cleanup(track)
                _release(chat_id)
                return "novoice"
            # an earlier queued track was the failure - keep trying the rest
            # so one bad download does not drop everyone else's requests
            while p.queue:
                failed = p.queue[0]
                try:
                    await _start_track(app, cli, chat_id, p)
                    _last_errors.pop(chat_id, None)
                    return "playing" if p.now is track else "queued"
                except Exception as e2:  # noqa: BLE001
                    log.info("voice fallback play failed in %s: %s", chat_id, e2)
                    if failed is track:
                        cleanup(track)
                        _release(chat_id)
                        return "novoice"
                    cleanup(failed)
            _release(chat_id)
            return "queued"  # our track was already consumed+failed above... unreachable
    _last_errors.pop(chat_id, None)
    return "playing" if p.now is track else "queued"


async def played_seconds(chat_id: int) -> float | None:
    """The engine's own played-time for this chat's call, None when there is no
    call or the engine cannot say. A stalled stream keeps reporting the same
    number, which is how a silent freeze is noticed."""
    try:
        pair = await _app(chat_id)
        if pair is None or chat_id not in (await pair[0].calls):
            return None
        return float(await pair[0].time(chat_id))
    except Exception:  # noqa: BLE001
        return None


async def call_alive(chat_id: int) -> bool:
    """True while the Helper's call in this chat is still registered - when it
    drops (kick, crash, closed voice chat) no stream_end may ever arrive, so the
    progress watchdog uses this to notice the silence. An unknown state counts
    as alive: only a confident miss ends the track."""
    try:
        pair = await _app(chat_id)
        if pair is None:
            return True
        return chat_id in (await pair[0].calls)
    except Exception:  # noqa: BLE001
        return True


async def _advance(chat_id: int) -> bool:
    """Play the next queued track, or leave the call. Returns True when a new
    track started."""
    p = get(chat_id)
    if p is None:
        return False
    async with _start_lock(chat_id):
        cleanup(p.now)
        p.now = None
        pair = await _app(chat_id)
        if pair is None:
            return False
        app, cli = pair
        # skip failed tracks instead of draining the queue - one bad download
        # must not cost everyone else their queued songs
        while p.queue:
            failed = p.queue[0]
            try:
                await _start_track(app, cli, chat_id, p)
                return True
            except Exception as e:  # noqa: BLE001
                log.info("voice advance failed in %s: %s", chat_id, e)
                cleanup(failed)  # _start_track already popped it off the queue
        p.paused = False
        try:
            await app.leave_call(chat_id)
        except Exception:  # noqa: BLE001
            pass
        _release(chat_id)
    return False


async def set_repeat(chat_id: int) -> str | None:
    """Cycle the loop mode off -> track -> queue. None when nothing plays."""
    p = get(chat_id)
    if p is None or p.now is None:
        return None
    p.repeat = {"off": "track", "track": "queue", "queue": "off"}[p.repeat]
    return p.repeat


async def shuffle(chat_id: int) -> bool:
    """Randomize the pending queue - the playing track stays untouched."""
    p = get(chat_id)
    if p is None or len(p.queue) < 2:
        return False
    import random
    q = list(p.queue)
    random.shuffle(q)
    p.queue = deque(q)
    return True


async def seek(chat_id: int, seconds: float) -> bool:
    """Jump the playing track to an absolute position by restarting its source
    there (ffmpeg -ss). Past the end it simply moves on to the next track."""
    p = get(chat_id)
    t = p.now if p else None
    if t is None:
        return False
    seconds = max(0, int(seconds))
    dur = t.get("duration") or 0
    if dur and seconds >= dur - 2:
        return await _advance(chat_id)
    if not (t.get("path") or t.get("stream")):
        return False
    nt = dict(t)
    nt["resume_at"] = seconds
    t["tmpdir"] = None   # the copy owns the downloaded file now
    p.queue.appendleft(nt)
    paused = p.paused
    ok = await _advance(chat_id)
    if ok and paused:
        await pause_toggle(chat_id)
    return ok


async def pause_toggle(chat_id: int) -> bool | None:
    """Returns the new paused state, or None when nothing is playing."""
    p = get(chat_id)
    pair = await _app(chat_id)
    if p is None or p.now is None or pair is None:
        return None
    app = pair[0]
    # the same lock _advance/stop take: without it a pause can land on a
    # track that is mid-swap and stamp 'held' onto the wrong p.now
    async with _start_lock(chat_id):
        if p.now is None:
            return None
        try:
            import time
            if p.paused:
                await app.resume(chat_id)
                held = p.now.pop("held", None)
                if held:
                    p.now["started"] += time.time() - held  # shift start so the pause never counts
                p.paused = False
            else:
                await app.pause(chat_id)
                p.now["held"] = time.time()
                p.paused = True
        except Exception:  # noqa: BLE001
            return None
    return p.paused


async def stop(chat_id: int) -> None:
    p = get(chat_id)
    if p is None:
        return
    async with _start_lock(chat_id):
        cleanup(p.now)
        p.now = None
        p.paused = False
        while p.queue:
            cleanup(p.queue.popleft())
        pair = await _app(chat_id)
        if pair is not None:
            try:
                await pair[0].leave_call(chat_id)
            except Exception:  # noqa: BLE001
                pass
        _release(chat_id)


def queue_lines(p: "Player", limit: int = 10) -> list[str]:
    lines = []
    for i, t in enumerate(list(p.queue)[:limit], start=1):
        lines.append(f"{i}. {t['title']}")
    if len(p.queue) > limit:
        lines.append(f"… +{len(p.queue) - limit}")
    return lines


def make_track_dir() -> str:
    return tempfile.mkdtemp(prefix="musicq-")
