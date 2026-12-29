"""Website admin bridge for the Telegram developer panel.

The bot polls outward through the already authenticated platform channel,
executes narrow read-only commands against local SQLite state, and returns
sanitized aggregates or rows. This module must never return bot tokens,
clone tokens, raw media file ids, cookies, passwords, or the database path.
"""
from __future__ import annotations

import asyncio
import json
import logging
import inspect
from typing import Any

from telegram.error import BadRequest, Forbidden, TelegramError
from telegram.ext import ContextTypes

from . import config, database, platform_api, userbot
from .admin_bridge_announcements import MUTATION_HANDLERS as ANNOUNCEMENT_MUTATIONS, READ_HANDLERS as ANNOUNCEMENT_READS, recover_delivery_jobs
from .admin_bridge_features import MUTATION_HANDLERS, READ_HANDLERS

USERBOT_HANDLERS = {
    "USERBOT_LIST": userbot.cmd_list,
    "USERBOT_DEFAULTS_GET": userbot.cmd_list,
    "USERBOT_DEFAULTS_SET": userbot.cmd_defaults_set,
    "USERBOT_START_LOGIN": userbot.cmd_start_login,
    "USERBOT_SUBMIT_CODE": userbot.cmd_submit_code,
    "USERBOT_SUBMIT_PASSWORD": userbot.cmd_submit_password,
    "USERBOT_REMOVE": userbot.cmd_remove,
    "USERBOT_ACCOUNT_UPDATE": userbot.cmd_account_update,
    "USERBOT_SYNC_PROFILE": userbot.cmd_sync,
    "USERBOT_HEALTH": userbot.cmd_health,
    "USERBOT_PROXY_TEST": userbot.cmd_proxy_test,
    "USERBOT_PROXIES_GET": userbot.cmd_proxies_get,
    "USERBOT_PROXIES_SET": userbot.cmd_proxies_set,
}

log = logging.getLogger(__name__)
POLL_INTERVAL_S = 3
MAX_LIMIT = 100
DEFAULT_LIMIT = 25


def _json(raw: str | None, default: Any) -> Any:
    if not raw:
        return default
    try:
        return json.loads(raw)
    except (TypeError, ValueError):
        return default


def _limit(params: dict, default: int = DEFAULT_LIMIT) -> int:
    try:
        return max(1, min(int(params.get("limit", default)), MAX_LIMIT))
    except (TypeError, ValueError):
        return default


def _offset(params: dict) -> int:
    try:
        return max(0, int(params.get("offset", 0)))
    except (TypeError, ValueError):
        return 0


def _page(rows, total: int, limit: int, offset: int, key: str) -> dict:
    return {key: rows, "total": total, "limit": limit, "offset": offset}


def _media_summary(media: Any) -> dict | None:
    if not isinstance(media, dict):
        return None
    return {"type": media.get("type"), "hasMedia": True}


def _message_summary(raw: str | None, include_text: bool = False) -> dict:
    data = _json(raw, {})
    text = data.get("text") or ""
    out = {
        "textLength": len(text),
        "hasButtons": bool(data.get("buttons")),
        "media": _media_summary(data.get("media")),
    }
    if include_text:
        out["text"] = text[:4000]
        out["buttons"] = (data.get("buttons") or "")[:8000]
    return out


def _main_bot_id(ctx=None) -> int:
    if ctx is not None and getattr(getattr(ctx, "bot", None), "id", None):
        return int(ctx.bot.id)
    raw = str(config.BOT_TOKEN or "").split(":", 1)[0]
    return int(raw) if raw.isdigit() else 0


def _announcement_public(row, include_message: bool = False) -> dict:
    return {
        "id": row["id"], "active": bool(row["active"]), "createdAt": row["created"],
        "sent": row["sent"], "failed": row["failed"], "shown": row["shown"], "lastAt": row["last_at"],
        "byAdmin": row["by_admin"], "dm": bool(row["dm"]), "groupsMode": bool(row["grp"]),
        "mentionEvery": row["every"], "bots": _json(row["bots"], []),
        "selectedGroups": _json(row["groups"], []),
        "selectedChannels": [],
        "selectedUsers": _json(row["users"], []) if "users" in row.keys() else [],
        "message": _message_summary(row["data"], include_message),
    }


def announcement_get(params: dict) -> dict:
    announcement_id = int(params.get("announcementId") or 0)
    row = database.get().one("SELECT * FROM announcements WHERE id=?", (announcement_id,))
    if not row:
        return {"announcement": None}
    return {"announcement": _announcement_public(row, include_message=True)}


async def social_tg_admin_chats(params: dict, ctx=None) -> dict:
    """Chats where the given Telegram user is an admin/creator and this bot is
    active. Live get_chat_member checks keep it correct right after the bot is
    added; chats are the ones this bot already tracks."""
    if ctx is None:
        return {"chats": []}
    try:
        uid = int(params.get("telegramUserId") or 0)
    except (TypeError, ValueError):
        return {"chats": []}
    if uid <= 0:
        return {"chats": []}
    rows = database.get().q(
        "SELECT b.chat_id, c.title, c.type, c.member_count FROM bot_chats b "
        "JOIN chats c ON c.chat_id=b.chat_id "
        "WHERE b.bot_id=? AND b.active=1 AND c.active=1 AND c.banned=0 "
        "AND c.type IN ('group','supergroup','channel') ORDER BY b.ts DESC LIMIT 400",
        (ctx.bot.id,))
    chats: list[dict] = []

    async def check(r) -> None:
        try:
            m = await ctx.bot.get_chat_member(r["chat_id"], uid)
        except (BadRequest, Forbidden):
            return
        except TelegramError:
            return
        if m.status in ("administrator", "creator"):
            chats.append({
                "chatId": r["chat_id"], "title": r["title"] or "",
                "type": r["type"] or "", "memberCount": r["member_count"] or 0,
            })

    for i in range(0, len(rows), 6):
        await asyncio.gather(*(check(r) for r in rows[i:i + 6]))
    return {"chats": chats}


HANDLERS = {
    "ANNOUNCEMENT_GET": announcement_get,
    "SOCIAL_TG_CHATS": social_tg_admin_chats,
    **READ_HANDLERS,
    **MUTATION_HANDLERS,
    **ANNOUNCEMENT_READS,
    **ANNOUNCEMENT_MUTATIONS,
    **USERBOT_HANDLERS,
}

MUTATION_TYPES = set(MUTATION_HANDLERS) | set(ANNOUNCEMENT_MUTATIONS) | {
    "USERBOT_START_LOGIN", "USERBOT_SUBMIT_CODE", "USERBOT_SUBMIT_PASSWORD",
    "USERBOT_REMOVE", "USERBOT_SYNC_PROFILE", "USERBOT_DEFAULTS_SET",
    "USERBOT_PROXIES_SET", "USERBOT_ACCOUNT_UPDATE", "SOCIAL_POST_SEND",
}


def _effect_key(command: dict) -> str | None:
    command_id = command.get("commandId")
    return f"webcmd:{command_id}" if command_id else None


async def execute(command: dict, ctx=None) -> dict:
    command_type = command.get("type")
    handler = HANDLERS.get(command_type)
    if handler is None:
        raise ValueError(f"Unsupported admin command type: {command.get('type')}")
    params = command.get("params") or {}
    if not isinstance(params, dict):
        raise ValueError("params must be an object")
    if command_type and command_type.startswith("USERBOT_"):
        params = userbot.unseal(params)
    effect_key = _effect_key(command) if command_type in MUTATION_TYPES else None
    if effect_key:
        prior = database.get().kv_get(effect_key, None)
        if isinstance(prior, dict):
            return {**prior, "reused": True}
    arity = len(inspect.signature(handler).parameters)
    if arity >= 3:
        value = handler(params, ctx, command)
    elif arity == 2:
        value = handler(params, ctx)
    else:
        value = handler(params)
    if inspect.isawaitable(value):
        value = await value
    if effect_key and isinstance(value, dict):
        database.get().kv_set(effect_key, value)
    return value


_DELIVERY_RECOVERY_DONE = False


async def poll_once(ctx=None) -> int:
    global _DELIVERY_RECOVERY_DONE
    if not platform_api.enabled():
        return 0
    if not _DELIVERY_RECOVERY_DONE and ctx is not None:
        recover_delivery_jobs(ctx)
        _DELIVERY_RECOVERY_DONE = True
    await platform_api.recover_admin_commands()
    # Execute one leased command at a time. A slow proxy probe must not let
    # commands waiting behind it expire and be claimed by another worker.
    commands = await platform_api.claim_admin_commands(1)
    if not commands:
        return 0
    done = 0
    for command in commands:
        command_id = command.get("commandId")
        token = command.get("claimToken")
        try:
            result = await execute(command, ctx)
        except Exception as e:  # noqa: BLE001 - failures return through the fenced channel
            log.warning("admin command %s failed: %s", command.get("type"), e)
            await platform_api.fail_admin_command(command_id, token, str(e))
            continue
        completed = await platform_api.complete_admin_command(command_id, token, result)
        if completed:
            done += 1
    return done


async def poll_job(ctx: ContextTypes.DEFAULT_TYPE):
    try:
        await poll_once(ctx)
    except Exception as e:  # noqa: BLE001 - the recurring job must survive network failures
        log.warning("admin bridge poll failed: %s", e)
