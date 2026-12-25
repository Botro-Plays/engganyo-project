"""Music: /music <song> - plays the track in the group's live voice chat
through the Helper userbot (pytgcalls), with a real player panel: pause,
next, stop, queue. When no voice play is possible (no Helper online, no
voice chat it can reach) the bot sends the audio file instead - the search
runs on YouTube through yt-dlp first, global Telegram audio search second.
"""
from __future__ import annotations

import asyncio
import glob
import json
import logging
import os
import random
import re
import tempfile
import threading
import time
from concurrent.futures import ThreadPoolExecutor

from telegram import InlineKeyboardButton as B, InlineKeyboardMarkup, ReplyKeyboardRemove, Update
from telegram.constants import ParseMode
from telegram.error import RetryAfter, TelegramError
from telegram.ext import CallbackQueryHandler, ContextTypes

from .. import database, userbot, voice
from ..core.punish import say
from ..core.registry import action, command, on_input
from ..core.utils import esc, fullname, mention, now
from ..lang import tr

log = logging.getLogger(__name__)

# yt-dlp calls block for tens of seconds; they get their own pool so concurrent
# resolves can never starve the default executor that cards/nsfw/translator use.
_MUSIC_POOL = ThreadPoolExecutor(max_workers=4, thread_name_prefix="music")


async def _music_thread(fn, timeout: float, cancel: threading.Event | None = None):
    """wait_for cancels the asyncio future but NOT the worker thread: a
    timed-out yt-dlp download would keep filling the disk in the background.
    Callers pass an Event the worker polls so the real work aborts too."""
    try:
        return await asyncio.wait_for(
            asyncio.get_running_loop().run_in_executor(_MUSIC_POOL, fn), timeout=timeout)
    except BaseException:
        if cancel is not None:
            cancel.set()
        raise

PROGRESS_EVERY = 5     # seconds between panel edits while a track plays:
                       # ~20 msgs/min is the per-chat bot cap, one edit a second
                       # saturates it and queues every real reply behind retries
ALIVE_EVERY = 16       # seconds between "is the call still alive" checks
_progress_tasks: dict[int, asyncio.Task] = {}
_played_at: dict[int, tuple[float, float]] = {}   # chat_id -> (engine played seconds, probed at)
_played_none: dict[int, float] = {}               # chat_id -> since when the engine stopped reporting played time
_panel_locks: dict[int, asyncio.Lock] = {}   # serialize _show_panel: a tick and a callback must never repost at once

RESULTS = 6          # hits to try in order until one downloads and sends
MAX_SECONDS = 600    # uploads longer than 10 minutes are too slow to send as files
VC_MAX_SECONDS = 0   # voice chat streams the source URL - no duration cap at all
DL_MAX_SECONDS = 3600  # downloads are only a fallback: longer tracks stream or fail
MAX_BYTES = 45 * 1024 * 1024   # stay under the 50 MB Bot-API upload cap
VC_MAX_BYTES = 2 * 1024 * 1024 * 1024   # disk-safety for the rare download fallback
DISK_MIN_FREE = 300 * 1024 * 1024  # never start a download on a nearly-full disk
CACHE_MAX = 5000     # file_id rows kept in the kv table (each is ~100 bytes)
_YT_LINK = re.compile(
    r"(?<![\w.-])(?:https?://)?(?:www\.|m\.|music\.)?"
    r"(?:youtube\.com/(?:watch|shorts|live|embed)|youtu\.be/)[\w?&=%./#-]*",
    re.I)


def _cache_get(key: str) -> dict | None:
    try:
        v = database.get().kv_get(key)
        return v if isinstance(v, dict) and v.get("f") else None
    except Exception:  # noqa: BLE001
        return None


def _cache_put(key: str, msg, title: str, performer: str, duration: int):
    """Telegram keeps the uploaded file forever; we keep only its file_id so a
    second request for the same track never downloads again."""
    fid = getattr(getattr(msg, "audio", None), "file_id", None)
    if not fid:
        return
    try:
        db = database.get()
        db.kv_set(key, {"f": fid, "t": title, "p": performer, "d": duration})
        if random.random() < 0.01:
            db.x("DELETE FROM kv WHERE key LIKE 'mu:%' AND rowid NOT IN "
                 "(SELECT rowid FROM kv WHERE key LIKE 'mu:%' ORDER BY rowid DESC LIMIT ?)",
                 (CACHE_MAX,))
            db.kv_uncache("mu:")
    except Exception:  # noqa: BLE001
        pass


_BAD_TITLE = ("lyric", "karaoke", "cover", "sped up", "speed up", "slowed",
              "reverb", "nightcore", "8d audio", "1 hour", "10 hours", "loop",
              "remix", "fan made", "amv", "bass boosted", "tiktok")


def _track_penalty(e: dict) -> int:
    """Lower is a more accurate real track: official/Topic/VEVO first,
    lyric/cover/sped-up uploads last (still usable when nothing better exists)."""
    title = (e.get("title") or "").lower()
    chan = (e.get("uploader") or e.get("channel") or "").lower()
    pen = sum(2 for bad in _BAD_TITLE if bad in title)
    if "live" in title:
        pen += 2
    if "official" in title or "vevo" in chan or chan.endswith("- topic"):
        pen -= 2
    return pen


def _clean_title(title: str) -> str:
    """'Song (Official Music Video)' -> 'Song': tag tails clutter the panel."""
    t = re.sub(r"\s*[\(\[][^()\[\]]*(official|lyrics?|audio|video|visuali[sz]er|"
               r"hd|hq|4k|remaster|music video|mtv|lyrical|color coded|eng)[^()\[\]]*[\)\]]",
               "", title, flags=re.I)
    return (t.strip() or title)[:64]


def _yt_opts(**extra):
    return {"quiet": True, "noplaylist": True, "noprogress": True,
            "socket_timeout": 15, "retries": 2, "extractor_retries": 2, **extra}


_SEARCH_TTL, _PROBE_TTL = 600, 900   # seconds: repeat requests answer instantly
_search_cache: dict = {}
_probe_cache: dict = {}
_ok_cache: dict = {}                 # stream URL digest -> ts: the test decode was already passed


def _cache_take(cache: dict, key, ttl: int):
    hit = cache.get(key)
    if hit and time.time() - hit[0] < ttl:
        return hit[1]
    cache.pop(key, None)
    return None


def _cache_put_mem(cache: dict, key, value, cap: int = 200) -> None:
    if len(cache) >= cap:
        for k in sorted(cache, key=lambda k: cache[k][0])[: cap // 4]:
            cache.pop(k, None)
    cache[key] = (time.time(), value)


async def _yt_search(query: str, limit: int) -> list | None:
    """ytsearch metadata (no download): [{id,title,duration,...}], [] on
    failure, None when yt-dlp is not installed."""
    try:
        import yt_dlp
    except ImportError:
        return None
    ckey = f"{limit}:{query.strip().lower()}"
    cached = _cache_take(_search_cache, ckey, _SEARCH_TTL)
    if cached is not None:
        return cached
    try:
        def _run():
            with yt_dlp.YoutubeDL(_yt_opts(extract_flat=True)) as ydl:
                return ydl.extract_info(f"ytsearch{limit}:{query}", download=False)
        info = await _music_thread(_run, 20)
        found = [e for e in (info or {}).get("entries") or [] if e]
        if found:
            _cache_put_mem(_search_cache, ckey, found)
        return found
    except Exception as e:  # noqa: BLE001
        log.info("yt music search failed: %s", e)
        return []


async def _yt_download(entry: dict, workdir: str, max_bytes: int = MAX_BYTES,
                       timeout: int = 600) -> tuple[str | None, dict]:
    """Download bestaudio without conversion (no ffmpeg in the image).
    Returns (file_path, info) or (None, {})."""
    import yt_dlp
    url = entry.get("url") or (f"https://www.youtube.com/watch?v={entry['id']}" if entry.get("id") else None)
    if not url:
        return None, {}
    import shutil
    try:
        if shutil.disk_usage(workdir).free < DISK_MIN_FREE:
            log.info("music download refused: low disk space")
            return None, {}
    except OSError:
        return None, {}
    cancel = threading.Event()

    def _abort(d):
        if cancel.is_set():
            raise yt_dlp.utils.DownloadCancelled("music download timed out")

    opts = _yt_opts(
        format="bestaudio[ext=m4a]/bestaudio",
        outtmpl=os.path.join(workdir, "%(id)s.%(ext)s"),
        max_filesize=max_bytes,
        progress_hooks=[_abort],
    )
    try:
        def _run():
            with yt_dlp.YoutubeDL(opts) as ydl:
                return ydl.extract_info(url, download=True)
        info = await _music_thread(_run, timeout, cancel)
    except Exception as e:  # noqa: BLE001
        log.info("yt music download failed: %s", e)
        return None, {}
    files = [f for f in glob.glob(os.path.join(workdir, "*"))
             if 0 < os.path.getsize(f) <= max_bytes]
    return (files[0], info or {}) if files else (None, {})


async def _send(ctx, chat_id: int, reply_to: int, path: str, title: str,
                performer: str, duration: int):
    ext = os.path.splitext(path)[1] or ".m4a"
    try:
        with open(path, "rb") as f:
            return await ctx.bot.send_audio(
                chat_id, audio=f, filename=f"{title[:48]}{ext}", title=title[:64],
                performer=(performer or "")[:64], duration=duration or None)
    except (TelegramError, OSError) as e:
        log.info("music send failed: %s", e)
        return None


async def _send_cached(ctx, chat_id: int, reply_to: int, hit: dict) -> bool:
    try:
        await ctx.bot.send_audio(
            chat_id, audio=hit["f"], title=(hit.get("t") or "")[:64],
            performer=(hit.get("p") or "")[:64], duration=hit.get("d") or None)
        return True
    except (TelegramError, OSError) as e:
        log.info("music cached send failed: %s", e)
        return False


def _tg_meta(m):
    """(title, performer, seconds) from a Telethon audio message."""
    title = performer = None
    duration = 0
    for a in getattr(getattr(m, "audio", None), "attributes", []) or []:
        if getattr(a, "title", None):
            title = a.title
        if getattr(a, "performer", None):
            performer = a.performer
        if getattr(a, "duration", 0):
            duration = a.duration
    if not title:
        title = ((getattr(m, "message", "") or "").strip() or "Music")[:64]
    return title[:64], (performer or "")[:64], duration


async def _yt_probe(url: str, fresh: bool = False) -> dict | None:
    """Full info WITHOUT downloading: the direct audio URL for streaming.
    fresh=True skips the short cache - a resume needs a brand-new URL."""
    try:
        import yt_dlp
    except ImportError:
        return None
    if not fresh:
        cached = _cache_take(_probe_cache, url, _PROBE_TTL)
        if cached is not None:
            return cached
    try:
        def _run():
            with yt_dlp.YoutubeDL(_yt_opts(format="bestaudio[ext=m4a]/bestaudio")) as ydl:
                return ydl.extract_info(url, download=False)
        info = await _music_thread(_run, 20)
        if info:
            _cache_put_mem(_probe_cache, url, info)
        return info
    except Exception as e:  # noqa: BLE001
        log.info("yt stream probe failed: %s", e)
        return None


def _stream_url(info: dict) -> str | None:
    """The direct http(s) media URL inside an extracted info dict."""
    u = info.get("url")
    if isinstance(u, str) and u.startswith("http"):
        return u
    for f in reversed(info.get("formats") or []):
        u = f.get("url")
        if f.get("acodec") not in (None, "none") and isinstance(u, str) and u.startswith("http"):
            return u
    return None


async def _stream_ok(url: str, headers: dict | None) -> bool:
    """Decode 4 seconds of the stream before trusting it: a URL ffmpeg cannot
    read (403, expired, token-gated) would 'play' as pure silence."""
    args = ["ffmpeg", "-v", "error", "-nostdin", "-t", "2",
            "-reconnect", "1", "-reconnect_streamed", "1"]
    if headers:
        args += ["-headers", "".join(f"{k}: {v}\r\n" for k, v in headers.items())]
    args += ["-i", url, "-vn", "-f", "null", "-"]
    try:
        proc = await asyncio.create_subprocess_exec(
            *args, stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.PIPE)
    except FileNotFoundError:
        return True   # no ffmpeg here to test with - the call engine will tell
    try:
        _, err = await asyncio.wait_for(proc.communicate(), timeout=15)
    except asyncio.TimeoutError:
        proc.kill()
        await proc.wait()   # reap it - a killed child left unwaited stays a zombie
        return False
    if proc.returncode != 0:
        log.info("stream test decode failed: %s", (err or b"")[-200:].decode("utf-8", "replace"))
    return proc.returncode == 0


async def _yt_track(e: dict, limit: int, cap: int, stream: bool = False,
                    download: bool = True) -> dict | None:
    """Shape one yt entry into a track, or None. Stream mode probes the direct
    URL instead of downloading - playback starts in seconds and a voice chat
    runs for as long as the source streams (hours, no cap)."""
    dur = int(e.get("duration") or 0)
    if limit and dur > limit:
        return None
    info = None
    if stream:
        src = e.get("url") or (f"https://www.youtube.com/watch?v={e['id']}" if e.get("id") else None)
        info = await _yt_probe(src) if src else None
        surl = _stream_url(info or {})
        if surl and _cache_take(_ok_cache, surl[:200], _PROBE_TTL):
            pass   # this exact stream was test-decoded minutes ago - still good
        elif surl and not await _stream_ok(surl, (info or {}).get("http_headers")):
            surl = None   # unreadable stream: download it instead of playing silence
        elif surl:
            _cache_put_mem(_ok_cache, surl[:200], True)
        if surl:
            real = int(info.get("duration") or 0) or dur
            if limit and real > limit:
                return None
            title = _clean_title(e.get("title") or info.get("title") or "Music")
            performer = (e.get("uploader") or e.get("channel") or info.get("uploader") or "")
            if performer.endswith(" - Topic"):
                performer = performer[:-8]
            vid = e.get("id") or info.get("id")
            track = voice.new_track(title, performer[:64], real, "", None,
                                    url=f"https://www.youtube.com/watch?v={vid}" if vid else "")
            track["stream"] = surl
            track["headers"] = info.get("http_headers") or None
            track["key"] = f"mu:yt:{vid}" if vid else None
            return track
        # no usable stream URL - fall through to the download path
        if not download:
            return None
    # a multi-hour file can fill the disk before it finishes: long tracks must
    # stream, the download fallback is only for normal-length audio
    real = int((info or {}).get("duration") or 0) or dur
    if real > DL_MAX_SECONDS:
        return None
    try:
        tmpdir = voice.make_track_dir()
    except OSError:
        return None
    path, info = await _yt_download(e, tmpdir, cap, timeout=300)
    real_dur = int(info.get("duration") or 0) or dur
    # pasted links arrive with no duration metadata: check the real one
    # after the download so an over-limit video does not slip through
    if not path or (limit and real_dur > limit):
        import shutil
        shutil.rmtree(tmpdir, ignore_errors=True)
        return None
    title = _clean_title(e.get("title") or info.get("title") or "Music")
    performer = (e.get("uploader") or e.get("channel") or info.get("uploader") or "")
    if performer.endswith(" - Topic"):
        performer = performer[:-8]
    performer = performer[:64]
    vid = e.get("id") or info.get("id")
    track = voice.new_track(title, performer, dur or int(info.get("duration") or 0),
                            path, tmpdir, url=f"https://www.youtube.com/watch?v={vid}" if vid else "")
    track["key"] = f"mu:yt:{vid}" if vid else None
    return track


async def _first_stream(cands: list, limit: int, cap: int) -> dict | None:
    """Probe candidates at once; the first whose stream passes the test decode
    wins. Gathering all of them first let one slow loser delay a ready match."""
    tasks = [asyncio.ensure_future(
        _yt_track(e, limit, cap, stream=True, download=False)) for e in cands]
    try:
        pending = set(tasks)
        while pending:
            done, pending = await asyncio.wait(pending, return_when=asyncio.FIRST_COMPLETED)
            for t in done:
                try:
                    tr = t.result()
                except Exception:  # noqa: BLE001
                    tr = None
                if isinstance(tr, dict):
                    return tr
    finally:
        for t in tasks:
            t.cancel()
    return None


async def _yt_serial(ranked: list, limit: int, cap: int) -> dict | None:
    """Last-ditch downloads, best-ranked first, bounded to two entries - the
    old loop walked every result with half-hour timeouts each."""
    for e in ranked[:2]:
        try:
            track = await _yt_track(e, limit, cap)
        except Exception:  # noqa: BLE001
            track = None
        if track is not None:
            return track
    return None


async def _tg_track(m, cap: int) -> dict | None:
    data = await userbot.music_download(m)
    if not data or len(data) > cap:
        return None
    title, performer, duration = _tg_meta(m)
    tmpdir = voice.make_track_dir()
    path = os.path.join(tmpdir, "song.mp3")
    try:
        with open(path, "wb") as f:
            f.write(data)
    except OSError:
        return None
    track = voice.new_track(_clean_title(title), performer, duration, path, tmpdir)
    track["key"] = f"mu:tg:{getattr(m, 'chat_id', 0) or 0}:{getattr(m, 'id', 0)}"
    return track


async def _tg_best(tg_task, cap: int) -> dict | None:
    try:
        hits = await tg_task
    except BaseException:
        hits = []
    for m in hits or []:
        try:
            track = await _tg_track(m, cap)
        except Exception:  # noqa: BLE001
            track = None
        if track is not None:
            return track
    return None


FALLBACK_BUDGET = 75   # seconds the download race may take before giving up


async def _resolve(query: str, vc: bool = False) -> dict | None:
    """Best-effort track for the query: a pasted YouTube link resolves
    directly; otherwise YouTube search first, then a bounded race between the
    remaining YouTube downloads and the Helper's Telegram audio search.
    Voice-chat playback streams source URLs (no duration cap); the send-file
    path keeps the Bot-API friendly limits."""
    limit = VC_MAX_SECONDS if vc else MAX_SECONDS
    cap = VC_MAX_BYTES if vc else MAX_BYTES
    tg_task = asyncio.create_task(userbot.music_search(query, RESULTS))
    ranked = []
    link = _YT_LINK.search(query)
    if link:
        url = link.group(0)
        if not url.lower().startswith("http"):
            url = "https://" + url
        try:
            track = await asyncio.wait_for(
                _yt_track({"url": url}, limit, cap, stream=vc), timeout=90)
        except Exception as e:  # noqa: BLE001 - fall through to the fallback race
            log.info("music link resolve crashed: %s", e)
            track = None
        if track is not None:
            tg_task.cancel()
            return track
    else:
        try:
            entries = await _yt_search(query, RESULTS)
        except Exception as e:  # noqa: BLE001
            log.info("music yt search crashed: %s", e)
            entries = []
        ranked = sorted(entries or [], key=_track_penalty)
        if vc and len(ranked) > 1:
            # probe and test-decode the best matches at once; first success wins
            track = await _first_stream(ranked[:3], limit, cap)
            if track is not None:
                tg_task.cancel()
                return track
            ranked = ranked[:2]   # their streams all failed - keep just the best for a download
        else:
            ranked = ranked[:3]
    # the YouTube download chain and the Helper's Telegram search run side by
    # side; whichever hands over a playable track first ends the request
    yt_dl = asyncio.ensure_future(_yt_serial(ranked, limit, cap)) if ranked else None
    tg_dl = asyncio.ensure_future(_tg_best(tg_task, cap))
    tasks = [t for t in (yt_dl, tg_dl) if t is not None]
    track = None
    try:
        deadline = time.monotonic() + FALLBACK_BUDGET
        while tasks:
            left = deadline - time.monotonic()
            if left <= 0:
                break
            done, pending = await asyncio.wait(
                tasks, timeout=left, return_when=asyncio.FIRST_COMPLETED)
            tasks = list(pending)
            for t in done:
                try:
                    tr = t.result()
                except Exception:  # noqa: BLE001
                    tr = None
                if isinstance(tr, dict):
                    track = tr
            if track is not None:
                break
    finally:
        for t in tasks:
            t.cancel()
        if not tg_task.done():
            tg_task.cancel()
    return track


# ------------------------------------------------------------------ player panel
BAR_CELLS = 9


def _fmt(sec: int) -> str:
    """0:00 up to 1:00:00 - bounded width even for multi-hour streams."""
    if sec >= 3600:
        return f"{sec // 3600}:{sec % 3600 // 60:02d}:{sec % 60:02d}"
    return f"{sec // 60}:{sec % 60:02d}"


def _bar(el: int, dur: int, cells: int = BAR_CELLS) -> str:
    """01:20 ━━━●───── 04:19 - the knob rides the track's real position."""
    pos = min(cells, max(0, round(el / dur * cells))) if dur else 0
    return "━" * pos + "●" + "─" * (cells - pos)


def _clock_line(chat_id: int, p: "voice.Player") -> str:
    t = p.now
    dur = t.get("duration") or 0
    total = _fmt(dur) if dur else "?:??"
    if database.get().get_path(chat_id, "music.progress", True) and t.get("started"):
        el = int(voice.elapsed(t))
        # the whole clock line must fit one line on a narrow phone: the longer
        # the times (h:mm:ss), the shorter the bar and the icon goes away
        # (the header already shows pause)
        n = len(total)
        cells = BAR_CELLS if n <= 5 else (6 if n <= 7 else 4)
        icon = "" if n > 5 else ("⏸ " if p.paused else "▶ ")
        return f"{icon}{_fmt(el)} {_bar(el, dur, cells)} {total}"
    return f"🕒 {total}"


def _panel_text(chat_id: int, p: "voice.Player") -> str:
    t = p.now
    if t is None:
        return tr(chat_id, "MUSIC_DONE")
    duration = _clock_line(chat_id, p)
    queued = tr(chat_id, "MUSIC_NEXT", title=esc(p.queue[0]["title"][:48])) if p.queue else ""
    paused = " ⏸" if p.paused else ""
    title = f'<a href="{t["url"]}">{esc(t.get("title") or "-")}</a>' if t.get("url") else esc(t.get("title") or "-")
    return tr(chat_id, "MUSIC_PANEL", title=title, performer=esc(t.get("performer") or "-"),
              duration=duration, queued=queued, paused=paused, by=t.get("by") or "-")


def _panel_kb(chat_id: int, p: "voice.Player") -> InlineKeyboardMarkup | None:
    if p.now is None:
        return None
    rep = {"off": "🔁 Off", "track": "🔂 Track", "queue": "🔁 Queue"}[p.repeat]
    return InlineKeyboardMarkup([
        [B("⏯ Pause", callback_data=f"mu|{chat_id}|p"),
         B("⏭ Next", callback_data=f"mu|{chat_id}|n"),
         B("⏹ Stop", callback_data=f"mu|{chat_id}|s")],
        [B(rep, callback_data=f"mu|{chat_id}|r"),
         B("🔀 Shuffle", callback_data=f"mu|{chat_id}|h"),
         B("⏩ +30s", callback_data=f"mu|{chat_id}|k")],
        [B("📃 Queue", callback_data=f"mu|{chat_id}|q")],
    ])



async def _show_panel(bot, chat_id: int, p: "voice.Player") -> None:
    async with _panel_locks.setdefault(chat_id, asyncio.Lock()):
        await _post_panel(bot, chat_id, p)


def _panels_put(chat_id: int, p: "voice.Player | None",
                extra_kb: tuple[int, int] | None = None) -> None:
    """Remember the live panel/carrier ids so a post-restart sweep can delete
    the frozen Now-playing cards a dead process left behind."""
    rec = database.get().kv_get(f"musp:{chat_id}", {}) or {}
    kb = rec.get("kb") or {}
    if p is not None:
        kb.update({str(k): v for k, v in p.dm_kb.items()})
        rec["g"] = [x for x in (p.panel_id, p.kb_reply) if x]
        rec["dm"] = {str(k): v for k, v in p.dm_panels.items()}
        rec["kbu"], rec["kbt"], rec["kbm"] = p.kb_uid, p.kb_at, p.kb_reply   # who owns the armed bottom keyboard + when it armed
        t = p.now
        if t is not None and t.get("url"):
            # crash/redeploy recovery state: players are memory-only, so the
            # record must carry enough to put the track back where it died.
            # A clean "Playback stopped" wipes the whole record - only
            # interrupted plays ever resume.
            rec["play"] = {"url": t["url"], "title": t.get("title") or "", "by": t.get("performer") or "",
                           "dur": t.get("duration") or 0, "started": t.get("started"), "held": t.get("held"),
                           "pos": int(voice.elapsed(t)), "at": now(), "paused": bool(p.paused),
                           "rep": p.repeat, "uid": t.get("uid") or 0, "chan": bool(p.chan),
                           "q": [{"url": x["url"], "title": x.get("title") or "", "by": x.get("performer") or "",
                                  "dur": x.get("duration") or 0, "uid": x.get("uid") or 0}
                                 for x in list(p.queue) if x.get("url")][:25]}
        else:
            rec.pop("play", None)
    if extra_kb is not None:
        kb[str(extra_kb[0])] = extra_kb[1]
    rec["kb"] = kb
    database.get().kv_set(f"musp:{chat_id}", rec)


def _persist_play(chat_id: int) -> None:
    """Keep the crash-resume position fresh: _panels_put only fires on panel
    changes, so the progress loop stamps pos/at here every alive tick."""
    p = voice.get(chat_id)
    t = p.now if p else None
    if t is None:
        return
    d = database.get()
    rec = d.kv_get(f"musp:{chat_id}", {}) or {}
    play = rec.get("play")
    if not play:
        return
    play["pos"], play["at"], play["paused"] = int(voice.elapsed(t)), now(), bool(p.paused)
    play["q"] = [{"url": x["url"], "title": x.get("title") or "", "by": x.get("performer") or "",
                  "dur": x.get("duration") or 0, "uid": x.get("uid") or 0}
                 for x in list(p.queue) if x.get("url")][:25]
    d.kv_set(f"musp:{chat_id}", rec)


async def _sweep_stale_panels(bot, chat_id: int, p: "voice.Player | None") -> None:
    """Persisted panel ids point at frozen pre-restart cards: every id not in
    the fresh player's memory is a corpse - delete it."""
    rec = database.get().kv_get(f"musp:{chat_id}", {}) or {}
    if not rec:
        return
    live = set()
    if p is not None:
        live = {x for x in (p.panel_id, p.kb_reply,
                          *p.dm_panels.values(), *p.dm_kb.values()) if x}
    sites = [(chat_id, m) for m in rec.get("g") or []]
    sites += [(int(k), v) for k, v in (rec.get("dm") or {}).items()]
    sites += [(int(k), v) for k, v in (rec.get("kb") or {}).items()]
    for cid, mid in sites:
        if mid and mid not in live:
            try:
                await bot.delete_message(cid, mid)
            except TelegramError:
                pass


async def _post_panel(bot, chat_id: int, p: "voice.Player") -> None:
    """The panel message stays reply-keyboard-free so the clock keeps editing
    it in place (Telegram refuses to edit a message that carries a reply
    keyboard). The requester's selective bottom keyboard lives on a tiny "🎛"
    carrier replying to the card - the hidden mention targets only them.
    Non-requester taps are rejected by _mu_cb's requester guard either way."""
    from . import rk
    t = p.now
    if p.chan:
        return await _show_channel_panel(bot, chat_id, p)
    await _sweep_stale_panels(bot, chat_id, p)
    if p.kb_reply is not None and p.kb_uid != t.get("uid"):
        await _drop_keyboard(bot, chat_id, p)   # a different requester takes over: their keyboard replaces the old one
    for mid in (p.panel_id, p.kb_reply):
        if mid is not None:
            try:
                await bot.delete_message(chat_id, mid)   # old panel + old keyboard carrier
            except TelegramError:
                # a transient failure must not orphan the old card: retry once, delayed
                asyncio.get_running_loop().create_task(rk._later_delete(bot, chat_id, mid, 4))
    p.panel_id = p.kb_reply = None
    conv = rk.convert(_panel_kb(chat_id, p), persistent=False, selective=True)
    kb, mapping = conv if conv else (None, {})
    bid = rk.bot_id_of(bot)
    uid = t.get("uid") or 0
    try:
        m = await bot.send_message(chat_id, _panel_text(chat_id, p), parse_mode="HTML",
                                   disable_web_page_preview=True)   # no inline buttons: the carrier's bottom keyboard is the only controls
        p.panel_id = m.message_id
        p.panel_txt = _panel_text(chat_id, p)
        # /music is a tidy command - KBot just logged the panel under
        # trk:{bot}:{chat}:{user}. Pull it back out or the next tidy command
        # deletes the live panel.
        rk.untrack(chat_id, m.message_id, uid, bid)
    except TelegramError:
        return
    if kb is not None:
        try:
            # the hidden mention is what actually targets the requester: a reply
            # to a tidied command is a tombstone Telegram can no longer bind to
            # them, which would hide the selective keyboard entirely
            who = mention(uid, "​") if uid else ""
            c = await bot.send_message(chat_id, f"🎛 Controls{who}", parse_mode=ParseMode.HTML,
                                       reply_markup=kb,
                                       reply_to_message_id=t.get("cmd_mid") or p.panel_id)
            p.kb_reply = c.message_id   # the carrier's id doubles as the "keyboard armed" flag
            p.kb_at = now()
            rk.untrack(chat_id, c.message_id, uid, bid)
        except TelegramError:
            pass
    try:
        await rk._forget_previous(bot, chat_id, uid, bid)   # their old screen goes away
        # mid=None on purpose: the panel must never be swept as an rk record
        rk._save(chat_id, uid, mapping, _panel_text(chat_id, p), None,
                 [[b.text for b in r] for r in kb.keyboard] if kb else None, bot_id=bid)
    except Exception as e:  # noqa: BLE001 - a failed keyboard must never break the panel or the progress task
        log.info("music controls keyboard failed in %s: %s", chat_id, e)
    p.kb_uid, p.kb_track, p.kb_by = t.get("uid"), t, t.get("by")
    _panels_put(chat_id, p)


async def _show_channel_panel(bot, chat_id: int, p: "voice.Player") -> None:
    """Channels get zero bot posts - not even a display card. Any leftover panel
    post is removed; admins watch and drive playback from the private channel
    Player screen (c_music) only."""
    if p.panel_id is not None:
        try:
            await bot.delete_message(chat_id, p.panel_id)
        except TelegramError:
            pass
        p.panel_id = None
    p.kb_track = p.now
    _panels_put(chat_id, p)


async def _drop_keyboard(bot, chat_id: int, p: "voice.Player") -> None:
    """Playback ended or a new requester: the old requester's keyboard goes away."""
    if p.kb_reply is None and not (p.kb_by or p.kb_uid):
        return
    from . import rk
    if p.kb_reply is not None:
        try:
            await bot.delete_message(chat_id, p.kb_reply)   # the carrier message - its keyboard dies with it
        except TelegramError:
            pass
    try:
        m = await bot.send_message(chat_id, "🎵",
                                   reply_markup=ReplyKeyboardRemove(selective=True),
                                   reply_to_message_id=(p.kb_track or {}).get("cmd_mid"))
        asyncio.get_running_loop().create_task(rk._later_delete(bot, chat_id, m.message_id, 6))
    except TelegramError:
        try:
            # the command was already tidied: a hidden mention reaches the same requester
            m = await bot.send_message(chat_id, f"🎵 {mention(p.kb_uid, '​')}", parse_mode="HTML",
                                       reply_markup=ReplyKeyboardRemove(selective=True))
            asyncio.get_running_loop().create_task(rk._later_delete(bot, chat_id, m.message_id, 6))
        except TelegramError:
            pass
    p.kb_uid = p.kb_reply = p.kb_track = p.kb_by = None
    p.kb_at = 0
    _panels_put(chat_id, p)


_KB_IDLE_TTL = 3600   # an idle bottom keyboard dies an hour after the last play


async def kb_sweep(ctx) -> None:
    """The requester's bottom keyboard must not pin people's composer forever:
    once the player sits idle for an hour it is pulled back - the next play
    arms a fresh one. Records persist across restarts so orphaned keyboards
    expire too."""
    from . import rk
    d = database.get()
    t = now()
    for r in d.q("SELECT key,value FROM kv WHERE key LIKE 'musp:%'"):
        try:
            rec = json.loads(r["value"]) or {}
        except Exception:  # noqa: BLE001
            continue
        kbu, kbt, kbm = rec.get("kbu"), rec.get("kbt") or 0, rec.get("kbm")
        if not kbu or t - kbt < _KB_IDLE_TTL:
            continue
        cid = int(r["key"].split(":", 1)[1])
        if not d.serves(ctx.bot.id, cid):
            continue   # a family bot owns this chat: its own sweep handles the keyboard
        p = voice.get(cid)
        if p is not None and p.now is not None:
            continue   # still playing: the keyboard stays
        if p is not None and p.kb_reply is not None:
            await _drop_keyboard(ctx.bot, cid, p)
            continue
        if kbm:
            try:
                await ctx.bot.delete_message(cid, kbm)
            except TelegramError:
                pass
        try:
            m = await ctx.bot.send_message(cid, f"🎵 {mention(kbu, '​')}", parse_mode="HTML",
                                           reply_markup=ReplyKeyboardRemove(selective=True))
            asyncio.get_running_loop().create_task(rk._later_delete(ctx.bot, cid, m.message_id, 6))
        except TelegramError:
            pass
        for k in ("kbu", "kbt", "kbm"):
            rec.pop(k, None)
        d.kv_set(r["key"], rec)


async def boot_resume(bot) -> None:
    """Restart/redeploy recovery: a playing track lives only in memory, so the
    musp record carries enough state to put it back where it died. A clean
    'Playback stopped' wipes the record, so only interrupted plays resume.
    The entry is consumed first: a failed resume must not loop every boot."""
    d = database.get()
    for r in d.q("SELECT key,value FROM kv WHERE key LIKE 'musp:%'"):
        try:
            rec = json.loads(r["value"] or "{}")
        except Exception:  # noqa: BLE001
            continue
        play = rec.pop("play", None)
        if play:
            d.kv_set(r["key"], rec)
        if not play or not play.get("url") or play.get("chan"):
            continue
        try:
            cid = int(r["key"].split(":", 1)[1])
        except (ValueError, IndexError):
            continue
        if not d.serves(bot.id, cid):
            continue
        p = voice.get(cid)
        if p is not None and (p.now is not None or p.queue):
            continue   # something fresh already plays here - never double up
        pos = int(play.get("pos") or 0)
        dur = int(play.get("dur") or 0)
        if dur and pos >= dur - 2:
            continue   # it had already finished before the process died
        try:
            track = await _yt_track({"url": play["url"]}, 0, VC_MAX_BYTES, stream=True, download=False)
        except Exception:  # noqa: BLE001
            track = None
        if track is None:
            log.info("music boot-resume: could not resolve %s in %s", play.get("title"), cid)
            continue
        track.update(resume_at=pos, uid=play.get("uid") or 0, cmd_mid=None)
        ans = await voice.enqueue(cid, track, bot)
        if ans != "playing":
            continue
        p = voice.get(cid)
        if p is None or p.now is not track:
            continue
        p.repeat = play.get("rep") or "off"
        for qe in (play.get("q") or [])[:25]:
            try:
                qt = await _yt_track({"url": qe["url"]}, 0, VC_MAX_BYTES, stream=True, download=False)
            except Exception:  # noqa: BLE001
                qt = None
            if qt is not None:
                qt["uid"] = qe.get("uid") or 0
                await voice.enqueue(cid, qt, bot)
        if play.get("paused"):
            await voice.pause_toggle(cid)
        _ensure_progress(cid)
        try:
            await _refresh_panel(bot, cid)
        except Exception:  # noqa: BLE001
            pass
        log.info("music boot-resume: %s back at %ss in %s", play.get("title"), pos, cid)


async def _refresh_panel(bot, chat_id: int) -> None:
    if bot is None:
        return
    p = voice.get(chat_id)
    if p is None:
        return
    t = p.now
    if t is not None and p.kb_track is not t:
        # a new track: groups get a fresh panel post; channels post nothing
        if p.chan:
            p.kb_track = t   # channel post edits in place - no fresh post per track
        else:
            async with _panel_locks.setdefault(chat_id, asyncio.Lock()):
                if p.kb_track is not t:   # a concurrent repost may have landed while we waited
                    return await _post_panel(bot, chat_id, p)
    if p.panel_id is None and not p.dm_panels:
        if t is None:
            await _drop_keyboard(bot, chat_id, p)
        return
    text = _panel_text(chat_id, p)
    if text == p.panel_txt:
        return   # same second, same text: skip the API calls entirely
    if p.panel_id is not None:
        try:
            # no markup keeps the live buttons; an empty markup clears them on the Done card
            await bot.edit_message_text(
                chat_id=chat_id, message_id=p.panel_id, text=text,
                parse_mode="HTML", disable_web_page_preview=True,
                **({} if t is not None else {"reply_markup": InlineKeyboardMarkup([])}))
        except RetryAfter as e:
            if t is not None:
                return   # rate limited: skip this tick, retry the same text next tick
            # the final write has no next tick - a skipped "Playback stopped"
            # leaves a frozen Now-playing card forever, so wait it out once
            await asyncio.sleep(min(getattr(e, "retry_after", 1) or 1, 10))
            try:
                await bot.edit_message_text(
                    chat_id=chat_id, message_id=p.panel_id, text=text,
                    parse_mode="HTML", disable_web_page_preview=True,
                    reply_markup=InlineKeyboardMarkup([]))
            except TelegramError:
                pass
        except TelegramError as e:
            # the panel message is gone or uneditable: editing a ghost freezes
            # the card at whatever it last showed - rebuild it instead. Keep
            # panel_id set so _show_panel deletes the corpse - no orphans.
            voice._last_errors[chat_id] = f"panel edit: {type(e).__name__}: {e}"   # Check Helper shows it
            if t is not None:
                return await _show_panel(bot, chat_id, p)
            try:   # nothing may edit it, but a stale "Now playing" corpse must not stay
                await bot.delete_message(chat_id, p.panel_id)
            except TelegramError:
                pass
            p.panel_id = None
    for dmid, mid in list(p.dm_panels.items()):
        try:
            await _edit_panel_msg(bot, dmid, mid, text, dmid in p.dm_media)
        except RetryAfter as e:
            if t is None:   # final write: no next tick will ever come
                await asyncio.sleep(min(getattr(e, "retry_after", 1) or 1, 10))
                try:
                    await _edit_panel_msg(bot, dmid, mid, text, dmid in p.dm_media)
                except TelegramError:
                    pass
            continue   # rate limited: this screen just skips a tick
        except TelegramError as e:
            # the screen is gone (deleted, or rk replayed it as a new message):
            # re-send the player once, drop the screen only if even that fails
            from . import rk as _rk
            voice._last_errors[chat_id] = (
                f"dm edit {mid} ({_DM_SRC.get(dmid, '?')} photo={dmid in p.dm_media} "
                f"sendmk={_rk._SEND_MARKUP.get(mid, '?')}): "
                f"{type(e).__name__}: {e}")   # Check Helper shows it
            if not await _resend_dm_panel(bot, dmid, chat_id, p):
                p.dm_panels.pop(dmid, None)
                p.dm_media.discard(dmid)
                _panels_put(chat_id, p)
    p.panel_txt = text
    if t is None:
        from . import rk
        for dmid, kmid in list(p.dm_kb.items()):
            _CARRIERS.pop(dmid, None)
            try:
                await bot.delete_message(dmid, kmid)
            except TelegramError:
                pass
            try:   # drop the bottom keyboard only while the carrier still owns it
                if database.get().kv_get(f"kbown:{rk.bot_id_of(bot)}:{dmid}") == kmid:
                    rm = await bot.send_message(dmid, "🎵", reply_markup=ReplyKeyboardRemove())
                    asyncio.get_running_loop().create_task(rk._later_delete(bot, dmid, rm.message_id, 4))
            except TelegramError:
                pass
        p.dm_kb.clear()
        await _drop_keyboard(bot, chat_id, p)
        database.get().kv_set(f"musp:{chat_id}", {})   # cards are tombstones now: nothing left to sweep


async def _progress_loop(chat_id: int) -> None:
    """While a track plays, the panel's clock line keeps ticking (music.progress)."""
    tick = 0
    try:
        from . import rk   # the task inherits the handler's update context: without
        rk.CUR_CHAT.set(None)   # this, markup-free card sends get the home keyboard
        rk.CUR_USER.set(None)   # attached and turn uneditable - the resend churn
    except Exception:  # noqa: BLE001
        pass
    try:
        while True:
            await asyncio.sleep(PROGRESS_EVERY)
            tick += 1
            try:
                p = voice.get(chat_id)
                if p is None or (p.now is None and not p.queue):
                    return
                if p.now is not None and tick % (ALIVE_EVERY // PROGRESS_EVERY) == 0:
                    if not p.paused:
                        dur = p.now.get("duration") or 0
                        if dur and voice.elapsed(p.now) > dur + 30:
                            # wall-clock overran the full track and no stream_end
                            # ever arrived - the call is a zombie: move on
                            _played_at.pop(chat_id, None)
                            await _track_ended(chat_id)
                            continue
                        played = await voice.played_seconds(chat_id)
                        if played is not None:
                            _played_none.pop(chat_id, None)
                            prev = _played_at.get(chat_id)
                            _played_at[chat_id] = (played, time.time())
                            if dur and played >= dur - 2:
                                _played_at.pop(chat_id, None)
                                await _track_ended(chat_id)   # finished, stream_end never came
                                continue
                            if prev and abs(played - prev[0]) <= 0.5 and time.time() - prev[1] > 45:
                                # the engine reports no audio progress for 45s while
                                # the call looks alive: a silent stall - end it, the
                                # resume path restarts the track where it froze
                                _played_at.pop(chat_id, None)
                                log.info("music stream stalled at %ss in %s - restarting", played, chat_id)
                                await _track_ended(chat_id)
                                continue
                        elif p.now.get("stream") and not p.now.get("path"):
                            # the call is registered but the engine stopped
                            # reporting played time: dead air that looks alive.
                            # A stream left like this ticks the clock forever
                            # with no sound - treat 75s of it as a stall.
                            none_since = _played_none.setdefault(chat_id, time.time())
                            if time.time() - none_since > 75:
                                _played_none.pop(chat_id, None)
                                _played_at.pop(chat_id, None)
                                log.info("music stream unreadable for 75s in %s - restarting", chat_id)
                                await _track_ended(chat_id)
                                continue
                    if not await voice.call_alive(chat_id):
                        await _track_ended(chat_id)   # the call died without stream_end (kick/crash): move on
                        continue
                    _persist_play(chat_id)   # keep the crash-resume position within ~15s of death
                if p.now is None or p.paused \
                        or not database.get().get_path(chat_id, "music.progress", True):
                    continue
                await _refresh_panel(voice._bot_for(chat_id), chat_id)
            except asyncio.CancelledError:
                raise
            except Exception as e:  # noqa: BLE001 - one bad tick must never kill the clock
                log.info("music progress tick failed in %s: %s", chat_id, e)
    except asyncio.CancelledError:
        pass
    finally:
        _progress_tasks.pop(chat_id, None)


def _ensure_progress(chat_id: int) -> None:
    task = _progress_tasks.get(chat_id)
    if task is None or task.done():
        _progress_tasks[chat_id] = asyncio.get_running_loop().create_task(_progress_loop(chat_id))


async def _replay_copy(t: dict, mode: str) -> dict | None:
    """A fresh copy of an ended track for the loop modes. Stream tracks reuse
    their source URL (still warm from the play that just finished); file tracks
    re-probe their watch link because _advance deletes their tmpdir."""
    if mode == "off":
        return None
    if t.get("stream"):
        src = t["stream"]
    elif t.get("url"):
        info = await _yt_probe(t["url"], fresh=True)
        src = _stream_url(info or {})
    else:
        return None
    if not src:
        return None
    nt = dict(t)
    nt.update(path="", tmpdir=None, stream=src, resumes=0)
    for k in ("started", "held", "resume_at"):
        nt.pop(k, None)
    return nt


async def _resume_early(p, t: dict) -> bool:
    """A stream that ends well before its known duration was cut by a dropped
    connection or an expired source URL (they last hours), not finished:
    queue the same track from where it stopped, on a freshly probed URL."""
    dur = t.get("duration") or 0
    pos = int(voice.elapsed(t))
    if not (t.get("stream") and dur and pos < dur - 8):
        return False
    resumes = t.get("resumes", 0)
    if pos - int(t.get("seg_from") or 0) > 60:
        resumes = 0   # it played steadily since the last resume
    if resumes >= 6:
        return False
    src, hdrs = t["stream"], t.get("headers")
    if t.get("url"):
        info = await _yt_probe(t["url"], fresh=True)
        fresh = _stream_url(info or {})
        if fresh:
            src, hdrs = fresh, (info or {}).get("http_headers")
    nt = dict(t)
    nt.update(stream=src, headers=hdrs, resume_at=pos, seg_from=pos, resumes=resumes + 1)
    nt.pop("held", None)
    log.info("music stream cut at %ss of %ss in %s - resuming (%s/6)", pos, dur, t.get("title"), resumes + 1)
    p.queue.appendleft(nt)
    return True


async def _silent_fallback(chat_id: int, t: dict) -> None:
    """The stream joined the call but no audio ever flowed: download the track
    and restart it from where the clock says it is."""
    p = voice.get(chat_id)
    if p is None or p.now is not t or not t.get("url"):
        return
    if int(t.get("duration") or 0) > DL_MAX_SECONDS:
        # a silent long stream cannot be rescued by a download - the file
        # would fill the disk first. Drop it and move to the next track.
        await voice._advance(chat_id)
        try:
            await _refresh_panel(voice._bot_for(chat_id), chat_id)
        except Exception:  # noqa: BLE001
            pass
        return
    import shutil
    tmpdir = voice.make_track_dir()
    path, _info = await _yt_download({"url": t["url"]}, tmpdir, VC_MAX_BYTES, timeout=420)
    p = voice.get(chat_id)
    if not path or p is None or p.now is not t:
        shutil.rmtree(tmpdir, ignore_errors=True)
        if p is not None and p.now is t:
            # the download itself failed: do not park the dead stream forever -
            # move to the next queued track or end the player cleanly
            await voice._advance(chat_id)
            try:
                await _refresh_panel(voice._bot_for(chat_id), chat_id)
            except Exception:  # noqa: BLE001
                pass
        return
    nt = dict(t)
    nt.update(path=path, tmpdir=tmpdir, stream=None, headers=None, resume_at=int(voice.elapsed(t)))
    p.queue.appendleft(nt)
    await voice._advance(chat_id)
    if voice.get(chat_id) is not None and voice.get(chat_id).now is not None:
        _ensure_progress(chat_id)
    p.kb_track = p.now
    try:
        await _refresh_panel(voice._bot_for(chat_id), chat_id)
    except Exception as e:  # noqa: BLE001
        log.info("music panel refresh failed in %s: %s", chat_id, e)


async def _track_ended(chat_id: int) -> None:
    p = voice.get(chat_id)
    t = p.now if p else None
    resumed = False
    if t is not None:
        pos = int(voice.elapsed(t))
        dur0 = t.get("duration") or 0
        if t.get("stream") and not t.get("path") and t.get("url") \
                and pos < 10 and pos < dur0 - 8:
            # a stream that dies in its first seconds is not a dropped
            # connection - the source URL itself is bad. Swap to a real
            # download once instead of resuming a corpse that keeps
            # resetting the clock to 0:00.
            try:
                await _silent_fallback(chat_id, t)
            except Exception as e:  # noqa: BLE001 - the advance below still runs
                log.info("music stream fallback failed in %s: %s", chat_id, e)
            p = voice.get(chat_id)
            if p is not None and p.now is not t:
                return   # the file copy took over - it refreshes on its own
        try:
            resumed = await _resume_early(p, t)
        except Exception as e:  # noqa: BLE001 - a failed re-probe must not stall the queue
            log.info("music resume failed: %s", e)
        if not resumed:
            try:
                rp = await _replay_copy(t, p.repeat)
            except Exception:  # noqa: BLE001
                rp = None
            if rp is not None:
                (p.queue.appendleft if p.repeat == "track" else p.queue.append)(rp)
    await voice._advance(chat_id)
    p = voice.get(chat_id)
    if p is not None and p.now is not None:
        if resumed:
            p.kb_track = p.now   # same song, same panel - no re-send
        _ensure_progress(chat_id)
    try:
        await _refresh_panel(voice._bot_for(chat_id), chat_id)
    except Exception as e:  # noqa: BLE001
        log.info("music panel refresh failed in %s: %s", chat_id, e)


# ------------------------------------------------------------------ callbacks
async def _mu_cb(update: Update, ctx: ContextTypes.DEFAULT_TYPE):
    q = update.callback_query
    try:
        _, scid, op = (q.data or "").split("|")
        cid = int(scid)
    except (ValueError, AttributeError):
        return await q.answer()
    p = voice.get(cid)
    bot = ctx.bot
    if op == "q":
        lines = voice.queue_lines(p) if p else []
        text = ("🎵 " + (p.now["title"] if p and p.now else "-") + "\n" +
                ("\n".join(lines) if lines else "-"))[:190]
        return await q.answer(text, show_alert=True)
    if op == "a":
        # Add Song - the admin types the query here in DM; the channel stays
        # silent. Only reachable from the private channel Player screen.
        qmsg = getattr(q, "message", None)
        if qmsg is None or qmsg.chat.type != "private":
            return await q.answer(tr(cid, "MUSIC_ADMINS_ONLY"), show_alert=True)
        try:
            from .menu import authorize
            allowed = await authorize(ctx, q.from_user.id, cid)
        except Exception:  # noqa: BLE001 - fall back to the plain member check
            try:
                who = await bot.get_chat_member(cid, q.from_user.id)
                allowed = who.status in ("administrator", "creator")
            except TelegramError:
                allowed = False
        if not allowed:
            return await q.answer(tr(cid, "MUSIC_ADMINS_ONLY"), show_alert=True)
        await q.answer()
        from .menu import prompt
        return await prompt(ctx, q, qmsg.chat.id, q.from_user.id, cid,
                            "music_add", "", tr(cid, "MUSIC_ADD_PROMPT"))
    if p is None or p.now is None:
        return await q.answer(tr(cid, "MUSIC_NOTHING"))
    if p.chan:
        # a channel has no requester: its admins manage the music, subscribers cannot.
        # authorize() also covers the owner who linked the channel and virtual admins
        try:
            from .menu import authorize
            allowed = await authorize(ctx, q.from_user.id, cid)
        except Exception:  # noqa: BLE001 - fall back to the plain member check
            try:
                who = await bot.get_chat_member(cid, q.from_user.id)
                allowed = who.status in ("administrator", "creator")
            except TelegramError:
                allowed = False
        if not allowed:
            return await q.answer(tr(cid, "MUSIC_ADMINS_ONLY"), show_alert=True)
    # only the requester controls their track - nobody else, not even admins
    elif q.from_user.id != p.now.get("uid"):
        return await q.answer(tr(cid, "MUSIC_REQUESTER_ONLY"), show_alert=True)
    if op == "p":
        paused = await voice.pause_toggle(cid)
        if paused is None:
            return await q.answer(tr(cid, "MUSIC_NOTHING"))
        await q.answer(tr(cid, "MUSIC_PAUSED" if paused else "MUSIC_RESUMED"))
    elif op == "n":
        await q.answer()
        await voice._advance(cid)
    elif op == "s":
        await q.answer(tr(cid, "MUSIC_STOPPED"))
        await voice.stop(cid)
    elif op == "r":
        if await voice.set_repeat(cid) is None:
            return await q.answer(tr(cid, "MUSIC_NOTHING"))
        if not p.chan:
            p.kb_track = None   # a bottom keyboard cannot be edited: re-send it with the new label
        await q.answer()
    elif op == "h":
        await voice.shuffle(cid)
        await q.answer()
    elif op == "k":
        if not await voice.seek(cid, voice.elapsed(p.now) + 30):
            return await q.answer(tr(cid, "MUSIC_NOSEEK"), show_alert=True)
        p.kb_track = p.now   # same song - keep the panel
        await q.answer()
    else:
        return await q.answer()
    if voice.get(cid) is not None and voice.get(cid).now is not None:
        _ensure_progress(cid)   # Next/seek/repeat can start a track while the ticker is off
    await _refresh_panel(bot, cid)
    qmsg = getattr(q, "message", None)
    if qmsg is not None and qmsg.chat.type == "private":
        await _show_private_panel(q, cid, p, "c_music" if p.chan else "home")   # the tap came from a management screen: redraw it


class _NoPanel(Exception):
    """No player screen is registered in this DM yet."""


def _ctl_kb(cid: int, p: "voice.Player | None", back: str | None = "c_music") -> InlineKeyboardMarkup:
    """Player controls for the private management screen, plus a way back."""
    rows = []
    if p is not None and p.now is not None:
        rep = {"off": "🔁 Off", "track": "🔂 Track", "queue": "🔁 Queue"}[p.repeat]
        rows = [[B("⏯ Pause", callback_data=f"mu|{cid}|p"),
                 B("⏭ Next", callback_data=f"mu|{cid}|n"),
                 B("⏹ Stop", callback_data=f"mu|{cid}|s")],
                [B(rep, callback_data=f"mu|{cid}|r"),
                 B("🔀 Shuffle", callback_data=f"mu|{cid}|h"),
                 B("⏩ +30s", callback_data=f"mu|{cid}|k")],
                [B("📃 Queue", callback_data=f"mu|{cid}|q")]]
    if back == "c_music":
        rows.append([B("🎵 Add Song", callback_data=f"mu|{cid}|a")])
        rows.append([B("🔙 Back", callback_data=f"m|{cid}|{back}")])
    elif back == "home":
        rows.append([B("🏠 Menu", callback_data="hm|menu")])
    elif back:
        rows.append([B("🔙 Back", callback_data=f"m|{cid}|{back}")])
    return InlineKeyboardMarkup(rows)


def _private_text(cid: int, p: "voice.Player | None") -> str:
    return _panel_text(cid, p) if p is not None and p.now is not None else tr(cid, "MUSIC_DONE")


_DM_SRC: dict = {}   # {dm chat id: "src:mid"} - what the registered panel mid actually is


def _register_dm_panel(p: "voice.Player", dmid: int, m, fallback_mid: int | None = None,
                       src: str = "?", uid: int = 0, bot=None, cid: int = 0) -> None:
    """Track a private player screen for ticking. Photo cards (rk section
    pictures) take caption edits; plain text panels take text edits. The mid
    also leaves rk's tidy list: some callers register a message that was sent
    by the prompt machinery and a later sweep would delete the live card."""
    mid = getattr(m, "message_id", None) or fallback_mid
    if mid is None:
        return
    p.dm_panels[dmid] = mid
    _DM_SRC[dmid] = (f"{src}:{mid}:{type(m).__name__}:"
                     f"rk={'Y' if getattr(m, 'reply_markup', None) else 'N'}")
    if bot is not None:
        from . import rk
        rk.untrack(dmid, mid, uid or dmid, rk.bot_id_of(bot))
    if m is not None:
        if getattr(m, "photo", None):
            p.dm_media.add(dmid)
        else:
            p.dm_media.discard(dmid)
    if cid:
        _panels_put(cid, p)


_CARRIERS: dict = {}   # {dm chat id: Controls message id} - survives player restarts, dedupes carrier posts


async def _dm_card_send(bot, dmid: int, text: str, uid: int = 0):
    """A private player card must be a truly plain message: rk's _send_message
    tags the home keyboard onto markup-free sends whenever the update context
    matches the chat (handler sends) or the kbl flag is still warm. A message
    carrying a reply keyboard is uneditable - one such card puts the ticker in
    a resend churn. Clear the inherited contextvars and the flag for the send
    so the card stays editable forever. It must also come off the tidy list:
    sends inside a handler get remembered and the next interaction's sweep
    deletes them."""
    from . import rk
    t1 = rk.CUR_CHAT.set(None)
    t2 = rk.CUR_USER.set(None)
    try:
        database.get().kv_set(f"kbl:{rk.CUR_BOT.get()}:{dmid}", 0)
        m = await bot.send_message(dmid, text, parse_mode="HTML",
                                   disable_web_page_preview=True)
    finally:
        rk.CUR_CHAT.reset(t1)
        rk.CUR_USER.reset(t2)
    if m is not None and getattr(m, "message_id", None):
        rk.untrack(dmid, m.message_id, uid, rk.bot_id_of(bot))
    return m


async def _dm_controls(bot, dmid: int, uid: int, cid: int, p: "voice.Player | None",
                       back: str = "c_music", keep_mid: int | None = None) -> None:
    """The player's full bottom keyboard on its own static Controls message.
    A reply keyboard makes its host message uneditable, so it never lives on
    the ticking card. rk._save with mid=None keeps the button mapping alive
    without a screen to delete: the carrier survives rk sweeps and keeps the
    buttons armed until the player ends. Re-sent on each interaction so labels
    like the repeat state stay fresh."""
    if p is None and back != "c_music":
        return   # an idle channel screen still gets a carrier - it carries Add Song
    from . import rk
    conv = rk.convert(_ctl_kb(cid, p, back), persistent=True)
    if not conv:
        return
    kb, mapping = conv
    await _sweep_stale_panels(bot, cid, p)
    old = _CARRIERS.pop(dmid, None)
    if p is not None:
        p.dm_kb.pop(dmid, None)
    if old is not None:
        try:
            await bot.delete_message(dmid, old)
        except TelegramError:
            pass
    try:
        rec_mid = (database.get().kv_get(rk.key(dmid, uid), None) or {}).get("mid")
        if rec_mid != keep_mid:   # the live card can sit in the record - never delete it
            await rk._forget_previous(bot, dmid, uid)   # drop the screen they came from
        np = rk.NO_PICTURE.set(True)   # the carrier stays a plain text line, not a photo card
        try:
            m = await bot.send_message(dmid, "🎛 <b>Controls</b>", parse_mode="HTML", reply_markup=kb)
        finally:
            rk.NO_PICTURE.reset(np)
    except TelegramError:
        return
    _CARRIERS[dmid] = m.message_id
    if p is not None:
        p.dm_kb[dmid] = m.message_id
    _panels_put(cid, p, extra_kb=(dmid, m.message_id))
    rk.untrack(dmid, m.message_id, uid, rk.bot_id_of(bot))
    rk._save(dmid, uid, mapping, "🎛", None,
             [[b.text for b in r] for r in kb.keyboard], bot_id=rk.bot_id_of(bot))


async def _edit_panel_msg(bot, dmid: int, mid: int, text: str, photo: bool):
    """Update a private player screen in place - caption edit on photo cards,
    text edit on plain messages. Never deletes, never re-sends. None means the
    message already showed this text."""
    try:
        if photo:
            return await bot.edit_message_caption(chat_id=dmid, message_id=mid, caption=text,
                                                  parse_mode="HTML")
        return await bot.edit_message_text(chat_id=dmid, message_id=mid, text=text,
                                           parse_mode="HTML", disable_web_page_preview=True)
    except TelegramError as e:
        if "not modified" in str(e).lower():
            return None
        raise


async def _resend_dm_panel(bot, dmid: int, cid: int, p: "voice.Player") -> bool:
    """Re-send the player card to a DM whose old card vanished, and
    re-register it so the clock keeps ticking there. The card stays
    markup-free: a reply keyboard would make it uneditable and restart the
    resend churn this function exists to heal."""
    try:
        m = await _dm_card_send(bot, dmid, _private_text(cid, p))
    except TelegramError:
        return False
    _register_dm_panel(p, dmid, m, src="resend", bot=bot, cid=cid)
    p.panel_txt = None   # the new message must not be skipped as a no-op edit
    if dmid not in _CARRIERS:
        await _dm_controls(bot, dmid, dmid, cid, p, "c_music" if p.chan else "home")
    return True


async def _send_private_panel(bot, uid: int, cid: int, p: "voice.Player") -> bool:
    """DM the requester the live player screen. Registers it in p.dm_panels so
    the clock keeps ticking there. False when the user has no open chat with
    the bot - the group panel is the fallback then."""
    # a plain message, not an rk screen: rk deletes and re-sends its screens on
    # every interaction, which would churn the panel instead of editing it
    try:
        m = await _dm_card_send(bot, uid, _private_text(cid, p), uid)
    except Exception as e:  # noqa: BLE001 - no open DM: the caller falls back to the group
        log.info("private music panel for %s failed: %s", uid, e)
        return False
    if m is not None:
        _register_dm_panel(p, uid, m, src="priv", uid=uid, bot=bot, cid=cid)
        await _dm_controls(bot, uid, uid, cid, p, "home")
        return True
    return False


async def _show_private_panel(q, cid: int, p: "voice.Player | None", back: str = "c_music") -> None:
    """A live player inside a private chat. The ticking card is markup-free so
    it stays editable; the full bottom keyboard lives on its own Controls
    message (a reply keyboard would make the card uneditable). rk bottom-button
    replays cannot edit, so the card is sent once as a persistent message when
    none is registered; every later tap edits it in place and refreshes the
    Controls message."""
    qmsg = getattr(q, "message", None)
    if qmsg is None:
        return
    bot = q.get_bot()
    from . import rk
    dmid = qmsg.chat.id
    mid = p.dm_panels.get(dmid) if p is not None else None
    try:
        if isinstance(q, rk.RKQuery) and mid is not None:
            m = await _edit_panel_msg(bot, dmid, mid, _private_text(cid, p), dmid in p.dm_media)
        elif isinstance(q, rk.RKQuery):
            raise _NoPanel   # nothing registered: fall to the fresh send below
        else:
            m = await _edit_panel_msg(bot, dmid, qmsg.message_id,
                                      _private_text(cid, p), bool(getattr(qmsg, "photo", None)))
    except (TelegramError, _NoPanel):
        try:
            m = await _dm_card_send(bot, dmid, _private_text(cid, p), q.from_user.id)
        except TelegramError:
            return
    if p is not None:
        _register_dm_panel(p, dmid, m, mid, src="show", uid=q.from_user.id,
                           bot=bot, cid=cid)
    await _dm_controls(bot, dmid, q.from_user.id, cid, p, back,
                       keep_mid=(p.dm_panels.get(dmid) if p is not None else None))


async def _animate_search(bot, chat_id: int, mid: int, query: str,
                          lang: int | None = None, photo: bool = False) -> None:
    # lang: the chat whose locale drives the text (channel id for the channel DM flow)
    # photo: the status is an rk picture card - the animation rides its caption
    """Cycle the status line 'Searching.', 'Searching..', 'Searching...' while
    the resolver works so the wait visibly looks like a live search."""
    lid = chat_id if lang is None else lang
    dots = 1
    try:
        for _ in range(50):   # ~60s cap: a wedged resolver must not spam edits
            try:
                text = tr(lid, "MUSIC_SEARCHING_ANIM", dots="." * dots,
                          query=esc(query[:80]))
                if photo:
                    await bot.edit_message_caption(chat_id=chat_id, message_id=mid,
                                                   caption=text, parse_mode="HTML")
                else:
                    await bot.edit_message_text(chat_id=chat_id, message_id=mid,
                                                text=text, parse_mode="HTML")
            except TelegramError:
                return
            dots = dots % 3 + 1
            await asyncio.sleep(1.2)
    except asyncio.CancelledError:
        pass


async def _stop_search_anim(anim) -> None:
    if anim is None:
        return
    anim.cancel()
    try:
        await anim
    except (asyncio.CancelledError, Exception):  # noqa: BLE001
        pass


async def _edit_status(bot, chat_id: int, status, text: str, markup=None, uid: int = 0):
    """One message for the whole request: the 'Searching' post is edited into
    whatever comes next (player, queued note, error) instead of delete+send.
    rk may have turned the status into a picture card - a photo takes a caption
    edit, a plain message a text edit. Buttons go on via
    edit_message_reply_markup - passing an inline markup to edit_message_text
    in a private chat is intercepted by rk and replaced with a
    delete+re-send, which would churn the message instead of editing it."""
    try:
        if status is not None:
            if getattr(status, "photo", None):
                m = await bot.edit_message_caption(chat_id=chat_id, message_id=status.message_id,
                                                   caption=text, parse_mode="HTML")
            else:
                m = await bot.edit_message_text(chat_id=chat_id, message_id=status.message_id,
                                                text=text, parse_mode="HTML",
                                                disable_web_page_preview=True)
            if isinstance(markup, InlineKeyboardMarkup):
                try:
                    await bot.edit_message_reply_markup(chat_id=chat_id,
                                                        message_id=status.message_id,
                                                        reply_markup=markup)
                except TelegramError:
                    pass
            return m
    except TelegramError:
        pass
    if markup is None:
        return await _dm_card_send(bot, chat_id, text, uid)   # ticker-bound cards must stay markup-free
    return await bot.send_message(chat_id, text, parse_mode="HTML",
                                  disable_web_page_preview=True, reply_markup=markup)


# ------------------------------------------------------------------ command
@on_input("music_add")
async def in_music_add(update, ctx, pend, msg):
    """Channel admins add songs from the private Player screen - the channel
    itself stays silent (no searching/not-found posts). All feedback lands here
    in DM, including the real join/promote error when the Helper cannot play."""
    cid, u = pend["target"], update.effective_user
    query = (msg.text or "").strip()
    if not query:
        await msg.reply_text("⚠️ Send a song name or a link.")
        return True
    from .menu import clear_pending
    clear_pending(pend["user_id"], pend["chat_id"])
    vc = database.get().get_path(cid, "music.vc", True)
    # plain card, not reply_text: a home keyboard on the status would freeze
    # the searching animation and block the morph into the player card
    status = await _dm_card_send(ctx.bot, msg.chat.id,
                                 tr(cid, "MUSIC_SEARCHING", query=esc(query[:80])),
                                 u.id if u else 0)
    anim = asyncio.get_running_loop().create_task(
        _animate_search(ctx.bot, msg.chat.id, status.message_id, query, lang=cid,
                        photo=bool(getattr(status, "photo", None)))) if status else None
    if vc:
        warm = asyncio.get_running_loop().create_task(voice.seat(cid, ctx.bot))
        warm.add_done_callback(lambda t: None if t.cancelled() else t.exception())
    try:
        track = await _resolve(query, vc)
    except Exception:  # noqa: BLE001 - a resolver crash still gets a clean answer
        await _stop_search_anim(anim)
        await _edit_status(ctx.bot, msg.chat.id, status, tr(cid, "MUSIC_FAIL"))
        return True
    await _stop_search_anim(anim)
    if track is None:
        await _edit_status(ctx.bot, msg.chat.id, status, tr(cid, "MUSIC_NOT_FOUND"))
        return True
    track["by"] = (f"@{u.username}" if getattr(u, "username", None) else mention(u.id, fullname(u))) if u else ""
    track["uid"] = u.id if u else 0
    track["chan"] = True
    res = "novoice"
    if vc:
        res = await voice.enqueue(cid, track, ctx.bot)
    p = voice.get(cid)
    if res == "playing":
        if p is not None:
            _ensure_progress(cid)
            await _show_channel_panel(ctx.bot, cid, p)
        # the searching post becomes the player: one message, edits only
        m = await _edit_status(ctx.bot, msg.chat.id, status, _private_text(cid, p),
                               uid=msg.from_user.id)
        if p is not None:
            if status is not None and getattr(m, "message_id", None) != status.message_id:
                try:   # the searching post lost the edit race - do not leave it behind
                    await ctx.bot.delete_message(msg.chat.id, status.message_id)
                except TelegramError:
                    pass
            if getattr(m, "message_id", None) is None:
                # a non-Message reply (bool/None) would register the status
                # mid as the panel - send a real card instead
                m = await _dm_card_send(ctx.bot, msg.chat.id, _private_text(cid, p),
                                        msg.from_user.id)
            _register_dm_panel(p, msg.chat.id, m, src="add",
                               uid=msg.from_user.id, bot=ctx.bot, cid=cid)
            await _dm_controls(ctx.bot, msg.chat.id, msg.from_user.id, cid, p, "c_music")
        return True
    if res == "queued" and p is not None:
        await _edit_status(ctx.bot, msg.chat.id, status,
                           tr(cid, "MUSIC_QUEUED", n=len(p.queue), title=esc(track["title"])))
        await _refresh_panel(ctx.bot, cid)
        return True
    if res == "full":
        voice.cleanup(track)
        await _edit_status(ctx.bot, msg.chat.id, status, tr(cid, "MUSIC_FULL"))
        return True
    voice.cleanup(track)
    err = voice._last_errors.get(cid)
    await _edit_status(ctx.bot, msg.chat.id, status,
                       tr(cid, "MUSIC_FAIL") + (f"\n<code>{esc(err[:140])}</code>" if err else ""))
    return True


@command("music", "song", role="👥", desc="Play a song in the voice chat or send it")
async def cmd_music(update: Update, ctx: ContextTypes.DEFAULT_TYPE, args: str):
    chat, msg = update.effective_chat, update.effective_message
    chan = chat.type == "channel"   # channel commands stay silent: no chatter posts
    query = (args or "").strip()
    if not query:
        rep = msg.reply_to_message
        query = (((rep.text or rep.caption) if rep else "") or "").strip()
    if not query:
        if chan:
            return
        return await say(ctx, chat.id, tr(chat.id, "MUSIC_USAGE"))

    vc = database.get().get_path(chat.id, "music.vc", True)
    status = None if chan else await say(ctx, chat.id, tr(chat.id, "MUSIC_SEARCHING", query=esc(query[:80])))
    anim = None
    if status is not None:
        anim = asyncio.get_running_loop().create_task(
            _animate_search(ctx.bot, chat.id, status.message_id, query,
                            photo=bool(getattr(status, "photo", None))))
    if vc:
        # boot the call engine AND join/promote the Helper while the song
        # resolves; the callback drains any startup error so nothing is left
        warm = asyncio.get_running_loop().create_task(voice.seat(chat.id, ctx.bot))
        warm.add_done_callback(lambda t: None if t.cancelled() else t.exception())
    try:
        track = await _resolve(query, vc)
    finally:
        await _stop_search_anim(anim)

    res = None
    if track is not None:
        u = update.effective_user
        # @username mentions reliably anchor the selective bottom keyboard;
        # fall back to a profile-link mention for users without a username
        track["by"] = (f"@{u.username}" if getattr(u, "username", None)
                       else mention(u.id, fullname(u))) if u else ""
        track["uid"] = u.id if u else 0
        track["cmd_mid"] = msg.message_id
        if chat.type == "channel":
            track["by"] = "Channel admins"
            track["chan"] = True
        res = "novoice"
        if vc:
            res = await voice.enqueue(chat.id, track, ctx.bot)
        p = voice.get(chat.id)
        if p is not None:
            p.chan = chat.type == "channel"
        if res == "playing" and p is not None:
            if status is not None:
                try:
                    await status.delete()
                except TelegramError:
                    pass
            _ensure_progress(chat.id)   # before the panel send: the clock must survive a failed keyboard
            await _show_panel(ctx.bot, chat.id, p)   # groups: the classic panel post; channels: silent
            return
        if res == "queued" and p is not None:
            text = tr(chat.id, "MUSIC_QUEUED", n=len(p.queue), title=esc(track["title"]))
            if status is not None:
                try:
                    await ctx.bot.edit_message_text(
                        chat_id=chat.id, message_id=status.message_id,
                        text=text, parse_mode="HTML")
                except TelegramError:
                    pass
            elif not chan:
                await say(ctx, chat.id, text)
            await _refresh_panel(ctx.bot, chat.id)
            return
        # "novoice" / "full" - the voice chat is not reachable: send the file
        if res == "full" or chan:
            sent = False   # queue is full - say so below, do not pretend the song was missing
            voice.cleanup(track)   # channels never get file posts either
        else:
            if (not track.get("path") and track.get("url")
                    and int(track.get("duration") or 0) <= MAX_SECONDS):
                # stream-only track and no voice: fetch the audio file so the
                # send-audio fallback has something real to send - but never
                # fetch what send_audio could not carry anyway
                import shutil
                tmpdir = voice.make_track_dir()
                path, _info = await _yt_download({"url": track["url"]}, tmpdir, MAX_BYTES, timeout=420)
                if path:
                    track.update(path=path, tmpdir=tmpdir)
                else:
                    shutil.rmtree(tmpdir, ignore_errors=True)
            oversized = False
            try:
                oversized = os.path.getsize(track["path"]) > MAX_BYTES
            except OSError:
                oversized = True
            hit = None if oversized else (_cache_get(track["key"]) if track.get("key") else None)
            if hit and await _send_cached(ctx, chat.id, msg.message_id, hit):
                sent = True
            elif oversized:
                sent = False   # a vc-length file can't ride send_audio
            else:
                sent_msg = await _send(ctx, chat.id, msg.message_id, track["path"],
                                       track["title"], track["performer"], track["duration"])
                sent = sent_msg is not None
                if sent_msg and track.get("key"):
                    _cache_put(track["key"], sent_msg, track["title"],
                               track["performer"], track["duration"])
            voice.cleanup(track)
    else:
        sent = False

    if not sent and not chan:
        key = "MUSIC_FULL" if track is not None and res == "full" else "MUSIC_NOT_FOUND"
        # one message per request: the searching post becomes the answer
        if status is not None:
            try:
                await ctx.bot.edit_message_text(chat_id=chat.id, message_id=status.message_id,
                                                text=tr(chat.id, key), parse_mode="HTML")
            except TelegramError:
                pass
        else:
            await say(ctx, chat.id, tr(chat.id, key))
    elif status is not None:
        try:
            await status.delete()
        except TelegramError:
            pass


async def channel_command(update: Update, ctx: ContextTypes.DEFAULT_TYPE) -> bool:
    """/music in a channel. Channels never get a public response - the post is
    deleted silently and admins add songs from the private Player screen
    (channel management -> Music -> Add Song) instead."""
    msg = update.channel_post
    txt = (getattr(msg, "text", None) or "").strip()
    if not txt.startswith("/"):
        return False
    head, _, _args = txt.partition(" ")
    name, _, target = head[1:].lower().partition("@")
    if name not in ("music", "song") or (target and target != (ctx.bot.username or "").lower()):
        return False
    try:
        await msg.delete()
    except TelegramError:
        pass
    return True


@action("music_status")
async def a_music_status(update, ctx, cid, q):
    await q.answer(await voice.helper_status(cid, ctx.bot), show_alert=True)


@action("cmusic")
async def a_cmusic(update, ctx, cid, q):
    """Player screen inside the private channel management menu (c_music)."""
    await q.answer()
    await _show_private_panel(q, cid, voice.get(cid), "c_music")


async def open_private(update, ctx, cid: int):
    """?start=music<chatid> - opens that chat's player controls in private."""
    p = voice.get(cid)
    u = update.effective_user
    allowed = False
    if p is not None and p.now is not None:
        if p.now.get("uid") == u.id:
            allowed = True
        else:
            try:
                from .menu import authorize
                allowed = await authorize(ctx, u.id, cid)
            except Exception:  # noqa: BLE001 - fall back to the plain member check
                try:
                    who = await ctx.bot.get_chat_member(cid, u.id)
                    allowed = who.status in ("administrator", "creator")
                except TelegramError:
                    allowed = False
    if not allowed:
        deny = "MUSIC_ADMINS_ONLY" if (p is not None and p.chan) else "MUSIC_REQUESTER_ONLY"
        return await ctx.bot.send_message(update.effective_chat.id, tr(cid, deny),
                                          parse_mode="HTML")
    m = await _dm_card_send(ctx.bot, update.effective_chat.id, _private_text(cid, p), u.id)
    if m is not None and p is not None:
        _register_dm_panel(p, update.effective_chat.id, m,
                           src="open", uid=u.id, bot=ctx.bot, cid=cid)
        await _dm_controls(ctx.bot, update.effective_chat.id, u.id, cid, p,
                           "c_music" if p.chan else "home")


def register(app):
    voice.bind(app.bot, _track_ended, _silent_fallback)
    app.add_handler(CallbackQueryHandler(_mu_cb, pattern=r"^mu\|"))
