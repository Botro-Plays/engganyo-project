"""Music commands for group voice chats and channel voice chats.

Groups: members use /play when the group admin allows it.
Channels: subscribers cannot send bot commands, so channel admins control playback from private chat with /cplay.
"""
from __future__ import annotations

import logging
import re

from telegram.constants import ChatMemberStatus
from telegram.error import TelegramError

from .. import config, database
from ..core import perms as P
from ..core.registry import command
from ..core.utils import esc, fmt_dur, fullname, mention
from ..lang import tr, ui
from .. import music as music_mod
from ..music import MusicError, engine

log = logging.getLogger(__name__)
_CH_REF = re.compile(r"^(?:https?://)?(?:t\.me/)?@?([A-Za-z0-9_]{5,64})$|^(-100\d{5,})$")


def _staff(perms) -> bool:
    return perms.level >= 3 or perms.can("manage")


def _settings(chat_id: int) -> dict:
    return database.get().settings(chat_id)["music"]


def _allowed_to_play(perms, m: dict) -> bool:
    return bool(m.get("on")) and (m.get("who") == "all" or _staff(perms))


def _duration(secs: int) -> str:
    return fmt_dur(secs) if secs else "?"


def _requester(user) -> str:
    return mention(user.id, fullname(user)) if user else "?"


async def _error(msg, chat_id: int, e: MusicError):
    await msg.reply_text(tr(chat_id, e.key, **e.params))


async def _play(update, ctx, chat_id: int, query: str, perms=None, private_reply=False):
    msg, user = update.effective_message, update.effective_user
    lang_chat = None if private_reply else chat_id
    m = _settings(chat_id)
    if perms is not None and not _allowed_to_play(perms, m):
        return await msg.reply_text(tr(lang_chat, "MUSIC_ADMIN_ONLY" if m.get("on") else "MUSIC_OFF"))
    if not m.get("on"):
        return await msg.reply_text(tr(lang_chat, "MUSIC_OFF"))
    if not query.strip():
        return await msg.reply_text(tr(lang_chat, "MUSIC_USAGE"))
    if len(query.strip()) > 500:
        return await msg.reply_text(tr(lang_chat, "MUSIC_NOT_FOUND"))
    wait = await msg.reply_text(tr(lang_chat, "MUSIC_SEARCHING"))
    if not engine.configured():
        return await _play_audio(ctx, msg, user, chat_id, lang_chat, query, m, wait)
    try:
        track = await engine.find_track(query, _requester(user), user.id)
        if m.get("max_duration") and track.duration > int(m["max_duration"]):
            raise MusicError("MUSIC_TOO_LONG", limit=fmt_dur(int(m["max_duration"])))
        state, pos = await engine.play(chat_id, track, int(m.get("limit") or 20))
    except MusicError as e:
        await _error(msg, lang_chat, e)
        return
    finally:
        try:
            await wait.delete()
        except TelegramError:
            pass
    key = "MUSIC_PLAYING" if state == "playing" else "MUSIC_QUEUED"
    await msg.reply_text(tr(lang_chat, key, title=esc(track.title), duration=_duration(track.duration), user=track.requested_by, n=pos))


async def _play_audio(ctx, msg, user, chat_id: int, lang_chat, query: str, m: dict, wait):
    """No assistant account: the bot downloads the song and posts it as a regular audio message."""
    audio = None
    try:
        limit_s = int(m.get("max_duration") or 0) or music_mod.AUDIO_MAX_SECONDS
        audio = await music_mod.fetch_audio(chat_id, query, limit_s, int(m.get("limit") or 20))
        caption = tr(lang_chat, "MUSIC_PLAYING", title=esc(audio.title), duration=_duration(audio.duration), user=_requester(user), n=0)
        in_group = msg.chat.type != "private"
        with open(audio.path, "rb") as fh:
            await ctx.bot.send_audio(chat_id=chat_id, audio=fh, title=audio.title[:100], performer=audio.performer or None,
                                     duration=audio.duration or None, caption=caption[:1000], parse_mode="HTML",
                                     filename=f"{audio.title[:60]}.mp3", reply_to_message_id=msg.message_id if in_group else None,
                                     allow_sending_without_reply=True if in_group else None)
        if not in_group:
            await msg.reply_text(tr(lang_chat, "MUSIC_PLAYING", title=esc(audio.title), duration=_duration(audio.duration), user=_requester(user), n=0))
    except MusicError as e:
        await _error(msg, lang_chat, e)
    except TelegramError as e:
        log.info("music audio send failed: %s", e)
        await _error(msg, lang_chat, MusicError("MUSIC_NOT_FOUND"))
    finally:
        if audio is not None:
            audio.cleanup()
        try:
            await wait.delete()
        except TelegramError:
            pass


def _split_channel_args(args: str) -> tuple[str, str]:
    parts = (args or "").strip().split(None, 1)
    return (parts[0] if parts else "", parts[1] if len(parts) > 1 else "")


async def _channel(update, ctx, args: str, need_query: bool = False):
    msg, user = update.effective_message, update.effective_user
    ref, rest = _split_channel_args(args)
    m = _CH_REF.match(ref or "")
    if not m:
        await msg.reply_text(tr(None, "MUSIC_CHANNEL_BAD"))
        return None, ""
    target = m.group(1) or int(m.group(2))
    if m.group(1):
        target = "@" + target.lstrip("@")
    try:
        chat = await ctx.bot.get_chat(target)
    except TelegramError:
        await msg.reply_text(tr(None, "MUSIC_CHANNEL_BAD"))
        return None, ""
    if chat.type != "channel":
        await msg.reply_text(tr(None, "MUSIC_CHANNEL_BAD"))
        return None, ""
    try:
        member = await ctx.bot.get_chat_member(chat.id, user.id)
    except TelegramError:
        member = None
    if not member or member.status not in (ChatMemberStatus.ADMINISTRATOR, ChatMemberStatus.OWNER):
        await msg.reply_text(tr(None, "MUSIC_CHANNEL_ADMIN"))
        return None, ""
    database.get().ensure_chat(chat.id, chat.title or "", "channel", owner_id=user.id)
    if need_query and not rest.strip():
        await msg.reply_text(tr(None, "MUSIC_CUSAGE"))
        return None, ""
    return chat, rest


async def _channel_status(update, ctx, args: str):
    chat, rest = await _channel(update, ctx, args)
    if chat is None:
        return None, ""
    return chat, rest


@command("play", "p", role="👥", desc="Play a YouTube song in the group voice chat")
async def cmd_play(update, ctx, args):
    chat = update.effective_chat
    if chat.type == "private":
        return await update.effective_message.reply_text(tr(None, "MUSIC_GROUP_ONLY"))
    perms = await P.sender_perms(update, ctx)
    await _play(update, ctx, chat.id, args, perms)


@command("queue", "q", role="👥", desc="Show the music queue")
async def cmd_queue(update, ctx, args):
    msg, chat = update.effective_message, update.effective_chat
    if chat.type == "private":
        return await msg.reply_text(tr(None, "MUSIC_GROUP_ONLY"))
    m = _settings(chat.id)
    if not m.get("on"):
        return await msg.reply_text(tr(chat.id, "MUSIC_OFF"))
    cur, q, paused = engine.status(chat.id)
    if not cur:
        return await msg.reply_text(tr(chat.id, "MUSIC_QUEUE_EMPTY"))
    lines = [f"▶️ <a href=\"{esc(cur.webpage_url)}\">{esc(cur.title)}</a> · {_duration(cur.duration)}" + (" · ⏸" if paused else "")]
    for i, t in enumerate(q[:20], 1):
        lines.append(f"{i}. <a href=\"{esc(t.webpage_url)}\">{esc(t.title)}</a> · {_duration(t.duration)}")
    if len(q) > 20:
        lines.append(f"… +{len(q) - 20}")
    await msg.reply_text(tr(chat.id, "MUSIC_QUEUE", items="\n".join(lines)), disable_web_page_preview=True)


@command("nowplaying", "np", role="👥", desc="Show the song playing now")
async def cmd_now(update, ctx, args):
    msg, chat = update.effective_message, update.effective_chat
    if chat.type == "private":
        return await msg.reply_text(tr(None, "MUSIC_GROUP_ONLY"))
    cur, q, paused = engine.status(chat.id)
    if not cur:
        return await msg.reply_text(tr(chat.id, "MUSIC_NOW_NONE"))
    await msg.reply_text(tr(chat.id, "MUSIC_PLAYING", title=esc(cur.title), duration=_duration(cur.duration), user=cur.requested_by))


async def _control(update, ctx, key: str, fn, *args, **fmt):
    msg, chat = update.effective_message, update.effective_chat
    if chat.type == "private":
        return await msg.reply_text(tr(None, "MUSIC_GROUP_ONLY"))
    perms = await P.sender_perms(update, ctx)
    if not _staff(perms):
        return await msg.reply_text(tr(chat.id, "NO_PERMISSION"))
    try:
        ok = await fn(chat.id, *args)
    except MusicError as e:
        return await _error(msg, chat.id, e)
    if ok:
        await msg.reply_text(tr(chat.id, key, **fmt))
    else:
        await msg.reply_text(tr(chat.id, "MUSIC_NOW_NONE"))


@command("skip", role="👮", desc="Skip the current song")
async def cmd_skip(update, ctx, args):
    await _control(update, ctx, "MUSIC_SKIPPED", engine.skip)


@command("stop", role="👮", desc="Stop music and clear the queue")
async def cmd_stop(update, ctx, args):
    await _control(update, ctx, "MUSIC_STOPPED", engine.leave)


@command("pause", role="👮", desc="Pause the music")
async def cmd_pause(update, ctx, args):
    await _control(update, ctx, "MUSIC_PAUSED", engine.pause)


@command("resume", role="👮", desc="Resume the music")
async def cmd_resume(update, ctx, args):
    await _control(update, ctx, "MUSIC_RESUMED", engine.resume)


@command("volume", role="👮", desc="Set voice-chat volume")
async def cmd_volume(update, ctx, args):
    try:
        vol = int((args or "").strip())
    except ValueError:
        vol = 0
    if not 1 <= vol <= 200:
        return await update.effective_message.reply_text(tr(update.effective_chat.id, "MUSIC_VALUE_BAD"))
    await _control(update, ctx, "MUSIC_VOLUME", engine.volume, vol, n=vol)


def _music_status(chat_id: int, lang_chat=None) -> str:
    m = _settings(chat_id)
    status = ui(lang_chat, "On") if m.get("on") else ui(lang_chat, "Off")
    who = ui(lang_chat, "Everyone") if m.get("who") == "all" else ui(lang_chat, "Admins")
    return tr(lang_chat, "MUSIC_STATUS", status=status, who=who, limit=m.get("limit", 20),
              max=fmt_dur(int(m.get("max_duration") or 0)), volume=int(m.get("volume") or 100))


async def _set_music(chat_id: int, args: str) -> bool:
    d = database.get()
    parts = (args or "").strip().lower().split(None, 1)
    if not parts:
        return False
    key, val = parts[0], parts[1] if len(parts) > 1 else ""
    if key in ("on", "off"):
        d.set_path(chat_id, "music.on", key == "on")
    elif key in ("admins", "admin", "staff"):
        d.set_path(chat_id, "music.who", "admins")
    elif key in ("everyone", "all", "users"):
        d.set_path(chat_id, "music.who", "all")
    elif key in ("limit", "queue"):
        try:
            n = int(val)
        except ValueError:
            return False
        if not 1 <= n <= 100:
            return False
        d.set_path(chat_id, "music.limit", n)
    elif key in ("duration", "length", "max"):
        try:
            n = int(val)
        except ValueError:
            return False
        if not 60 <= n <= 14400:
            return False
        d.set_path(chat_id, "music.max_duration", n)
    elif key == "volume":
        try:
            n = int(val)
        except ValueError:
            return False
        if not 1 <= n <= 200:
            return False
        d.set_path(chat_id, "music.volume", n)
    else:
        return False
    return True


@command("music", role="👮", desc="Music status or settings: on, off, admins, everyone, limit, duration, volume")
async def cmd_music(update, ctx, args):
    msg, chat = update.effective_message, update.effective_chat
    if chat.type == "private":
        return await msg.reply_text(tr(None, "MUSIC_GROUP_ONLY"))
    perms = await P.sender_perms(update, ctx)
    if not _staff(perms):
        return await msg.reply_text(tr(chat.id, "NO_PERMISSION"))
    if args.strip():
        if not await _set_music(chat.id, args):
            return await msg.reply_text(tr(chat.id, "MUSIC_VALUE_BAD"))
        await msg.reply_text(tr(chat.id, "MUSIC_SET"))
    await msg.reply_text(_music_status(chat.id))


# Channel voice chats: commands run in private because subscribers cannot write commands in a channel.
@command("cplay", role="👮", desc="Play YouTube audio in a channel voice chat", private=True)
async def cmd_cplay(update, ctx, args):
    chat, query = await _channel(update, ctx, args, need_query=True)
    if chat is None:
        return
    await _play(update, ctx, chat.id, query, private_reply=True)


@command("cqueue", role="👮", desc="Show a channel music queue", private=True)
async def cmd_cqueue(update, ctx, args):
    chat, _ = await _channel_status(update, ctx, args)
    if chat is None:
        return
    cur, q, paused = engine.status(chat.id)
    if not cur:
        return await update.effective_message.reply_text(tr(None, "MUSIC_QUEUE_EMPTY"))
    lines = [f"▶️ <a href=\"{esc(cur.webpage_url)}\">{esc(cur.title)}</a> · {_duration(cur.duration)}" + (" · ⏸" if paused else "")]
    lines += [f"{i}. <a href=\"{esc(t.webpage_url)}\">{esc(t.title)}</a> · {_duration(t.duration)}" for i, t in enumerate(q[:20], 1)]
    await update.effective_message.reply_text(tr(None, "MUSIC_QUEUE", items="\n".join(lines)), disable_web_page_preview=True)


async def _channel_control(update, ctx, args, key: str, fn, *extra, **fmt):
    chat, _ = await _channel_status(update, ctx, args)
    if chat is None:
        return
    try:
        ok = await fn(chat.id, *extra)
    except MusicError as e:
        return await _error(update.effective_message, None, e)
    await update.effective_message.reply_text(tr(None, key if ok else "MUSIC_NOW_NONE", **fmt))


@command("cskip", role="👮", desc="Skip channel music", private=True)
async def cmd_cskip(update, ctx, args):
    await _channel_control(update, ctx, args, "MUSIC_SKIPPED", engine.skip)


@command("cstop", role="👮", desc="Stop channel music", private=True)
async def cmd_cstop(update, ctx, args):
    await _channel_control(update, ctx, args, "MUSIC_STOPPED", engine.leave)


@command("cpause", role="👮", desc="Pause channel music", private=True)
async def cmd_cpause(update, ctx, args):
    await _channel_control(update, ctx, args, "MUSIC_PAUSED", engine.pause)


@command("cresume", role="👮", desc="Resume channel music", private=True)
async def cmd_cresume(update, ctx, args):
    await _channel_control(update, ctx, args, "MUSIC_RESUMED", engine.resume)


@command("cvolume", role="👮", desc="Set channel music volume", private=True)
async def cmd_cvolume(update, ctx, args):
    ref, val = _split_channel_args(args)
    try:
        vol = int(val)
    except ValueError:
        vol = 0
    if not 1 <= vol <= 200:
        return await update.effective_message.reply_text(tr(None, "MUSIC_VALUE_BAD"))
    await _channel_control(update, ctx, ref, "MUSIC_VOLUME", engine.volume, vol, n=vol)


@command("cmusic", role="👮", desc="Channel music settings: @channel on, off, admins, everyone, limit, duration, volume", private=True)
async def cmd_cmusic(update, ctx, args):
    chat, rest = await _channel(update, ctx, args)
    if chat is None:
        return
    if rest.strip():
        if not await _set_music(chat.id, rest):
            return await update.effective_message.reply_text(tr(None, "MUSIC_VALUE_BAD"))
        await update.effective_message.reply_text(tr(None, "MUSIC_SET"))
    await update.effective_message.reply_text(_music_status(chat.id, lang_chat=None))
