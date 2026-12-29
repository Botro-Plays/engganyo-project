"""Additional read models and audited mutations for the website admin bridge.

Every mutation is narrow, explicit, and naturally idempotent where Telegram or
database semantics allow it. Backup delivery goes only to configured owner
private chats; database bytes never enter the platform API or web browser.
"""
from __future__ import annotations

import io
import json
import time
from typing import Any

from telegram.error import TelegramError

from . import config, database

MAX_LIMIT = 100


def _json(raw: str | None, default: Any) -> Any:
    if not raw:
        return default
    try:
        return json.loads(raw)
    except (TypeError, ValueError):
        return default


def _limit(params: dict, default=25) -> int:
    try:
        return max(1, min(int(params.get("limit", default)), MAX_LIMIT))
    except (TypeError, ValueError):
        return default


def _offset(params: dict) -> int:
    try:
        return max(0, int(params.get("offset", 0)))
    except (TypeError, ValueError):
        return 0


def _int(params: dict, key: str) -> int:
    try:
        value = int(params.get(key) or 0)
    except (TypeError, ValueError):
        value = 0
    if not value:
        raise ValueError(f"{key} is required")
    return value


def _page(rows, total, limit, offset, key):
    return {key: rows, "total": total, "limit": limit, "offset": offset}


def _blocklist_add_one(user_id: int, reason="", until=0):
    database.get().x("INSERT OR REPLACE INTO global_blocklist(user_id,reason,until,ts) VALUES(?,?,?,?)",
                     (user_id, reason or "", until, int(time.time())))


def blocklist_add(params: dict) -> dict:
    user_id = _int(params, "userId")
    duration = int(params.get("durationSeconds") or 0)
    reason = str(params.get("reason") or "web_admin")[:300]
    until = int(time.time()) + duration if duration > 0 else 0
    _blocklist_add_one(user_id, reason, until)
    return {"userId": user_id, "blocked": True, "until": until}


def blocklist_remove(params: dict) -> dict:
    user_id = _int(params, "userId")
    database.get().x("DELETE FROM global_blocklist WHERE user_id=?", (user_id,))
    return {"userId": user_id, "blocked": False}


def blocklist_import(params: dict) -> dict:
    raw = params.get("userIds")
    if not isinstance(raw, list):
        raise ValueError("userIds must be a list")
    ids = sorted({int(x) for x in raw if str(x).lstrip("-").isdigit()})[:1000]
    for user_id in ids:
        database.get().x("INSERT OR IGNORE INTO global_blocklist(user_id,reason,until,ts) VALUES(?,?,?,?)",
                         (user_id, "web_import", 0, int(time.time())))
    return {"imported": len(ids)}


def whitelist_update(params: dict) -> dict:
    raw = params.get("entries")
    if not isinstance(raw, list):
        raise ValueError("entries must be a list")
    entries = []
    seen = set()
    for item in raw[:500]:
        text = str(item).strip()[:200]
        if text and text.lower() not in seen:
            entries.append(text)
            seen.add(text.lower())
    database.get().kv_set("global_whitelist", entries)
    return {"entries": entries, "total": len(entries)}


def whitelist_clear() -> dict:
    database.get().kv_set("global_whitelist", [])
    return {"entries": [], "total": 0}


def system_set_reduced(params: dict) -> dict:
    enabled = bool(params.get("enabled"))
    database.get().kv_set("reduced", enabled)
    return {"reducedMode": enabled}


def system_clear_caches(params: dict, ctx) -> dict:
    if ctx is not None:
        ctx.bot_data.pop("admin_cache", None)
    database.get()._settings_cache.clear()
    return {"cachesCleared": True}


async def system_db_backup_to_owners(params: dict, ctx) -> dict:
    if ctx is None:
        raise ValueError("Telegram runtime is unavailable")
    if not config.OWNER_IDS:
        raise ValueError("no owner ids are configured")
    d = database.get()
    d.con.execute("PRAGMA wal_checkpoint(TRUNCATE)")
    with open(config.DB_PATH, "rb") as handle:
        payload = handle.read()
    delivered = 0
    errors = []
    for owner_id in list(config.OWNER_IDS):
        try:
            bio = io.BytesIO(payload)
            bio.name = "guardbot.db"
            await ctx.bot.send_document(owner_id, bio, caption="Guardbot database backup requested from Engganyo admin")
            delivered += 1
        except TelegramError as e:
            errors.append({"ownerId": owner_id, "error": str(e)[:200]})
    return {"delivered": delivered, "ownerCount": len(config.OWNER_IDS), "errors": errors}



async def social_post_send(params: dict, ctx) -> dict:
    """Post one Social Studio message to a channel or group the main bot administers.

    Only the bot account sends; helper accounts keep their never-sends posture.
    """
    if ctx is None or getattr(ctx, "bot", None) is None:
        raise ValueError("Telegram runtime is unavailable")
    chat_id = params.get("chatId")
    if isinstance(chat_id, str):
        chat_id = chat_id.strip()
        if chat_id.lstrip("-").isdigit():
            chat_id = int(chat_id)
    if not chat_id:
        raise ValueError("chatId is required")
    text = str(params.get("text") or "").strip()
    if not text:
        raise ValueError("text is required")
    media = [u for u in (params.get("mediaUrls") or []) if isinstance(u, str) and u.startswith("https://")][:10]
    message_ids = []
    if media:
        first = await ctx.bot.send_photo(chat_id=chat_id, photo=media[0], caption=text[:1024])
        message_ids.append(first.message_id)
        for url in media[1:]:
            extra = await ctx.bot.send_photo(chat_id=chat_id, photo=url)
            message_ids.append(extra.message_id)
    else:
        msg = await ctx.bot.send_message(chat_id=chat_id, text=text[:4096])
        message_ids.append(msg.message_id)
    return {"chatId": str(chat_id), "messageId": message_ids[0], "messageIds": message_ids}

READ_HANDLERS = {}

MUTATION_HANDLERS = {
    "BLOCKLIST_ADD": blocklist_add,
    "BLOCKLIST_REMOVE": blocklist_remove,
    "BLOCKLIST_IMPORT": blocklist_import,
    "WHITELIST_UPDATE": whitelist_update,
    "WHITELIST_CLEAR": lambda p: whitelist_clear(),
    "SYSTEM_SET_REDUCED": system_set_reduced,
    "SYSTEM_CLEAR_CACHES": system_clear_caches,
    "SYSTEM_DB_BACKUP_TO_OWNERS": system_db_backup_to_owners,
    "SOCIAL_POST_SEND": social_post_send,
}
