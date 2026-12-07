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
import re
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
_account_locks: dict[int, asyncio.Lock] = {}   # one op per account at a time
_connect_last: dict[int, float] = {}   # account_id -> last connect attempt (cooldown)
CONNECT_COOLDOWN = 15.0                # min seconds between reconnects of one session
_pending: dict[str, dict] = {}         # pendingId -> login scratch (in-memory only)
_ops = asyncio.Semaphore(2)            # max concurrent heavy ops so the bot never stalls
_wipe_locks: dict[int, asyncio.Lock] = {}
CONNECT_TIMEOUT = 12                   # seconds: never let a dead DC stall a command
MAX_ROSTER = 2000                      # cap per fetch: huge chats still stay fast


# ------------------------------------------------------------------ schema / helpers
def _table():
    database.get().x(
        """CREATE TABLE IF NOT EXISTS userbot_accounts(
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            label TEXT, phone TEXT, api_id INTEGER, api_hash TEXT, session TEXT,
            user_id INTEGER, username TEXT, first_name TEXT,
            status TEXT DEFAULT 'active',
            created INTEGER, updated INTEGER, proxy TEXT)""")
    database.get().x(
        """CREATE TABLE IF NOT EXISTS userbot_pending(
            id TEXT PRIMARY KEY, api_id INTEGER, api_hash TEXT, phone TEXT,
            phone_code_hash TEXT, session TEXT, needs_password INTEGER DEFAULT 0,
            created INTEGER, proxy TEXT)""")
    for tbl in ("userbot_accounts", "userbot_pending"):
        try:
            database.get().x(f"ALTER TABLE {tbl} ADD COLUMN proxy TEXT")
        except Exception:
            pass  # column already exists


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
    proxy = row["proxy"] if "proxy" in row.keys() else None
    proxy_label = ""
    if proxy:
        try:
            p = json.loads(proxy)
            proxy_label = f"{p.get('type', 'socks5')}://{p.get('host')}:{p.get('port')}"
        except Exception:  # noqa: BLE001
            pass
    return {
        "accountId": row["id"], "label": row["label"] or "", "phone": row["phone"] or "",
        "userId": row["user_id"], "username": row["username"] or "", "firstName": row["first_name"] or "",
        "status": row["status"], "created": row["created"], "updated": row["updated"],
        "proxy": proxy_label,
    }


def _row(account_id: int):
    _table()
    return database.get().one("SELECT * FROM userbot_accounts WHERE id=?", (account_id,))


# ------------------------------------------------------------------ sealed params
def _seal_key() -> bytes | None:
    # dedicated key first; otherwise derive from the service key both sides already share
    raw = str(os.getenv("TELEGRAM_BRIDGE_SEAL_KEY", "") or getattr(config, "BRIDGE_SEAL_KEY", "")
              or getattr(config, "ENGGANYO_BOT_SERVICE_KEY", "")).strip()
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


# ------------------------------------------------------------------ proxy
def _proxy_from_params(params: dict) -> dict | None:
    """Optional proxy the login session should ride through. Routing the
    session through an IP in the account's own country keeps the login from
    looking like a foreign datacenter session - the single biggest trigger
    for Telegram revoking a fresh userbot session."""
    host = str(params.get("proxyHost") or "").strip()
    try:
        port = int(params.get("proxyPort") or 0)
    except (TypeError, ValueError):
        port = 0
    if not host or not (0 < port < 65536):
        return None
    ptype = str(params.get("proxyType") or "socks5").strip().lower()
    if ptype not in ("socks5", "socks4", "http"):
        ptype = "socks5"
    user = str(params.get("proxyUser") or "").strip() or None
    pw = str(params.get("proxyPass") or "") or None
    return {"type": ptype, "host": host, "port": port, "user": user, "pass": pw}


def _proxy_tuple(proxy) -> tuple | None:
    """Telethon python-socks tuple: (type, host, port, rdns, user, pass)."""
    if not proxy:
        return None
    if isinstance(proxy, str):
        try:
            proxy = json.loads(proxy)
        except Exception:  # noqa: BLE001
            return None
    if not proxy.get("host") or not proxy.get("port"):
        return None
    return (proxy.get("type") or "socks5", proxy["host"], int(proxy["port"]),
            True, proxy.get("user") or None, proxy.get("pass") or None)


def _proxy_json(proxy) -> str | None:
    return json.dumps(proxy) if proxy else None


# ------------------------------------------------------------------ client management
def _new_client(api_id: int, api_hash: str, session: str = "", proxy=None):
    from telethon import TelegramClient
    from telethon.sessions import StringSession
    return TelegramClient(
        StringSession(session or None), api_id, api_hash,
        proxy=_proxy_tuple(proxy),
        flood_sleep_threshold=240,      # auto-sleep through FloodWait up to 4 minutes
        request_retries=3, connection_retries=8, retry_delay=1,
        auto_reconnect=True,
    )


def _save_session(cli, account_id: int) -> None:
    """Persist the (possibly rotated/migrated) auth key so reconnects never
    fail on a stale session - a stale session is the classic reason a helper
    account appears 'logged out' after a deploy or DC migration."""
    try:
        database.get().x("UPDATE userbot_accounts SET session=?, updated=? WHERE id=?",
                         (cli.session.save(), int(time.time()), account_id))
    except Exception as e:  # noqa: BLE001
        log.warning("userbot %s session save failed: %s", account_id, e)


def _account_lock(account_id: int) -> asyncio.Lock:
    return _account_locks.setdefault(account_id, asyncio.Lock())


async def _connect(account_id: int):
    """Return a live client for the account (connecting lazily), or None."""
    row = _row(account_id)
    if not row or row["status"] != "active" or not row["session"]:
        return None
    cli = _clients.get(account_id)
    try:
        if cli is not None and cli.is_connected():
            return cli
        # cooldown: rapid reconnect storms of one session look like key
        # duplication to Telegram and can get the session revoked
        last = _connect_last.get(account_id, 0.0)
        if time.time() - last < CONNECT_COOLDOWN:
            return None
        _connect_last[account_id] = time.time()
        if cli is None:
            cli = _new_client(row["api_id"], row["api_hash"], row["session"], row["proxy"])
            _clients[account_id] = cli
        await asyncio.wait_for(cli.connect(), CONNECT_TIMEOUT)
        if not await asyncio.wait_for(cli.is_user_authorized(), CONNECT_TIMEOUT):
            database.get().x("UPDATE userbot_accounts SET status='revoked', updated=? WHERE id=?",
                             (int(time.time()), account_id))
            return None
        _save_session(cli, account_id)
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
    proxy_json = _proxy_json(pend.get("proxy"))
    existing = d.one("SELECT id FROM userbot_accounts WHERE user_id=?", (me.id,))
    if existing:
        d.x("UPDATE userbot_accounts SET phone=?, api_id=?, api_hash=?, session=?, proxy=?, "
            "username=?, first_name=?, status='active', updated=? WHERE id=?",
            (pend["phone"], pend["api_id"], pend["api_hash"], pend["client"].session.save(),
             proxy_json, me.username or "", me.first_name or "", now_ts, existing["id"]))
        account_id = existing["id"]
    else:
        cur = d.x("INSERT INTO userbot_accounts(phone, api_id, api_hash, session, proxy, "
                  "user_id, username, first_name, status, created, updated) "
                  "VALUES(?,?,?,?,?,?,?,?,?,'active',?,?)",
                  (pend["phone"], pend["api_id"], pend["api_hash"], pend["client"].session.save(),
                   proxy_json, me.id, me.username or "", me.first_name or "", now_ts, now_ts))
        account_id = cur.lastrowid if hasattr(cur, "lastrowid") else d.one(
            "SELECT id FROM userbot_accounts WHERE user_id=?", (me.id,))["id"]
    old = _clients.get(account_id)
    if old is not None and old is not pend["client"]:
        try:
            await old.disconnect()  # never two live connections on one account
        except Exception:
            pass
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


def _friendly_login_error(e: Exception) -> str:
    name = type(e).__name__
    msg = {
        "PhoneNumberInvalidError": "That phone number is not a valid Telegram number. "
                                   "Use full international format, e.g. +15551234567.",
        "PhoneNumberBannedError": "Telegram has banned this phone number - it cannot be used.",
        "PhoneNumberAppSignupForbiddenError": "Telegram refuses new sign-ins on this number.",
        "PhoneNumberFloodError": "Too many login attempts on this number - wait a few hours and retry.",
        "ApiIdInvalidError": "Telegram rejected the API ID/hash - recreate them at my.telegram.org "
                             "(Apps section) and paste them exactly.",
        "ApiIdPublishedFloodError": "This API ID is rate-limited right now - try again later.",
        "FloodWaitError": "Telegram rate-limited the request - try again in a few minutes.",
        "AuthKeyError": "Telegram rejected the API credentials - check the API ID/hash.",
    }.get(name)
    if msg:
        return msg
    if name.startswith("FloodWait") or "FLOOD_WAIT" in str(e):
        return f"Telegram rate-limited the request - wait and retry ({e})."
    return f"{name}: {e}"


PENDING_TTL = 15 * 60  # abandon a half-finished login after 15 minutes


def _pending_save(pending_id: str, pend: dict) -> None:
    """Persist the pending login (incl. the half-built session) so a bot
    restart does not kill a login that is waiting on a code or password."""
    _table()
    database.get().x(
        "INSERT OR REPLACE INTO userbot_pending(id, api_id, api_hash, phone, phone_code_hash, "
        "session, needs_password, created, proxy) VALUES(?,?,?,?,?,?,?,?,?)",
        (pending_id, pend["api_id"], pend["api_hash"], pend["phone"], pend["phone_code_hash"],
         pend["client"].session.save(), int(bool(pend.get("needs_password"))),
         int(pend.get("created") or time.time()), _proxy_json(pend.get("proxy"))))


def _pending_drop(pending_id: str) -> None:
    _pending.pop(pending_id, None)
    database.get().x("DELETE FROM userbot_pending WHERE id=?", (pending_id,))


async def _pending_get(pending_id: str):
    """In-memory pending login, or rebuilt from the DB row after a restart.
    The saved StringSession keeps the DC the code was sent on, so sign_in
    still completes against the same flow."""
    pend = _pending.get(pending_id)
    if pend is not None:
        return pend
    _table()
    row = database.get().one(
        "SELECT * FROM userbot_pending WHERE id=?", (pending_id,))
    if not row or time.time() - (row["created"] or 0) > PENDING_TTL:
        if row:
            database.get().x("DELETE FROM userbot_pending WHERE id=?", (pending_id,))
        return None
    cli = _new_client(row["api_id"], row["api_hash"], row["session"] or "", row["proxy"])
    try:
        await asyncio.wait_for(cli.connect(), CONNECT_TIMEOUT)
    except Exception:
        return None
    pend = {"client": cli, "api_id": row["api_id"], "api_hash": row["api_hash"],
            "phone": row["phone"], "phone_code_hash": row["phone_code_hash"],
            "created": row["created"], "needs_password": bool(row["needs_password"]),
            "proxy": row["proxy"]}
    _pending[pending_id] = pend
    return pend


async def _prune_pending() -> None:
    """Disconnect stale pending-login clients so a retried flow never leaves
    a stray connection alive on the same login."""
    now = time.time()
    for pid, pend in list(_pending.items()):
        if now - pend.get("created", now) < PENDING_TTL:
            continue
        _pending.pop(pid, None)
        try:
            await pend["client"].disconnect()
        except Exception:
            pass
    _table()
    database.get().x("DELETE FROM userbot_pending WHERE created < ?",
                     (int(now - PENDING_TTL),))


# ------------------------------------------------------------------ proxy pool
# Built-in, owner-editable pool of Philippines proxies. The login auto-rotates
# through these so the helper session always presents a PH IP. Free entries
# churn, so the pool is probed live before each login and kept in kv where the
# admin panel can add/remove entries any time.
PROXY_PRESETS = [
    {"type": "http", "host": "180.191.16.9", "port": 8085},
    {"type": "http", "host": "119.93.120.93", "port": 8081},
    {"type": "http", "host": "122.52.107.138", "port": 8082},
    {"type": "http", "host": "124.217.33.148", "port": 8082},
    {"type": "http", "host": "112.205.51.224", "port": 3128},
    {"type": "http", "host": "222.127.76.123", "port": 8082},
    {"type": "http", "host": "222.127.54.16", "port": 8080},
    {"type": "http", "host": "126.209.53.149", "port": 8181},
    {"type": "http", "host": "180.191.136.92", "port": 8082},
    {"type": "http", "host": "124.105.20.100", "port": 8082},
    {"type": "http", "host": "122.52.110.142", "port": 5050},
    {"type": "http", "host": "210.213.119.28", "port": 3128},
    {"type": "http", "host": "120.28.117.92", "port": 8081},
    {"type": "http", "host": "124.105.110.243", "port": 8181},
    {"type": "http", "host": "180.195.99.168", "port": 8081},
    {"type": "http", "host": "161.49.229.3", "port": 3128},
]
PROXY_POOL_MAX_TRY = 12   # how many pool entries a single login may probe


def proxy_pool() -> list:
    saved = database.get().kv_get("userbot:proxies", None)
    if isinstance(saved, list) and saved:
        return saved
    return list(PROXY_PRESETS)


def set_proxy_pool(entries: list) -> list:
    clean = []
    for e in entries[:200]:
        if not isinstance(e, dict) or not e.get("host") or not e.get("port"):
            continue
        t = str(e.get("type") or "http").lower()
        if t not in ("socks5", "socks4", "http"):
            t = "http"
        clean.append({"type": t, "host": str(e["host"])[:255], "port": int(e["port"]),
                      "user": e.get("user") or None, "pass": e.get("pass") or None})
    database.get().kv_set("userbot:proxies", clean)
    return clean


async def _probe_proxy(proxy: dict, timeout: float = CONNECT_TIMEOUT) -> dict:
    """Open one socket through the proxy to a Telegram DC; report ok+latency."""
    from python_socks.async_.asyncio import Proxy
    from python_socks import ProxyType
    ptype = {"socks5": ProxyType.SOCKS5, "socks4": ProxyType.SOCKS4,
             "http": ProxyType.HTTP}[proxy["type"]]
    label = f"{proxy['type']}://{proxy['host']}:{proxy['port']}"
    t0 = time.time()
    try:
        p = Proxy.create(ptype, proxy["host"], proxy["port"],
                         username=proxy.get("user"), password=proxy.get("pass"))
        sock = await asyncio.wait_for(
            p.connect(dest_host="149.154.167.51", dest_port=443), timeout)
        sock.close()
        return {"ok": True, "latencyMs": int((time.time() - t0) * 1000), "proxy": label}
    except Exception as e:  # noqa: BLE001
        return {"ok": False, "latencyMs": int((time.time() - t0) * 1000),
                "proxy": label, "error": f"{type(e).__name__}: {e}"}


async def _pick_proxy() -> dict | None:
    """Rotate through the pool and return the fastest reachable entry, or None
    when the whole pool is dead (login then runs direct)."""
    pool = proxy_pool()
    if not pool:
        return None
    cur = database.get().kv_get("userbot:proxy_cursor", 0) or 0
    order = [pool[(cur + i) % len(pool)] for i in range(min(len(pool), PROXY_POOL_MAX_TRY))]
    results = await asyncio.gather(*[_probe_proxy(p, timeout=6) for p in order],
                                   return_exceptions=True)
    best = None
    for p, r in zip(order, results):
        if isinstance(r, dict) and r.get("ok") and (best is None or r["latencyMs"] < best[1]):
            best = (p, r["latencyMs"])
    database.get().kv_set("userbot:proxy_cursor", (cur + 1) % max(len(pool), 1))
    return best[0] if best else None


async def cmd_proxy_test(params: dict) -> dict:
    """Probe proxies without burning a login attempt. With all=true every pool
    entry is probed concurrently and results come back sorted by latency."""
    if params.get("all"):
        pool = proxy_pool()
        results = await asyncio.gather(*[_probe_proxy(p, timeout=8) for p in pool],
                                       return_exceptions=True)
        out = [r if isinstance(r, dict) else {"ok": False, "error": str(r)}
               for r in results]
        out.sort(key=lambda r: (not r.get("ok"), r.get("latencyMs") or 0))
        return {"results": out}
    proxy = _proxy_from_params(params)
    if not proxy:
        raise ValueError("proxyHost and proxyPort are required")
    try:
        import python_socks  # noqa: F401
    except Exception:  # noqa: BLE001
        raise ValueError("python-socks is not installed on the bot")
    return await _probe_proxy(proxy)


async def cmd_proxies_get(params: dict) -> dict:
    return {"proxies": [
        {k: v for k, v in p.items() if k != "pass"} for p in proxy_pool()]}


async def cmd_proxies_set(params: dict) -> dict:
    entries = params.get("proxies")
    if not isinstance(entries, list):
        raise ValueError("proxies must be a list of {type, host, port, user?, pass?}")
    return {"proxies": [
        {k: v for k, v in p.items() if k != "pass"} for p in set_proxy_pool(entries)]}


async def cmd_start_login(params: dict) -> dict:
    """Step 1: create the MTProto client and ask Telegram for a login code."""
    await _prune_pending()
    api_id = int(params.get("apiId") or 0)
    api_hash = str(params.get("apiHash") or "").strip()
    phone = re.sub(r"[^\d+]", "", str(params.get("phone") or ""))
    if phone and not phone.startswith("+"):
        phone = "+" + phone
    if not api_id or not api_hash or not phone:
        raise ValueError("apiId, apiHash and phone are required")
    # a repeated login on a phone already linked: REUSE the still-valid pending
    # flow instead of burning another send_code_request - repeated code
    # requests on one number get the fresh session flagged and logged out.
    # Only a stale/mismatched pending is dropped. force=true drops any pending
    # for the phone and sends a fresh code (escape hatch for a stuck flow).
    force = bool(params.get("force"))
    _table()
    for prow in database.get().q("SELECT * FROM userbot_pending WHERE phone=?", (phone,)):
        if (not force and prow["api_id"] == api_id and prow["api_hash"] == api_hash
                and time.time() - (prow["created"] or 0) < PENDING_TTL
                and not prow["needs_password"]):
            return {"pendingId": prow["id"], "codeSent": True, "reused": True}
        pend = _pending.pop(prow["id"], None)
        database.get().x("DELETE FROM userbot_pending WHERE id=?", (prow["id"],))
        if pend is not None:
            try:
                await pend["client"].disconnect()
            except Exception:
                pass
    for pid, pend in list(_pending.items()):
        if pend.get("phone") == phone:
            _pending.pop(pid, None)
            try:
                await pend["client"].disconnect()
            except Exception:
                pass
    proxy = _proxy_from_params(params)
    auto = proxy is None and params.get("autoProxy", True)
    if auto:
        proxy = await _pick_proxy()
    cli = _new_client(api_id, api_hash, proxy=proxy)
    try:
        await asyncio.wait_for(cli.connect(), CONNECT_TIMEOUT)
        sent = await asyncio.wait_for(cli.send_code_request(phone), CONNECT_TIMEOUT)
    except Exception as e:  # noqa: BLE001
        try:
            await cli.disconnect()
        except Exception:
            pass
        nice = _friendly_login_error(e)
        if proxy and ("proxy" in nice.lower() or "timed out" in nice.lower()
                      or "connect" in nice.lower() or "refused" in nice.lower()):
            tag = "auto-picked " if auto else ""
            nice = (f"The {tag}proxy {proxy['host']}:{proxy['port']} could not connect ({nice}). "
                    "Check the proxy or leave the proxy fields empty.")
        raise ValueError(nice)
    pending_id = _secrets.token_hex(12)
    pend = {"client": cli, "api_id": api_id, "api_hash": api_hash, "phone": phone,
            "created": time.time(), "phone_code_hash": sent.phone_code_hash, "proxy": proxy}
    _pending[pending_id] = pend
    _pending_save(pending_id, pend)
    return {"pendingId": pending_id, "codeSent": True, "codeType": type(sent.type).__name__,
            "proxy": f"{proxy['type']}://{proxy['host']}:{proxy['port']}" if proxy else ""}


async def cmd_submit_code(params: dict) -> dict:
    """Step 2: hand Telegram the SMS/app code."""
    from telethon.errors import SessionPasswordNeededError
    pending_id = str(params.get("pendingId") or "")
    pend = await _pending_get(pending_id)
    if not pend:
        raise ValueError("login session expired - start again")
    code = str(params.get("code") or "").strip()
    cli = pend["client"]
    try:
        if await cli.is_user_authorized():
            # sign_in already succeeded on this client (e.g. a later step failed)
            me = await cli.get_me()
        else:
            me = await cli.sign_in(pend["phone"], code, phone_code_hash=pend["phone_code_hash"])
    except SessionPasswordNeededError:
        pend["needs_password"] = True
        _pending_save(pending_id, pend)
        return {"needsPassword": True}
    except Exception as e:  # noqa: BLE001
        nice = _friendly_login_error(e)
        if type(e).__name__ in ("PhoneCodeInvalidError",):
            nice = "That login code is wrong - check the message from Telegram and try again."
        elif type(e).__name__ == "PhoneCodeExpiredError":
            _pending_drop(pending_id)
            nice = "That login code expired - send a fresh code and try again."
        raise ValueError(nice)
    _pending_save(pending_id, pend)  # keep the authorized session durable before persisting
    account = await _persist_login(pend, me)
    applied = await sync_profile(pend["client"])
    _pending_drop(pending_id)
    return {"connected": True, "account": account, "profileApplied": applied}


async def cmd_submit_password(params: dict) -> dict:
    """Step 3 (optional): the 2FA password when the account has one."""
    pending_id = str(params.get("pendingId") or "")
    pend = await _pending_get(pending_id)
    if not pend or not pend.get("needs_password"):
        raise ValueError("login session expired - start again")
    cli = pend["client"]
    try:
        if await cli.is_user_authorized():
            me = await cli.get_me()
        else:
            me = await cli.sign_in(password=str(params.get("password") or ""))
    except Exception as e:  # noqa: BLE001
        nice = "Wrong two-step verification password." if type(e).__name__ == "PasswordHashInvalidError" \
            else _friendly_login_error(e)
        raise ValueError(nice)
    _pending_save(pending_id, pend)
    account = await _persist_login(pend, me)
    applied = await sync_profile(pend["client"])
    _pending_drop(pending_id)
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
    async with _account_lock(account_id):
        cli = await _connect(account_id)
        if cli is None:
            raise ValueError("account is not connected")
        overrides = {k: params[k] for k in ("name", "about", "description", "username") if params.get(k)}
        applied = await sync_profile(cli, overrides or None)
        if overrides:
            set_defaults(overrides)
        _save_session(cli, account_id)
    return {"accountId": account_id, "profileApplied": applied}


async def _health_one(row) -> dict:
    """Probe an account: can it connect, is it authorized, banned, restricted?"""
    account_id = row["id"]
    res = {"accountId": account_id, "alive": False, "status": "offline",
           "restricted": False, "deleted": False}
    async with _account_lock(account_id):
        cli = await _connect(account_id)
        if cli is None:
            res["status"] = "revoked" if _row(account_id)["status"] == "revoked" else "offline"
            return res
        try:
            from telethon import functions
            from telethon.errors import (AuthKeyUnregisteredError, UserDeactivatedBanError,
                                         UserDeactivatedError)
            me = await asyncio.wait_for(cli.get_me(), CONNECT_TIMEOUT)
            await asyncio.wait_for(cli(functions.help.GetConfigRequest()), CONNECT_TIMEOUT)
            if me is None:
                res["status"] = "dead"
                return res
            restricted = bool(getattr(me, "restricted", False))
            reasons = [{"reason": r.reason, "text": r.text}
                       for r in (getattr(me, "restriction_reason", None) or [])]
            status = "restricted" if restricted else ("deleted" if getattr(me, "deleted", False) else "ok")
            res.update(alive=True, status=status, restricted=restricted,
                       deleted=bool(getattr(me, "deleted", False)),
                       userId=me.id, username=me.username or "", firstName=me.first_name or "",
                       restrictionReasons=reasons)
            database.get().x("UPDATE userbot_accounts SET status=?, username=?, first_name=?, updated=? WHERE id=?",
                             ("restricted" if restricted else "active", me.username or "",
                              me.first_name or "", int(time.time()), account_id))
            _save_session(cli, account_id)
        except (AuthKeyUnregisteredError, UserDeactivatedBanError, UserDeactivatedError) as e:
            res.update(status="banned", detail=str(e)[:150])
            database.get().x("UPDATE userbot_accounts SET status='banned', updated=? WHERE id=?",
                             (int(time.time()), account_id))
        except Exception as e:  # noqa: BLE001
            res.update(status="error", detail=str(e)[:150])
    return res


async def cmd_health(params: dict) -> dict:
    """Ban / restriction / liveness probe for one or all linked accounts."""
    _table()
    if params.get("accountId"):
        rows = [r for r in [_row(int(params["accountId"]))] if r]
    else:
        rows = database.get().q("SELECT * FROM userbot_accounts ORDER BY id")
    checks = []
    for row in rows:  # sequential on purpose: probes are I/O, no need to burst the DC
        checks.append(await _health_one(row))
    return {"checks": checks}


# ------------------------------------------------------------------ powers used by bot features
async def _admin_in(cli, entity) -> bool:
    try:
        from telethon.tl import types
        perms = await cli.get_permissions(entity, "me")
        return bool(perms.is_admin or perms.is_creator)
    except Exception:  # noqa: BLE001
        return False


def _auth_dead(e: Exception) -> bool:
    """True when Telegram killed the session/account itself (not a retryable error)."""
    name = type(e).__name__
    return name in ("AuthKeyUnregisteredError", "AuthKeyDuplicatedError",
                    "SessionRevokedError", "UnauthorizedError", "UserDeactivatedError",
                    "UserDeactivatedBanError")


def _mark_revoked(account_id: int) -> None:
    database.get().x("UPDATE userbot_accounts SET status='revoked', updated=? WHERE id=?",
                     (int(time.time()), account_id))


async def wipe_chat(chat_id: int, progress=None) -> dict | None:
    """Delete EVERYTHING a bot can't: full history incl. >48h messages.
    Returns stats when a connected account admin in that chat handled it, else None.
    Runs under a global semaphore and a per-chat lock so a huge history can never
    stall the bot or double-run."""
    lock = _wipe_locks.setdefault(chat_id, asyncio.Lock())
    if lock.locked():
        return None
    async with lock, _ops:
        return await _wipe_chat_now(chat_id, progress)


async def _wipe_chat_now(chat_id: int, progress=None) -> dict | None:
    _table()
    for row in database.get().q("SELECT id FROM userbot_accounts WHERE status='active' ORDER BY id"):
        async with _account_lock(row["id"]):
            cli = await _connect(row["id"])
            if cli is None:
                continue
            try:
                entity = await asyncio.wait_for(cli.get_entity(chat_id), CONNECT_TIMEOUT)
            except Exception:
                continue  # the account is not in this chat (or the DC is unreachable)
            if not await _admin_in(cli, entity):
                continue
            from telethon import functions
            from telethon.tl import types
            removed = 0
            try:
                # channels/supergroups: one-shot history wipe (admin right required)
                if isinstance(entity, types.Channel):
                    try:
                        await asyncio.wait_for(
                            cli(functions.channels.DeleteHistoryRequest(channel=entity, max_id=0)), 60)
                        _save_session(cli, row["id"])
                        if progress:
                            await progress(-1)
                        return {"wiped": True, "accountId": row["id"], "removed": -1}
                    except Exception as e:  # noqa: BLE001
                        if _auth_dead(e):
                            _mark_revoked(row["id"])
                            return None
                        log.info("userbot DeleteHistory failed (%s), falling back to sweep", e)
                # basic groups (or fallback): paced sweep of every message id.
                # pacing is deliberately gentle + jittered - a fresh account bulk-deleting
                # fast is exactly what Telegram anti-abuse flags and logs out.
                batch = []
                async for m in cli.iter_messages(entity):
                    batch.append(m.id)
                    if len(batch) >= 100:
                        await cli.delete_messages(entity, batch, revoke=True)
                        removed += len(batch)
                        batch = []
                        if progress:
                            await progress(removed)
                        await asyncio.sleep(2.0 + _secrets.randbelow(20) / 10.0)  # 2.0-3.9s
                if batch:
                    await cli.delete_messages(entity, batch, revoke=True)
                    removed += len(batch)
                    if progress:
                        await progress(removed)
                _save_session(cli, row["id"])
                return {"wiped": True, "accountId": row["id"], "removed": removed}
            except Exception as e:  # noqa: BLE001
                if _auth_dead(e):
                    _mark_revoked(row["id"])
                    return None
                log.warning("userbot sweep failed: %s", e)
                continue
    return None


async def member_roster(chat_id: int, limit: int = MAX_ROSTER) -> list[dict] | None:
    """The real member list a bot can never get: id/name/username per member.
    Capped and time-boxed so tag-all never stalls the bot on huge chats."""
    _table()
    limit = min(int(limit or MAX_ROSTER), MAX_ROSTER)
    for row in database.get().q("SELECT id FROM userbot_accounts WHERE status='active' ORDER BY id"):
        try:
            async with _account_lock(row["id"]), _ops:
                cli = await _connect(row["id"])
                if cli is None:
                    continue
                entity = await asyncio.wait_for(cli.get_entity(chat_id), CONNECT_TIMEOUT)
                out = []
                async for u in cli.iter_participants(entity, limit=limit):
                    if getattr(u, "bot", False):
                        continue
                    out.append({"id": u.id, "name": (u.first_name or "") or "member",
                                "username": u.username or None})
                _save_session(cli, row["id"])
            return out
        except Exception as e:  # noqa: BLE001
            if _auth_dead(e):
                _mark_revoked(row["id"])
                return None
            continue
    return None


async def shutdown() -> None:
    """Disconnect every helper session cleanly so a container restart never
    leaves a zombie connection Telegram could flag as key duplication."""
    for account_id, cli in list(_clients.items()):
        try:
            if cli.is_connected():
                _save_session(cli, account_id)
                await cli.disconnect()
        except Exception:  # noqa: BLE001
            pass
    _clients.clear()


def register(app):
    """Nothing needed at boot - clients connect lazily and app.run() calls
    shutdown() on stop."""
    return None
