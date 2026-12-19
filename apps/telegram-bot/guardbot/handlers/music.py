"""Music: /music <song> - the Engganyo Helper userbot runs a global Telegram
audio search (bots cannot search globally) and the bot delivers the best hit
as a normal audio message, title and artist included."""
from __future__ import annotations

import logging

from telegram import Update
from telegram.error import TelegramError
from telegram.ext import ContextTypes

from .. import userbot
from ..core.punish import say
from ..core.registry import command
from ..lang import tr

log = logging.getLogger(__name__)

RESULTS = 5          # hits to try in order until one downloads and sends
MAX_BYTES = 45 * 1024 * 1024   # stay under the 50 MB Bot-API upload cap


def _audio_meta(m):
    """(title, performer, seconds) extracted from a Telethon audio message."""
    title = performer = None
    duration = 0
    doc = getattr(m, "audio", None)
    for a in getattr(doc, "attributes", []) or []:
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

    try:
        hits = await userbot.music_search(query, RESULTS)
    except Exception as e:  # noqa: BLE001
        log.info("music search crashed: %s", e)
        hits = None
    if hits is None:
        return await say(ctx, chat.id, tr(chat.id, "MUSIC_OFFLINE"))
    if not hits:
        return await say(ctx, chat.id, tr(chat.id, "MUSIC_NOT_FOUND"))

    sent = False
    for m in hits:
        data = await userbot.music_download(m)
        if not data or len(data) > MAX_BYTES:
            continue
        title, performer, duration = _audio_meta(m)
        try:
            await ctx.bot.send_audio(
                chat.id, audio=data, filename=f"{title}.mp3", title=title,
                performer=performer, duration=duration or None,
                reply_to_message_id=msg.message_id,
                allow_sending_without_reply=True)
            sent = True
            break
        except TelegramError as e:
            log.info("music send failed: %s", e)

    if status is not None:
        try:
            await status.delete()
        except TelegramError:
            pass
    if not sent:
        await say(ctx, chat.id, tr(chat.id, "MUSIC_FAIL"))
