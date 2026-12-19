"""Music: /music <song> - searches YouTube through yt-dlp (the same approach
every music bot uses) and the bot sends the audio with title/artist/duration.
When YouTube is unreachable from the host (datacenter blocks happen), it falls
back to a global Telegram audio search through the Engganyo Helper userbot."""
from __future__ import annotations

import asyncio
import glob
import logging
import os
import random
import tempfile

from telegram import Update
from telegram.error import TelegramError
from telegram.ext import ContextTypes

from .. import database, userbot
from ..core.punish import say
from ..core.registry import command
from ..lang import tr

log = logging.getLogger(__name__)

RESULTS = 5          # hits to try in order until one downloads and sends
MAX_SECONDS = 600    # skip uploads longer than 10 minutes
MAX_BYTES = 45 * 1024 * 1024   # stay under the 50 MB Bot-API upload cap
CACHE_MAX = 5000     # file_id rows kept in the kv table (each is ~100 bytes)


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
    except Exception:  # noqa: BLE001
        pass


def _yt_opts(**extra):
    return {"quiet": True, "noplaylist": True, "noprogress": True, **extra}


async def _yt_search(query: str, limit: int) -> list | None:
    """ytsearch metadata (no download): [{id,title,duration,...}], [] on
    failure, None when yt-dlp is not installed."""
    try:
        import yt_dlp
    except ImportError:
        return None
    try:
        def _run():
            with yt_dlp.YoutubeDL(_yt_opts(extract_flat=True)) as ydl:
                return ydl.extract_info(f"ytsearch{limit}:{query}", download=False)
        info = await asyncio.wait_for(asyncio.to_thread(_run), timeout=40)
        return [e for e in (info or {}).get("entries") or [] if e]
    except Exception as e:  # noqa: BLE001
        log.info("yt music search failed: %s", e)
        return []


async def _yt_download(entry: dict, workdir: str) -> tuple[str | None, dict]:
    """Download bestaudio without conversion (no ffmpeg in the image).
    Returns (file_path, info) or (None, {})."""
    import yt_dlp
    url = entry.get("url") or (f"https://www.youtube.com/watch?v={entry['id']}" if entry.get("id") else None)
    if not url:
        return None, {}
    opts = _yt_opts(
        format="bestaudio[ext=m4a]/bestaudio",
        outtmpl=os.path.join(workdir, "%(id)s.%(ext)s"),
        max_filesize=MAX_BYTES,
    )
    try:
        def _run():
            with yt_dlp.YoutubeDL(opts) as ydl:
                return ydl.extract_info(url, download=True)
        info = await asyncio.wait_for(asyncio.to_thread(_run), timeout=180)
    except Exception as e:  # noqa: BLE001
        log.info("yt music download failed: %s", e)
        return None, {}
    files = [f for f in glob.glob(os.path.join(workdir, "*"))
             if 0 < os.path.getsize(f) <= MAX_BYTES]
    return (files[0], info or {}) if files else (None, {})


async def _send(ctx, chat_id: int, reply_to: int, path: str, title: str,
                performer: str, duration: int):
    ext = os.path.splitext(path)[1] or ".m4a"
    try:
        with open(path, "rb") as f:
            return await ctx.bot.send_audio(
                chat_id, audio=f, filename=f"{title[:48]}{ext}", title=title[:64],
                performer=(performer or "")[:64], duration=duration or None,
                reply_to_message_id=reply_to, allow_sending_without_reply=True)
    except TelegramError as e:
        log.info("music send failed: %s", e)
        return None


async def _send_cached(ctx, chat_id: int, reply_to: int, hit: dict) -> bool:
    try:
        await ctx.bot.send_audio(
            chat_id, audio=hit["f"], title=(hit.get("t") or "")[:64],
            performer=(hit.get("p") or "")[:64], duration=hit.get("d") or None,
            reply_to_message_id=reply_to, allow_sending_without_reply=True)
        return True
    except TelegramError as e:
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


@command("music", "song", role="👥", desc="Search for a song and send it")
async def cmd_music(update: Update, ctx: ContextTypes.DEFAULT_TYPE, args: str):
    chat, msg = update.effective_chat, update.effective_message
    query = (args or "").strip()
    if not query:
        rep = msg.reply_to_message
        query = (((rep.text or rep.caption) if rep else "") or "").strip()
    if not query:
        return await say(ctx, chat.id, tr(chat.id, "MUSIC_USAGE"))

    status = await say(ctx, chat.id, tr(chat.id, "MUSIC_SEARCHING"))
    sent = False

    # Path 1 - YouTube via yt-dlp: flat search, then download bestaudio as-is
    # (m4a plays in Telegram; no ffmpeg needed).
    try:
        entries = await _yt_search(query, RESULTS)
    except Exception as e:  # noqa: BLE001
        log.info("music yt search crashed: %s", e)
        entries = []
    with tempfile.TemporaryDirectory(prefix="music-") as workdir:
        for e in entries or []:
            dur = int(e.get("duration") or 0)
            if dur > MAX_SECONDS:
                continue
            key = f"mu:yt:{e['id']}" if e.get("id") else None
            hit = _cache_get(key) if key else None
            if hit and await _send_cached(ctx, chat.id, msg.message_id, hit):
                sent = True
                break
            path, info = await _yt_download(e, workdir)
            if not path:
                continue
            title = (e.get("title") or info.get("title") or "Music")[:64]
            performer = (e.get("uploader") or e.get("channel") or info.get("uploader") or "")[:64]
            sent_msg = await _send(ctx, chat.id, msg.message_id, path, title,
                                   performer, dur or int(info.get("duration") or 0))
            if sent_msg:
                sent = True
                if key:
                    _cache_put(key, sent_msg, title, performer, dur or int(info.get("duration") or 0))
                break
            try:
                os.remove(path)
            except OSError:
                pass

    # Path 2 - the Helper userbot runs a global Telegram audio search and the
    # bot re-uploads the file (read-only for the account).
    hits = None
    if not sent:
        try:
            hits = await userbot.music_search(query, RESULTS)
        except Exception as e:  # noqa: BLE001
            log.info("music tg search crashed: %s", e)
        for m in hits or []:
            tkey = f"mu:tg:{getattr(m, 'chat_id', 0) or 0}:{getattr(m, 'id', 0)}"
            hit = _cache_get(tkey)
            if hit and await _send_cached(ctx, chat.id, msg.message_id, hit):
                sent = True
                break
            data = await userbot.music_download(m)
            if not data or len(data) > MAX_BYTES:
                continue
            title, performer, duration = _tg_meta(m)
            try:
                sent_msg = await ctx.bot.send_audio(
                    chat.id, audio=data, filename=f"{title[:48]}.mp3", title=title[:64],
                    performer=performer, duration=duration or None,
                    reply_to_message_id=msg.message_id,
                    allow_sending_without_reply=True)
                sent = True
                _cache_put(tkey, sent_msg, title, performer, duration)
                break
            except TelegramError as e:
                log.info("music send failed: %s", e)

    if status is not None:
        try:
            await status.delete()
        except TelegramError:
            pass
    if not sent:
        await say(ctx, chat.id, tr(chat.id, "MUSIC_OFFLINE" if entries is None and hits is None else "MUSIC_NOT_FOUND"))
