"""Live mirror of the bot audience (main bot + clones) for the web admin directory.

The bot pushes sweeps of bots, private users and groups/channels to the platform in small batches, so the website
reads straight from its own database (search, sort, paginate) with no command round trip. A sweep only runs when a
cheap fingerprint of the local tables changed (or as a periodic heartbeat), and rows missing from a finished sweep
are removed on the platform side. Only public Telegram profile fields leave the bot: never tokens or file ids.
"""
from __future__ import annotations

import logging
import time
import uuid

from . import database, platform_api

log = logging.getLogger(__name__)

BATCH = 200
CHECK_INTERVAL_S = 5
HEARTBEAT_S = 120

_last_fingerprint: str | None = None
_last_sweep = 0.0
_running = False


def _fingerprint() -> str:
    d = database.get()
    parts = [
        d.one("SELECT COUNT(*) c, COALESCE(MAX(ts),0) m FROM bot_users"),
        d.one("SELECT COUNT(*) c, COALESCE(MAX(ts),0) m, COALESCE(SUM(active),0) a FROM bot_chats"),
        d.one("SELECT COUNT(*) c, COALESCE(SUM(active),0) a, COALESCE(SUM(banned),0) b, COALESCE(SUM(member_count),0) s FROM chats"),
        d.one("SELECT COUNT(*) c, COALESCE(SUM(active),0) a FROM clones"),
        d.one("SELECT COUNT(*) c FROM users WHERE started=1"),
        d.one("SELECT COUNT(*) c, COALESCE(MAX(ts),0) m FROM global_blocklist"),
        d.one("SELECT COUNT(*) c, COALESCE(MAX(id),0) m, COALESCE(SUM(sent),0) s, COALESCE(SUM(failed),0) f FROM announcements"),
    ]
    extra = "|".join(str(v) for v in (
        bool(d.kv_get("reduced", False)),
        hash(str(d.kv_get("global_whitelist", []) or [])),
    ))
    return "|".join(":".join(str(v) for v in tuple(r)) for r in parts) + "|" + extra


def _main_id(ctx) -> int:
    from .admin_bridge import _main_bot_id
    return _main_bot_id(ctx)


def _bot_rows(ctx) -> list[dict]:
    d = database.get()
    main_id = _main_id(ctx)
    rows = []
    if main_id:
        username = getattr(getattr(ctx, "bot", None), "username", None) or "main bot"
        rows.append({"botId": main_id, "label": f"@{username} (main)", "isMain": True, "active": True, "ownerId": None})
    for c in d.q("SELECT bot_id,username,owner_id,active FROM clones ORDER BY username"):
        owner = d.one("SELECT first_name,last_name,username FROM users WHERE user_id=?", (c["owner_id"],)) if c["owner_id"] else None
        owner_label = None
        if owner:
            if owner["username"]:
                owner_label = "@" + owner["username"]
            else:
                owner_label = " ".join(p for p in (owner["first_name"], owner["last_name"]) if p) or None
        rows.append({"botId": c["bot_id"], "label": "@" + (c["username"] or str(c["bot_id"])), "isMain": False,
                     "active": bool(c["active"]), "ownerId": c["owner_id"], "ownerLabel": owner_label})
    for r in rows:
        bid = r["botId"]
        r["userCount"] = len(_audience_ids(bid))
        r["groupCount"] = d.one("SELECT COUNT(*) c FROM bot_chats b JOIN chats c ON c.chat_id=b.chat_id WHERE b.bot_id=? AND c.type IN ('group','supergroup')", (bid,))["c"]
        r["channelCount"] = d.one("SELECT COUNT(*) c FROM bot_chats b JOIN chats c ON c.chat_id=b.chat_id WHERE b.bot_id=? AND c.type='channel'", (bid,))["c"]
    return rows


def _audience_ids(bot_id: int) -> list[int]:
    from .handlers.announcements import _audience
    return _audience(bot_id)


def _user_rows(bots: list[dict]):
    d = database.get()
    now = int(time.time())
    for b in bots:
        bid = b["botId"]
        seen = {r["user_id"]: r["ts"] for r in d.q("SELECT user_id,ts FROM bot_users WHERE bot_id=?", (bid,))}
        for uid in sorted(set(seen) | set(_audience_ids(bid))):
            u = d.one("SELECT first_name,last_name,username,lang,started FROM users WHERE user_id=?", (uid,))
            yield {
                "botId": bid, "botLabel": b["label"], "isMain": b["isMain"], "userId": uid,
                "firstName": u["first_name"] if u else None, "lastName": u["last_name"] if u else None,
                "username": u["username"] if u else None, "lang": u["lang"] if u else None,
                "started": bool(u["started"]) if u else True, "seenAt": seen.get(uid, now),
            }


def _chat_rows(bots: list[dict]):
    d = database.get()
    labels = {b["botId"]: b for b in bots}
    for r in d.q(
            "SELECT b.bot_id,b.chat_id,b.ts,b.active AS bot_active,c.title,c.type,c.active,c.banned,c.member_count "
            "FROM bot_chats b JOIN chats c ON c.chat_id=b.chat_id WHERE c.type IN ('group','supergroup','channel')"):
        b = labels.get(r["bot_id"])
        if b is None:
            continue
        yield {
            "botId": r["bot_id"], "botLabel": b["label"], "isMain": b["isMain"], "chatId": r["chat_id"],
            "title": r["title"], "type": r["type"], "memberCount": r["member_count"] or 0,
            "active": bool(r["active"]) and bool(r["bot_active"]), "banned": bool(r["banned"]), "seenAt": r["ts"] or 0,
        }


def _blocklist_rows():
    for r in database.get().q(
            "SELECT b.user_id,b.reason,b.until,b.ts,u.first_name,u.username FROM global_blocklist b "
            "LEFT JOIN users u ON u.user_id=b.user_id ORDER BY b.ts DESC LIMIT 2000"):
        yield {"userId": r["user_id"], "reason": r["reason"], "until": r["until"] or 0,
               "createdAt": r["ts"] or 0, "firstName": r["first_name"], "username": r["username"]}


def _state_rows():
    d = database.get()
    yield {"reduced": bool(d.kv_get("reduced", False)),
           "whitelist": [str(v) for v in (d.kv_get("global_whitelist", []) or [])][:500]}


def _announcement_rows():
    from .admin_bridge import _announcement_public
    for r in database.get().q("SELECT * FROM announcements ORDER BY id DESC LIMIT 200"):
        pub = _announcement_public(r, include_message=True)
        msg = pub["message"]
        bots = pub["bots"]
        groups = pub["selectedGroups"]
        audience = {
            "bots": "all" if "all" in bots else len(bots),
            "groups": "all" if "all" in groups else len(groups),
            "users": len(pub["selectedUsers"]),
            "mention": bool(pub["groupsMode"]),
            "every": pub["mentionEvery"],
        }
        yield {"id": pub["id"], "snippet": (msg.get("text") or "")[:300],
               "hasMedia": bool(msg.get("media")), "hasButtons": bool(msg.get("hasButtons")),
               "audience": audience, "sent": pub["sent"], "failed": pub["failed"],
               "active": pub["active"], "createdAt": pub["createdAt"], "lastAt": pub["lastAt"]}


async def _push(kind: str, rows) -> bool:
    sweep = uuid.uuid4().hex
    batch: list[dict] = []
    for row in rows:
        batch.append(row)
        if len(batch) >= BATCH:
            if await platform_api._post("/telegram/bot/directory/sync", {"kind": kind, "sweep": sweep, "rows": batch}) is None:
                return False
            batch = []
    if batch and await platform_api._post("/telegram/bot/directory/sync", {"kind": kind, "sweep": sweep, "rows": batch}) is None:
        return False
    return await platform_api._post("/telegram/bot/directory/finish", {"kind": kind, "sweep": sweep}) is not None


async def sweep(ctx) -> bool:
    """Push every mirrored kind independently: one bad kind must never starve the rest,
    and each failure is logged on its own so the job log shows which kind is stuck."""
    bots = _bot_rows(ctx)
    ok = True
    for kind, rows in (("bots", bots), ("users", _user_rows(bots)), ("chats", _chat_rows(bots)),
                       ("blocklist", _blocklist_rows()), ("state", _state_rows()),
                       ("announcements", _announcement_rows())):
        try:
            if not await _push(kind, rows):
                log.warning("directory sync: %s push rejected", kind)
                ok = False
        except Exception as e:  # noqa: BLE001 - keep pushing the remaining kinds
            log.warning("directory sync: %s failed: %s", kind, e)
            ok = False
    return ok


def kick(ctx=None) -> None:
    """Announcement (or other mirrored) data just changed: push the announcements kind right
    away and force the next scheduled tick to run a full sweep too."""
    global _last_fingerprint
    _last_fingerprint = None
    app_obj = getattr(ctx, "application", None) if ctx is not None else None
    if app_obj is None or not platform_api.enabled():
        return
    try:
        app_obj.create_task(_push("announcements", _announcement_rows()))
    except Exception as e:  # noqa: BLE001 - the periodic sweep still picks the change up
        log.debug("announcements kick: %s", e)


async def directory_job(ctx) -> None:
    global _last_fingerprint, _last_sweep, _running
    if _running or not platform_api.enabled():
        return
    _running = True
    try:
        fp = _fingerprint()
        if fp == _last_fingerprint and time.time() - _last_sweep < HEARTBEAT_S:
            return
        if await sweep(ctx):
            _last_fingerprint, _last_sweep = fp, time.time()
    except Exception as e:  # noqa: BLE001 - the recurring job must survive network failures
        log.warning("directory sync failed: %s", e)
    finally:
        _running = False
