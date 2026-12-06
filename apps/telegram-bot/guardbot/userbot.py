"""Userbot (MTProto) companion: a regular user account that complements the bot
where the Bot API is hard-limited:

- Full member rosters for Tag Everyone (bots cannot list members)
- Real history wipes, including messages older than ~48h (bots are refused)
- Profile auto-setup (Engganyo Helper name, bio, logo)

Anti-ban posture:
- the account NEVER sends chat messages or DMs on its own - it only reads
  rosters and performs admin actions it was explicitly asked for
- flood_sleep_threshold lets Telethon back off on FloodWait instead of
  hammering; bulk work is chunked and paced
- sessions persist as StringSession in SQLite. The classic "userbot gets
  logged out" bug is a lost .session file on redeploy - storing the session
  string in the database keeps the login alive across restarts. Reusing one
  session also avoids Telegram revoking a flood of fresh logins.

Secrets flow: the admin panel seals api_id/api_hash/phone/code/2FA with
AES-256-GCM (TELEGRAM_BRIDGE_SEAL_KEY shared with the API) before the command
hits the database, so credentials never sit in plaintext in the command log.
"""
from __future__ import annotations

import asyncio
import base64
import hashlib
import json
import logging
import os
import secrets as _secrets
import time

from . import config, database

log = logging.getLogger(__name__)

ASSETS = os.path.join(os.path.dirname(__file__), "assets")
LOGO_PATH = os.path.join(ASSETS, "userbot_logo.png")

DEFAULTS = {
    "name": "Engganyo Helper",
    "about": "🌟 Engganyo.com | Small Taps. Big Crowds. 💎 @{bot}",
    "description": "All-in-one helper for Groups, Channels & Social Media Exchange by Engganyo.com",
    "username": "",          # optional public @username; left empty until the owner picks a free one
    "last_name": "",
}
MAX_ABOUT = 70  # Telegram user bio limit

_clients: dict[int, object] = {}       # account_id -> connected TelegramClient
_pending: dict[str, dict] = {}         # pendingId -> login scratch (in-memory only)


# ------------------------------------------------------------------ schema / helpers
def _table():
    database.get().x(
        """CREATE TABLE IF NOT EXISTS userbot_accounts(
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            label TEXT, phone TEXT, api_id INTEGER, api_hash TEXT, session TEXT,
            user_id INTEGER, username TEXT, first_name TEXT,
            status TEXT DEFAULT 'active',
            created INTEGER, updated INTEGER)""")
    database.get().x(
        """CREATE TABLE IF NOT EXISTS userbot_pending(
            id TEXT PRIMARY KEY, api_id INTEGER, api_hash TEXT, phone TEXT,
            phone_code_hash TEXT, session TEXT, needs_password INTEGER DEFAULT 0, created INTEGER)""")


def defaults() -> dict:
    d = database.get()
    saved = d.kv_get("userbot:defaults", {}) or {}
    return {**DEFAULTS, **saved}


def set_defaults(values: dict) -> dict:
    d = database.get()
    cur = defaults()
    for k in DEFAULTS:
        if k in values and values[k] is not None:
            cur[k] = str(values[k])[:256]
    cur["about"] = cur["about"][:MAX_ABOUT]
    d.kv_set("userbot:defaults", {k: v for k, v in cur.items() if k in DEFAULTS})
    return defaults()


def _public_account(row) -> dict:
    return {
        "accountId": row["id"], "label": row["label"] or "", "phone": row["phone"] or "",
        "userId": row["user_id"], "username": row["username"] or "", "firstName": row["first_name"] or "",
        "status": row["status"], "created": row["created"], "updated": row["updated"],
    }


def _row(account_id: int):
    _table()
    return database.get().one("SELECT * FROM userbot_accounts WHERE id=?", (account_id,))


# ------------------------------------------------------------------ sealed params
def _seal_key() -> bytes | None:
    raw = os.getenv("TELEGRAM_BRIDGE_SEAL_KEY", "").strip() or getattr(config, "BRIDGE_SEAL_KEY", "")
    raw = str(raw).strip()
    return hashlib.sha256(raw.encode()).digest() if raw else None


def unseal(params: dict) -> dict:
    """Merge a sealed param blob back into params (AES-256-GCM, iv|ct+tag, base64)."""
    blob = params.get("_sealed")
    if not blob:
        return params
    key = _seal_key()
    if not key:
        raise ValueError("TELEGRAM_BRIDGE_SEAL_KEY is not configured on the bot")
    try:
        from cryptography.hazmat.primitives.ciphers.aead import AESGCM
        raw = base64.b64decode(blob)
        plain = AESGCM(key).decrypt(raw[:12], raw[12:], None)
        merged = json.loads(plain.decode())
    except Exception as e:
        raise ValueError(f"sealed params could not be opened: {e}")
    out = dict(params)
    out.pop("_sealed", None)
    out.update(merged)
    return out


# ------------------------------------------------------------------ client management
def _new_client(api_id: int, api_hash: str, session: str = ""):
    from telethon import TelegramClient
    from telethon.sessions import StringSession
    return TelegramClient(
        StringSession(session or None), api_id, api_hash,
        flood_sleep_threshold=240,      # auto-sleep through FloodWait up to 4 minutes
        request_retries=3, connection_retries=8, retry_delay=1,
        auto_reconnect=True,
    )


async def _connect(account_id: int):
    """Return a live client for the account (connecting lazily), or None."""
    row = _row(account_id)
    if not row or row["status"] != "active" or not row["session"]:
        return None
    cli = _clients.get(account_id)
    try:
        if cli is not None and cli.is_connected():
            return cli
        if cli is None:
            cli = _new_client(row["api_id"], row["api_hash"], row["session"])
            _clients[account_id] = cli
        await cli.connect()
        if not await cli.is_user_authorized():
            database.get().x("UPDATE userbot_accounts SET status='revoked', updated=? WHERE id=?",
                             (int(time.time()), account_id))
            return None
        return cli
    except Exception as e:  # noqa: BLE001
        log.warning("userbot %s connect failed: %s", account_id, e)
        return None


async def any_client():
    """First connected account client, or None."""
    _table()
    for row in database.get().q("SELECT id FROM userbot_accounts WHERE status='active' ORDER BY id"):
        cli = await _connect(row["id"])
        if cli is not None:
            return cli
    return None


def _resolve_about(text: str) -> str:
    return text.replace("{bot}", config.ENGGANYO_BOT_USERNAME or "EngganyoBot")[:MAX_ABOUT]


async def sync_profile(cli, values: dict | None = None) -> dict:
    """Apply the Engganyo Helper profile (name, bio, logo) to the account."""
    from telethon import functions
    cfg = {**defaults(), **(values or {})}
    applied = {}
    try:
        await cli(functions.account.UpdateProfileRequest(
            first_name=cfg["name"][:64], last_name=cfg.get("last_name") or "",
            about=_resolve_about(cfg["about"])))
        applied["name"] = cfg["name"]
    except Exception as e:  # noqa: BLE001
        applied["profileError"] = str(e)[:200]
    if cfg.get("username"):
        try:
            await cli(functions.account.UpdateUsernameRequest(cfg["username"].lstrip("@")))
            applied["username"] = cfg["username"].lstrip("@")
        except Exception as e:  # noqa: BLE001
            applied["usernameError"] = str(e)[:200]
    if os.path.exists(LOGO_PATH):
        try:
            f = await cli.upload_file(LOGO_PATH)
            await cli(functions.photos.UploadProfilePhotoRequest(file=f))
            applied["photo"] = True
        except Exception as e:  # noqa: BLE001
            applied["photoError"] = str(e)[:200]
    return applied


async def _persist_login(pend: dict, me) -> dict:
    _table()
    d = database.get()
    now_ts = int(time.time())
    existing = d.one("SELECT id FROM userbot_accounts WHERE user_id=?", (me.id,))
    if existing:
        d.x("UPDATE userbot_accounts SET phone=?, api_id=?, api_hash=?, session=?, username=?, "
            "first_name=?, status='active', updated=? WHERE id=?",
            (pend["phone"], pend["api_id"], pend["api_hash"], pend["client"].session.save(),
             me.username or "", me.first_name or "", now_ts, existing["id"]))
        account_id = existing["id"]
    else:
        cur = d.x("INSERT INTO userbot_accounts(phone, api_id, api_hash, session, user_id, username, "
                  "first_name, status, created, updated) VALUES(?,?,?,?,?,?,'active',?,?)",
                  (pend["phone"], pend["api_id"], pend["api_hash"], pend["client"].session.save(),
                   me.id, me.username or "", me.first_name or "", now_ts, now_ts))
        account_id = cur.lastrowid if hasattr(cur, "lastrowid") else d.one(
            "SELECT id FROM userbot_accounts WHERE user_id=?", (me.id,))["id"]
    _clients[account_id] = pend["client"]
    return {"accountId": account_id, "userId": me.id, "username": me.username or "",
            "firstName": me.first_name or ""}


# ------------------------------------------------------------------ bridge commands
async def cmd_list(params: dict) -> dict:
    _table()
    return {"accounts": [_public_account(r) for r in database.get().q(
        "SELECT * FROM userbot_accounts ORDER BY id")], "defaults": _safe_defaults()}


def _safe_defaults() -> dict:
    d = defaults()
    return {"name": d["name"], "about": d["about"], "description": d["description"],
            "username": d["username"], "logoReady": os.path.exists(LOGO_PATH)}


async def cmd_defaults_set(params: dict) -> dict:
    set_defaults(params)
    return {"defaults": _safe_defaults()}


async def cmd_start_login(params: dict) -> dict:
    """Step 1: create the MTProto client and ask Telegram for a login code."""
    api_id = int(params.get("apiId") or 0)
    api_hash = str(params.get("apiHash") or "").strip()
    phone = str(params.get("phone") or "").strip()
    if not api_id or not api_hash or not phone:
        raise ValueError("apiId, apiHash and phone are required")
    cli = _new_client(api_id, api_hash)
    await cli.connect()
    sent = await cli.send_code_request(phone)
    pending_id = _secrets.token_hex(12)
    _pending[pending_id] = {"client": cli, "api_id": api_id, "api_hash": api_hash, "phone": phone,
                            "phone_code_hash": sent.phone_code_hash}
    return {"pendingId": pending_id, "codeSent": True, "codeType": type(sent.type).__name__}


async def cmd_submit_code(params: dict) -> dict:
    """Step 2: hand Telegram the SMS/app code."""
    from telethon.errors import SessionPasswordNeededError
    pend = _pending.get(str(params.get("pendingId") or ""))
    if not pend:
        raise ValueError("login session expired - start again")
    code = str(params.get("code") or "").strip()
    try:
        me = await pend["client"].sign_in(pend["phone"], code, phone_code_hash=pend["phone_code_hash"])
    except SessionPasswordNeededError:
        pend["needs_password"] = True
        return {"needsPassword": True}
    account = await _persist_login(pend, me)
    applied = await sync_profile(pend["client"])
    _pending.pop(str(params.get("pendingId")), None)
    return {"connected": True, "account": account, "profileApplied": applied}


async def cmd_submit_password(params: dict) -> dict:
    """Step 3 (optional): the 2FA password when the account has one."""
    pend = _pending.get(str(params.get("pendingId") or ""))
    if not pend or not pend.get("needs_password"):
        raise ValueError("login session expired - start again")
    me = await pend["client"].sign_in(password=str(params.get("password") or ""))
    account = await _persist_login(pend, me)
    applied = await sync_profile(pend["client"])
    _pending.pop(str(params.get("pendingId")), None)
    return {"connected": True, "account": account, "profileApplied": applied}


async def cmd_remove(params: dict) -> dict:
    account_id = int(params.get("accountId") or 0)
    cli = _clients.pop(account_id, None)
    revoked = False
    if cli is not None:
        try:
            if params.get("logout"):
                await cli.log_out()
                revoked = True
            else:
                await cli.disconnect()
        except Exception:  # noqa: BLE001
            pass
    database.get().x("DELETE FROM userbot_accounts WHERE id=?", (account_id,))
    return {"removed": True, "accountId": account_id, "sessionRevoked": revoked}


async def cmd_sync(params: dict) -> dict:
    account_id = int(params.get("accountId") or 0)
    cli = await _connect(account_id)
    if cli is None:
        raise ValueError("account is not connected")
    overrides = {k: params[k] for k in ("name", "about", "description", "username") if params.get(k)}
    applied = await sync_profile(cli, overrides or None)
    if overrides:
        set_defaults(overrides)
    return {"accountId": account_id, "profileApplied": applied}


# ------------------------------------------------------------------ powers used by bot features
async def _admin_in(cli, entity) -> bool:
    try:
        from telethon.tl import types
        perms = await cli.get_permissions(entity, "me")
        return bool(perms.is_admin or perms.is_creator)
    except Exception:  # noqa: BLE001
        return False


async def wipe_chat(chat_id: int, progress=None) -> dict | None:
    """Delete EVERYTHING a bot can't: full history incl. >48h messages.
    Returns stats when a connected account admin in that chat handled it, else None."""
    for row in database.get().q("SELECT id FROM userbot_accounts WHERE status='active' ORDER BY id"):
        cli = await _connect(row["id"])
        if cli is None:
            continue
        try:
            entity = await cli.get_entity(chat_id)
        except Exception:
            continue  # the account is not in this chat
        if not await _admin_in(cli, entity):
            continue
        from telethon import functions
        from telethon.tl import types
        removed = 0
        # channels/supergroups: one-shot history wipe (admin right required)
        if isinstance(entity, types.Channel):
            try:
                await cli(functions.channels.DeleteHistoryRequest(channel=entity, max_id=0))
                if progress:
                    await progress(-1)
                return {"wiped": True, "accountId": row["id"], "removed": -1}
            except Exception as e:  # noqa: BLE001
                log.info("userbot DeleteHistory failed (%s), falling back to sweep", e)
        # basic groups (or fallback): paced sweep of every message id
        batch = []
        try:
            async for m in cli.iter_messages(entity):
                batch.append(m.id)
                if len(batch) >= 100:
                    await cli.delete_messages(entity, batch, revoke=True)
                    removed += len(batch)
                    batch = []
                    if progress:
                        await progress(removed)
                    await asyncio.sleep(1.2)
            if batch:
                await cli.delete_messages(entity, batch, revoke=True)
                removed += len(batch)
                if progress:
                    await progress(removed)
            return {"wiped": True, "accountId": row["id"], "removed": removed}
        except Exception as e:  # noqa: BLE001
            log.warning("userbot sweep failed: %s", e)
            continue
    return None


async def member_roster(chat_id: int, limit: int = 1000) -> list[dict] | None:
    """The real member list a bot can never get: id/name/username per member."""
    for row in database.get().q("SELECT id FROM userbot_accounts WHERE status='active' ORDER BY id"):
        cli = await _connect(row["id"])
        if cli is None:
            continue
        try:
            entity = await cli.get_entity(chat_id)
            out = []
            async for u in cli.iter_participants(entity, limit=limit):
                if getattr(u, "bot", False):
                    continue
                out.append({"id": u.id, "name": (u.first_name or "") or "member",
                            "username": u.username or None})
            return out
        except Exception:  # noqa: BLE001
            continue
    return None


def register(app):
    """Optional: disconnect cleanly when the bot stops."""
    # clients connect lazily; nothing needed at boot
    return None
