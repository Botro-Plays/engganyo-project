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
from contextlib import asynccontextmanager
import hashlib
import ipaddress
import json
import logging
import os
import re
import secrets as _secrets
import struct
import time
from functools import wraps

from . import config, database

log = logging.getLogger(__name__)

ASSETS = os.path.join(os.path.dirname(__file__), "assets")
LOGO_PATH = os.path.join(ASSETS, "userbot_logo.png")

DEFAULTS = {
    "name": "Engganyo Helper",
    "about": "🌟 Engganyo.com | @Engganyo | Small Taps Big Crowds. 💎 @{bot}",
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
_login_lock = asyncio.Lock()          # serialize login/re-login and code submissions
_probe_slots = asyncio.Semaphore(8)
_discover_slots = asyncio.Semaphore(64)

# Dial code to ISO country, longest-prefix match. Used to prefer a proxy that
# exits in the same country as the phone being logged in.
DIAL_CODES = {
    "1": "US", "7": "RU", "20": "EG", "27": "ZA", "30": "GR", "31": "NL",
    "32": "BE", "33": "FR", "34": "ES", "36": "HU", "39": "IT", "40": "RO",
    "41": "CH", "43": "AT", "44": "GB", "45": "DK", "46": "SE", "47": "NO",
    "48": "PL", "49": "DE", "51": "PE", "52": "MX", "54": "AR", "55": "BR",
    "56": "CL", "57": "CO", "58": "VE", "60": "MY", "61": "AU", "62": "ID",
    "63": "PH", "64": "NZ", "65": "SG", "66": "TH", "81": "JP", "82": "KR",
    "84": "VN", "86": "CN", "90": "TR", "91": "IN", "92": "PK", "93": "AF",
    "94": "LK", "95": "MM", "98": "IR", "212": "MA", "213": "DZ", "216": "TN",
    "233": "GH", "234": "NG", "251": "ET", "254": "KE", "255": "TZ", "256": "UG",
    "351": "PT", "353": "IE", "358": "FI", "359": "BG", "370": "LT", "371": "LV",
    "372": "EE", "374": "AM", "375": "BY", "380": "UA", "381": "RS", "385": "HR",
    "420": "CZ", "502": "GT", "503": "SV", "504": "HN", "505": "NI", "506": "CR",
    "507": "PA", "509": "HT", "591": "BO", "593": "EC", "595": "PY", "598": "UY",
    "852": "HK", "853": "MO", "855": "KH", "856": "LA", "880": "BD", "886": "TW",
    "962": "JO", "964": "IQ", "965": "KW", "968": "OM", "971": "AE", "972": "IL",
    "973": "BH", "974": "QA", "966": "SA", "992": "TJ", "994": "AZ", "995": "GE",
    "996": "KG", "998": "UZ",
}


def _phone_country(phone: str) -> str | None:
    digits = re.sub(r"\D", "", phone or "")
    for size in (4, 3, 2, 1):
        if len(digits) > size and digits[:size] in DIAL_CODES:
            return DIAL_CODES[digits[:size]]
    return None
_ops = asyncio.Semaphore(2)            # max concurrent heavy ops so the bot never stalls
_wipe_locks: dict[int, asyncio.Lock] = {}
CONNECT_TIMEOUT = 12                   # seconds: never let a dead DC stall a command
MAX_ROSTER = 10000                     # cap per fetch: huge chats still stay fast
OPERABLE_STATUSES = ("active", "offline", "restricted", "proxy_required")


# ------------------------------------------------------------------ schema / helpers
def _table():
    d = database.get()
    d.x(
        """CREATE TABLE IF NOT EXISTS userbot_accounts(
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            label TEXT, phone TEXT, api_id INTEGER, api_hash TEXT, session TEXT,
            user_id INTEGER, username TEXT, first_name TEXT,
            status TEXT DEFAULT 'active',
            created INTEGER, updated INTEGER, proxy TEXT)""")
    d.x(
        """CREATE TABLE IF NOT EXISTS userbot_pending(
            id TEXT PRIMARY KEY, api_id INTEGER, api_hash TEXT, phone TEXT,
            phone_code_hash TEXT, session TEXT, needs_password INTEGER DEFAULT 0,
            created INTEGER, proxy TEXT)""")
    for tbl in ("userbot_accounts", "userbot_pending"):
        if "proxy" not in {r["name"] for r in d.q(f"PRAGMA table_info({tbl})")}:
            d.x(f"ALTER TABLE {tbl} ADD COLUMN proxy TEXT")
    if "account_id" not in {r["name"] for r in d.q("PRAGMA table_info(userbot_pending)")}:
        d.x("ALTER TABLE userbot_pending ADD COLUMN account_id INTEGER")
    acct_cols = {r["name"] for r in d.q("PRAGMA table_info(userbot_accounts)")}
    if "slot" not in acct_cols:
        d.x("ALTER TABLE userbot_accounts ADD COLUMN slot INTEGER")
        # Existing rows keep their order: oldest is Helper 1.
        d.x("UPDATE userbot_accounts SET slot=("
            "SELECT COUNT(*) FROM userbot_accounts older WHERE older.id<userbot_accounts.id"
            ")+1 WHERE slot IS NULL")
        d.x("UPDATE userbot_accounts SET label=?||' '||slot WHERE label IS NULL OR label=''",
            (DEFAULTS["name"],))
    if "profile_pending" not in acct_cols:
        d.x("ALTER TABLE userbot_accounts ADD COLUMN profile_pending INTEGER DEFAULT 0")


def _next_slot(d) -> int:
    """Lowest free Helper number. Removing an account frees its slot; banned and
    deleted accounts release theirs so a replacement fills the gap."""
    used = {r["slot"] for r in d.q(
        "SELECT slot FROM userbot_accounts WHERE slot IS NOT NULL "
        "AND status NOT IN ('banned','deleted')")}
    n = 1
    while n in used:
        n += 1
    return n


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
            proxy_label = _proxy_label(proxy)
        except Exception:  # noqa: BLE001
            proxy_label = "Invalid saved proxy"
    elif row["status"] == "proxy_required":
        proxy_label = "Proxy Required"
    else:
        proxy_label = "Direct"
    return {
        "accountId": row["id"], "label": row["label"] or "", "phone": row["phone"] or "",
        "userId": row["user_id"], "username": row["username"] or "", "firstName": row["first_name"] or "",
        "status": row["status"], "created": row["created"], "updated": row["updated"],
        "slot": row["slot"] if "slot" in row.keys() else None,
        "proxy": proxy_label,
        "profilePending": bool(row["profile_pending"]) if "profile_pending" in row.keys() else False,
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
    """Validate an optional proxy. Invalid settings must never become direct."""
    host = str(params.get("proxyHost") or "").strip()
    try:
        port = int(params.get("proxyPort") or 0)
    except (TypeError, ValueError):
        port = 0
    if not host and not any(params.get(k) for k in ("proxyPort", "proxyUser", "proxyPass")):
        return None
    if not host or not (0 < port < 65536):
        raise ValueError("A proxy needs a host and a port between 1 and 65535")
    ptype = str(params.get("proxyType") or "socks5").strip().lower()
    if ptype not in ("socks5", "socks4", "http"):
        raise ValueError("Proxy type must be socks5, socks4 or http")
    if len(host) > 255 or re.search(r"[\s/@?#]", host):
        raise ValueError("Proxy host must be a hostname or IP address")
    user = str(params.get("proxyUser") or "").strip() or None
    pw = str(params.get("proxyPass") or "") or None
    return {"type": ptype, "host": host, "port": port, "user": user, "pass": pw}


def _proxy_decode(proxy) -> dict | None:
    # Repair rows written by the old pending restore path (JSON inside JSON).
    for _ in range(2):
        if isinstance(proxy, str):
            proxy = json.loads(proxy)
    if proxy is None:
        return None
    if not isinstance(proxy, dict):
        raise ValueError("Stored proxy settings are invalid; configure the proxy again")
    decoded = _proxy_from_params({
        "proxyType": proxy.get("type"), "proxyHost": proxy.get("host"),
        "proxyPort": proxy.get("port"), "proxyUser": proxy.get("user"),
        "proxyPass": proxy.get("pass"),
    })
    if decoded is None:
        raise ValueError("Stored proxy settings are incomplete; configure the proxy again")
    for field in ("countryCode", "countryName"):
        if proxy.get(field):
            decoded[field] = proxy[field]
    return decoded


def _proxy_label(proxy) -> str:
    p = _proxy_decode(proxy)
    return f"{p['type']}://{p['host']}:{p['port']}" if p else ""


def _proxy_tuple(proxy) -> tuple | None:
    """Telethon python-socks tuple: (type, host, port, rdns, user, pass)."""
    proxy = _proxy_decode(proxy)
    if proxy is None:
        return None
    return (proxy.get("type") or "socks5", proxy["host"], int(proxy["port"]),
            True, proxy.get("user") or None, proxy.get("pass") or None)


def _proxy_json(proxy) -> str | None:
    proxy = _proxy_decode(proxy)
    return json.dumps(proxy) if proxy is not None else None


# ------------------------------------------------------------------ client management
def _new_client(api_id: int, api_hash: str, session: str = "", proxy=None, allow_direct: bool = False):
    if _proxy_decode(proxy) is None and not allow_direct:
        raise ValueError("A working proxy is required. Direct Helper connections are disabled.")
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
    """Return a live client for the account (connecting lazily), or None.

    Every connection rides the session's saved proxy so the auth key always
    sees the same exit IP it logged in from. A session that teleports between
    a residential proxy at login and this server's datacenter IP for every
    op is exactly the pattern Telegram flags and logs out, so falling back
    to direct is never allowed once a proxy is on the row."""
    row = _row(account_id)
    if not row or row["status"] not in OPERABLE_STATUSES or not row["session"]:
        return None
    cli = _clients.get(account_id)
    try:
        if cli is None or not cli.is_connected():
            # cooldown: rapid reconnect storms of one session look like key
            # duplication to Telegram and can get the session revoked
            last = _connect_last.get(account_id, 0.0)
            if time.time() - last < CONNECT_COOLDOWN:
                return None
            _connect_last[account_id] = time.time()
            if cli is None:
                saved_proxy = row["proxy"] if "proxy" in row.keys() else None
                cli = _new_client(row["api_id"], row["api_hash"], row["session"],
                                  saved_proxy, allow_direct=saved_proxy is None)
                _clients[account_id] = cli
            await asyncio.wait_for(cli.connect(), CONNECT_TIMEOUT)
            if not await asyncio.wait_for(cli.is_user_authorized(), CONNECT_TIMEOUT):
                database.get().x("UPDATE userbot_accounts SET status='revoked', updated=? WHERE id=?",
                                 (int(time.time()), account_id))
                await cli.disconnect()
                _clients.pop(account_id, None)
                return None
            _save_session(cli, account_id)
            if row["status"] == "proxy_required":  # legacy state from the proxy-everywhere policy
                database.get().x("UPDATE userbot_accounts SET status='active', updated=? WHERE id=?",
                                 (int(time.time()), account_id))
        if "profile_pending" in row.keys() and row["profile_pending"]:
            # A rename/defaults change was saved while the account was offline:
            # push the pending profile to Telegram now that the session is live.
            try:
                applied = await sync_profile(cli, label=row["label"] or None)
                if "profileError" not in applied:
                    database.get().x(
                        "UPDATE userbot_accounts SET profile_pending=0, first_name=?, updated=? WHERE id=?",
                        (row["label"] or applied.get("name") or "", int(time.time()), account_id))
                else:
                    log.warning("userbot %s pending profile apply failed: %s",
                                account_id, applied["profileError"])
            except Exception as e:  # noqa: BLE001 - keep the flag so a later connect retries
                log.warning("userbot %s pending profile apply failed: %s", account_id, e)
        return cli
    except Exception as e:  # noqa: BLE001
        log.warning("userbot %s connect failed: %s", account_id, type(e).__name__)
        if _auth_dead(e):
            database.get().x("UPDATE userbot_accounts SET status=? WHERE id=?",
                             (_auth_status(e), account_id))
            if cli is not None:
                await cli.disconnect()
            _clients.pop(account_id, None)
        return None


def _operable_rows():
    _table()
    placeholders = ",".join("?" for _ in OPERABLE_STATUSES)
    return database.get().q(
        f"SELECT * FROM userbot_accounts WHERE status IN ({placeholders}) ORDER BY id",
        OPERABLE_STATUSES)


_work_cursor = {"n": 0}


def _work_rows():
    """Operable accounts rotated so consecutive ops START on a different helper -
    roster pulls, wipes and searches spread across the whole roster instead of
    burning account 1 first (a single account doing every heavy read is exactly
    the traffic pattern that gets userbots restricted). When the rotated-first
    helper cannot serve, the rest are still tried in id order."""
    rows = _operable_rows()
    if len(rows) < 2:
        return rows
    n = _work_cursor["n"] = (_work_cursor["n"] + 1) % len(rows)
    return rows[n:] + rows[:n]


def linked_user_ids() -> set:
    """Telegram user ids of every linked Helper account - staff, never audience."""
    _table()
    return {r["user_id"] for r in database.get().q(
        "SELECT user_id FROM userbot_accounts WHERE user_id IS NOT NULL") if r["user_id"]}


async def any_client():
    """First connected account client, or None - rotated so searches do not
    always land on the same helper."""
    for row in _work_rows():
        cli = await _connect(row["id"])
        if cli is not None:
            return cli
    return None


# ------------------------------------------------------------------ music search

# A /music read that never writes: the helper runs a GLOBAL Telegram search
# restricted to audio files (the same traffic shape as roster reads - nothing
# is sent, joined or changed), and the bot itself delivers the file. This is
# how the account can "send music" without breaking the never-sends posture.
async def music_search(query: str, limit: int = 5) -> list | None:
    """Global audio search through the first connected helper.
    Returns up to `limit` Telethon audio messages, [] when the search came
    back empty, or None when no helper account is online."""
    cli = await any_client()
    if cli is None:
        return None
    try:
        from telethon import types as _t
        msgs = await asyncio.wait_for(
            cli.get_messages(None, limit=max(1, min(int(limit), 10)),
                             search=(query or "")[:128],
                             filter=_t.InputMessagesFilterMusic()),
            timeout=30)
    except Exception as e:  # noqa: BLE001
        log.info("music search failed: %s", e)
        return []
    return [m for m in msgs or [] if getattr(m, "audio", None) is not None]


async def music_download(message) -> bytes | None:
    """Download one searched audio message to memory. Returns None on failure."""
    try:
        return await asyncio.wait_for(message.download_media(file=bytes), timeout=120)
    except Exception as e:  # noqa: BLE001
        log.info("music download failed: %s", e)
        return None

def _resolve_about(text: str) -> str:
    return text.replace("{bot}", config.ENGGANYO_BOT_USERNAME or "EngganyoBot")[:MAX_ABOUT]


def _clip(text: str, limit: int) -> str:
    """Truncate at a word boundary so a long value never ends mid-word."""
    text = (text or "").strip()
    if len(text) <= limit:
        return text
    cut = text[:limit].rsplit(" ", 1)[0]
    return cut or text[:limit]


async def sync_profile(cli, values: dict | None = None, label: str | None = None) -> dict:
    """Apply the Engganyo Helper profile (name, bio, logo) to the account.
    The account's own label (Engganyo Helper 2, ...) wins over the global name."""
    from telethon import functions
    cfg = {**defaults(), **(values or {})}
    if label:
        # Doc format: "Engganyo Helper 1 | <description>" - the bar separates
        # the label from the description, which is rendered as the last name.
        cfg["name"] = f"{label} |" if (cfg.get("description") or cfg.get("last_name")) else label
    applied = {}
    try:
        await cli(functions.account.UpdateProfileRequest(
            first_name=cfg["name"][:64],
            last_name=_clip(cfg.get("description") or cfg.get("last_name") or "", 64),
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
    if pend.get("account_id"):
        target = _row(pend["account_id"])
        if not target or target["user_id"] != me.id:
            raise ValueError("Re-login must use the same Telegram account")
        existing = target
    if existing:
        d.x("UPDATE userbot_accounts SET phone=?, api_id=?, api_hash=?, session=?, proxy=?, "
            "username=?, first_name=?, status='active', updated=? WHERE id=?",
            (pend["phone"], pend["api_id"], pend["api_hash"], pend["client"].session.save(),
             proxy_json, me.username or "", me.first_name or "", now_ts, existing["id"]))
        account_id = existing["id"]
    else:
        slot = _next_slot(d)
        label = f"{defaults()['name']} {slot}".strip()[:64]
        cur = d.x("INSERT INTO userbot_accounts(phone, api_id, api_hash, session, proxy, "
                  "user_id, username, first_name, status, created, updated, slot, label) "
                  "VALUES(?,?,?,?,?,?,?,?,'active',?,?,?,?)",
                  (pend["phone"], pend["api_id"], pend["api_hash"], pend["client"].session.save(),
                   proxy_json, me.id, me.username or "", me.first_name or "", now_ts, now_ts,
                   slot, label))
        account_id = cur.lastrowid if hasattr(cur, "lastrowid") else d.one(
            "SELECT id FROM userbot_accounts WHERE user_id=?", (me.id,))["id"]
    old = _clients.get(account_id)
    if old is not None and old is not pend["client"]:
        try:
            await old.disconnect()  # never two live connections on one account
        except Exception:
            pass
    _clients[account_id] = pend["client"]
    _connect_last.pop(account_id, None)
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
    # Push the new global profile to every operable account right away. Accounts
    # that cannot connect keep profile_pending and apply on their next session.
    rows = _operable_rows()
    if rows:
        ph = ",".join("?" for _ in rows)
        database.get().x(
            f"UPDATE userbot_accounts SET profile_pending=1 WHERE id IN ({ph})",
            tuple(r["id"] for r in rows))
    sem = asyncio.Semaphore(3)

    async def apply_one(row):
        async with sem:
            async with _account_lock(row["id"]):
                cli = await _connect(row["id"])  # applies the pending profile itself
                if cli is not None:
                    _save_session(cli, row["id"])
                    return _row(row["id"])["profile_pending"] == 0
                return False

    outcomes = await asyncio.gather(*(apply_one(r) for r in rows))
    applied = sum(1 for ok in outcomes if ok)
    return {"defaults": _safe_defaults(), "appliedTo": applied,
            "pending": len(outcomes) - applied}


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
        "session, needs_password, created, proxy, account_id) VALUES(?,?,?,?,?,?,?,?,?,?)",
        (pending_id, pend["api_id"], pend["api_hash"], pend["phone"], pend["phone_code_hash"],
         pend["client"].session.save(), int(bool(pend.get("needs_password"))),
         int(pend.get("created") or time.time()), _proxy_json(pend.get("proxy")),
         pend.get("account_id")))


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
    # A row with no proxy was logged in direct; it rebuilds direct, and a
    # proxied row still refuses to silently fall back to direct.
    cli = _new_client(row["api_id"], row["api_hash"], row["session"] or "", row["proxy"],
                      allow_direct=_proxy_decode(row["proxy"]) is None)
    try:
        await asyncio.wait_for(cli.connect(), CONNECT_TIMEOUT)
    except Exception:
        await cli.disconnect()
        raise ValueError("The saved login could not reconnect through its assigned route. "
                         "Test that proxy before retrying; no new code was requested.") from None
    pend = {"client": cli, "api_id": row["api_id"], "api_hash": row["api_hash"],
            "phone": row["phone"], "phone_code_hash": row["phone_code_hash"],
            "created": row["created"], "needs_password": bool(row["needs_password"]),
            "proxy": _proxy_decode(row["proxy"]), "account_id": row["account_id"]}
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
# Public-directory candidates that passed two consecutive local
# Telegram-response checks. Location, ownership and residential status are
# unverified. They are always re-checked on the bot server before a login;
# the selected endpoint stays fixed for the lifetime of the Telegram session.
PROXY_PRESETS = [
    {"type": "http",   "host": "112.203.116.237", "port": 8082,
     "countryCode": "PH", "countryName": "Philippines"},
    {"type": "http",   "host": "20.98.234.24",   "port": 8080,
     "countryCode": "US", "countryName": "United States"},
    {"type": "socks5", "host": "5.255.117.250",  "port": 1080,
     "countryCode": "NL", "countryName": "The Netherlands"},
    {"type": "socks5", "host": "5.255.99.75",    "port": 1080,
     "countryCode": "NL", "countryName": "The Netherlands"},
    {"type": "socks5", "host": "107.174.30.94",  "port": 1080,
     "countryCode": "US", "countryName": "United States"},
    {"type": "socks5", "host": "183.60.148.6",   "port": 20000,
     "countryCode": "CN", "countryName": "China"},
    {"type": "socks5", "host": "107.174.30.93",  "port": 1080,
     "countryCode": "US", "countryName": "United States"},
    {"type": "http",   "host": "20.235.56.94",   "port": 8080,
     "countryCode": "IN", "countryName": "India"},
    {"type": "socks5", "host": "47.245.165.201", "port": 1080,
     "countryCode": "DE", "countryName": "Germany"},
    {"type": "socks5", "host": "43.250.173.32",  "port": 1080,
     "countryCode": "HK", "countryName": "Hong Kong"},
    {"type": "socks5", "host": "8.218.48.35",    "port": 8099,
     "countryCode": "HK", "countryName": "Hong Kong"},
    {"type": "socks5", "host": "101.36.104.46",  "port": 10808,
     "countryCode": "JP", "countryName": "Japan"},
    {"type": "socks5", "host": "91.107.179.68",  "port": 10809,
     "countryCode": "DE", "countryName": "Germany"},
    {"type": "socks5", "host": "65.21.252.66",   "port": 10805,
     "countryCode": "FI", "countryName": "Finland"},
    {"type": "socks5", "host": "116.202.32.250", "port": 1083,
     "countryCode": "DE", "countryName": "Germany"},
]
# Fresh public lists for the Find Working action. Candidates from these are
# never trusted until they pass the Telegram-response check on the bot server.
PROXY_FETCH_SOURCES = [
    ("socks5", "https://api.proxyscrape.com/v2/?request=displayproxies&protocol=socks5&country=all&timeout=1500"),
    ("socks4", "https://api.proxyscrape.com/v2/?request=displayproxies&protocol=socks4&country=all&timeout=1500"),
    ("http",   "https://api.proxyscrape.com/v2/?request=displayproxies&protocol=http&country=all&timeout=1500"),
    ("socks5", "https://raw.githubusercontent.com/TheSpeedX/PROXY-List/master/socks5.txt"),
    ("http",   "https://raw.githubusercontent.com/TheSpeedX/PROXY-List/master/http.txt"),
    ("socks5", "https://raw.githubusercontent.com/proxifly/free-proxy-list/main/proxies/protocols/socks5/data.txt"),
    ("http",   "https://raw.githubusercontent.com/proxifly/free-proxy-list/main/proxies/protocols/http/data.txt"),
]
def _country_sources(country: str) -> list:
    """Per-country directories for any ISO code, denser than the global lists."""
    cc = country.upper()
    return [
        ("http",   f"https://api.proxyscrape.com/v2/?request=displayproxies&protocol=http&country={cc}&timeout=3000"),
        ("socks4", f"https://api.proxyscrape.com/v2/?request=displayproxies&protocol=socks4&country={cc}&timeout=3000"),
        ("socks5", f"https://api.proxyscrape.com/v2/?request=displayproxies&protocol=socks5&country={cc}&timeout=3000"),
        ("any",    f"https://raw.githubusercontent.com/proxifly/free-proxy-list/main/proxies/countries/{cc}/data.txt"),
        ("any",    f"https://proxylist.geonode.com/api/proxy-list?limit=400&page=1&sort_by=lastChecked&sort_type=desc&country={cc}"),
    ]


PROXY_DISCOVER_LIMIT = 500  # max fetched candidates probed in one discover run
PROXY_POOL_MAX_TRY = 12   # how many pool entries a single login may probe
PROXY_PROBE_TIMEOUT = 5   # seconds allowed for a Telegram response through the proxy
PROXY_READY_MS = 5000     # proxies faster than this may be selected
MAINTENANCE_INTERVAL_S = 600  # background pool refresh/top-up cadence
GEO_TTL = 30 * 86400      # countries barely change; cache a month
GEO_FAIL_TTL = 3600       # failed lookups retry after an hour


def _geo_cached(host: str) -> dict | None:
    """kv-cached geolocation {"cc","name","ts"} for an IP, or None if missing/stale."""
    entry = (database.get().kv_get("userbot:geo", {}) or {}).get(host)
    if not entry:
        return None
    ttl = GEO_TTL if entry.get("cc") else GEO_FAIL_TTL
    return entry if time.time() - entry.get("ts", 0) < ttl else None


async def _geo_lookup(hosts: list) -> None:
    """Batch-geolocate IPs (ip-api free tier, 100 per call) into the kv cache."""
    _table()
    missing = []
    for h in dict.fromkeys(hosts):
        if _geo_cached(h):
            continue
        try:
            if ipaddress.ip_address(h).is_global:
                missing.append(h)
        except ValueError:
            continue  # domain names cannot be batch-geolocated
    if not missing:
        return
    found = {}
    try:
        import httpx
        async with httpx.AsyncClient(timeout=8) as http:
            for i in range(0, len(missing), 100):
                chunk = missing[i:i + 100]
                try:
                    resp = await http.post(
                        "http://ip-api.com/batch",
                        json=[{"query": h, "fields": "status,country,countryCode"} for h in chunk])
                    rows = resp.json()
                except Exception:  # noqa: BLE001
                    rows = []
                for h, row in zip(chunk, rows):
                    if isinstance(row, dict) and row.get("status") == "success":
                        found[h] = {"cc": row.get("countryCode") or "",
                                    "name": row.get("country") or ""}
    except Exception:  # noqa: BLE001
        pass
    geo = database.get().kv_get("userbot:geo", {}) or {}
    now = int(time.time())
    for h in missing:
        entry = found.get(h) or {"cc": "", "name": ""}
        entry["ts"] = now
        geo[h] = entry
    database.get().kv_set("userbot:geo", geo)


def _proxy_country_of(p: dict) -> str:
    """ISO country code for a proxy from its entry, last check, or geo cache."""
    if p.get("countryCode"):
        return str(p["countryCode"]).upper()
    checks = database.get().kv_get("userbot:proxy_checks", {}) or {}
    cc = (checks.get(_proxy_label(p)) or {}).get("countryCode")
    if cc:
        return str(cc).upper()
    return ((_geo_cached(p["host"]) or {}).get("cc") or "").upper()


def proxy_pool() -> list:
    saved = database.get().kv_get("userbot:proxies", None)
    if isinstance(saved, list):
        return saved
    return list(PROXY_PRESETS)


def set_proxy_pool(entries: list) -> list:
    if len(entries) > 40:
        raise ValueError("The proxy pool supports at most 40 entries")
    previous = {_proxy_label(p): p for p in proxy_pool()}
    clean = []
    for e in entries:
        p = _proxy_decode(e)
        if not p:
            raise ValueError("Each proxy needs a host and port")
        key = _proxy_label(p)
        old = previous.get(key, {})
        # Public responses omit credentials. Editing another row must preserve them.
        for field in ("user", "pass"):
            if field not in e:
                p[field] = old.get(field)
        for field in ("countryCode", "countryName"):
            if field in e:
                if e[field]:
                    p[field] = e[field]
            elif old.get(field):
                p[field] = old[field]
        if key not in {_proxy_label(item) for item in clean}:
            clean.append(p)
    database.get().kv_set("userbot:proxies", clean)
    checks = database.get().kv_get("userbot:proxy_checks", {}) or {}
    for p in clean:
        if p != previous.get(_proxy_label(p)):
            checks.pop(_proxy_label(p), None)
    database.get().kv_set("userbot:proxy_checks", checks)
    return clean


async def _telegram_proxy_challenge(p):
    """Verify a fresh MTProto nonce response, without signing in or sending a code."""
    sock = await p.connect(dest_host="149.154.167.51", dest_port=443)
    writer = None
    try:
        reader, writer = await asyncio.open_connection(sock=sock)
        nonce = _secrets.token_bytes(16)
        body = struct.pack("<I", 0xbe7e8ef1) + nonce  # req_pq_multi
        frame = struct.pack("<QQI", 0, int(time.time() * 2**32) & ~3, len(body)) + body
        writer.write(b"\xef" + bytes([len(frame) // 4]) + frame)
        await writer.drain()
        size = (await reader.readexactly(1))[0]
        if size == 0x7f:
            size = int.from_bytes(await reader.readexactly(3), "little")
        if not 10 <= size <= 1024:
            raise ValueError("Invalid Telegram response")
        response = await reader.readexactly(size * 4)
        if (response[:8] != b"\0" * 8 or response[20:24] != struct.pack("<I", 0x05162463)
                or response[24:40] != nonce):
            raise ValueError("Telegram challenge did not match")
    finally:
        if writer is not None:
            writer.close()
        else:
            sock.close()


async def _probe_proxy(proxy: dict, timeout: float = PROXY_PROBE_TIMEOUT) -> dict:
    """Check the proxy and a Telegram protocol response without requesting a code."""
    from python_socks.async_.asyncio import Proxy
    from python_socks import ProxyType
    ptype = {"socks5": ProxyType.SOCKS5, "socks4": ProxyType.SOCKS4,
             "http": ProxyType.HTTP}[proxy["type"]]
    label = f"{proxy['type']}://{proxy['host']}:{proxy['port']}"
    t0 = time.monotonic()
    try:
        p = Proxy.create(ptype, proxy["host"], proxy["port"],
                         username=proxy.get("user"), password=proxy.get("pass"))
        async with _probe_slots:
            t0 = time.monotonic()
            await asyncio.wait_for(_telegram_proxy_challenge(p), timeout)
        result = {"ok": True, "latencyMs": int((time.monotonic() - t0) * 1000), "proxy": label,
                  "verification": "telegram"}
    except Exception as e:  # noqa: BLE001
        result = {"ok": False, "latencyMs": int((time.monotonic() - t0) * 1000),
                  "proxy": label, "error": type(e).__name__, "verification": "telegram"}
    geo = _geo_cached(proxy["host"]) or {}
    result["countryCode"] = (geo.get("cc") or proxy.get("countryCode") or "").upper()
    result["countryName"] = geo.get("name") or proxy.get("countryName") or ""
    result["checkedAt"] = int(time.time())
    stats = database.get().kv_get("userbot:proxy_checks", {}) or {}
    prev = stats.get(label) or {}
    result["fails"] = 0 if result.get("ok") else prev.get("fails", 0) + 1
    stats[label] = result
    database.get().kv_set("userbot:proxy_checks", stats)
    return result


def _proxy_ready(check):
    return bool(check and check.get("ok") and check.get("verification") == "telegram"
                and check.get("latencyMs", 999999) <= PROXY_READY_MS
                and time.time() - check.get("checkedAt", 0) < 300)


async def _pick_proxy(exclude=(), recheck=True, country=None) -> dict | None:
    """Rotate among responsive candidates before login, never a live session.
    With country set, only proxies verified to exit in that country qualify."""
    _table()
    pool = [p for p in proxy_pool() if _proxy_label(p) not in exclude]
    if country:
        await _geo_lookup([p["host"] for p in pool])
        pool = [p for p in pool if _proxy_country_of(p) == country.upper()]
    if not pool:
        return None
    cur = database.get().kv_get("userbot:proxy_cursor", 0) or 0
    order = [pool[(cur + i) % len(pool)] for i in range(min(len(pool), PROXY_POOL_MAX_TRY))]
    if recheck:
        # Bulk-filter at 64-wide first, then persist real checks for passers.
        # One parallel round keeps selection near a single 3s timeout.
        hits = await asyncio.gather(*[_probe_candidate(p) for p in order])
        passers = [h["proxy"] for h in hits if h]
        results = await asyncio.gather(*[_probe_proxy(p) for p in passers])
        by_label = {_proxy_label(p): r for p, r in zip(passers, results) if isinstance(r, dict)}
    else:
        checks = database.get().kv_get("userbot:proxy_checks", {}) or {}
        by_label = {}
        for p in order:
            r = checks.get(_proxy_label(p), {})
            by_label[_proxy_label(p)] = r if time.time() - r.get("checkedAt", 0) < 60 else {}
    live = [(p, by_label[_proxy_label(p)]["latencyMs"]) for p in order
            if _proxy_ready(by_label.get(_proxy_label(p)))]
    # Rotate among fast candidates, preferring a different endpoint from the
    # previous new login. The established session keeps its saved endpoint.
    last = database.get().kv_get("userbot:last_proxy", "")
    live.sort(key=lambda item: (_proxy_label(item[0]) == last, item[1]))
    database.get().kv_set("userbot:proxy_cursor", (cur + 1) % max(len(pool), 1))
    return live[0][0] if live else None


async def cmd_proxy_test(params: dict) -> dict:
    """Probe proxies without burning a login attempt. With all=true every pool
    entry is probed concurrently and results come back sorted by latency."""
    if params.get("all"):
        pool = proxy_pool()
        await _geo_lookup([p["host"] for p in pool])
        results = await asyncio.gather(*[_probe_proxy(p) for p in pool],
                                       return_exceptions=True)
        out = [r if isinstance(r, dict) else {"ok": False, "error": str(r)}
               for r in results]
        out.sort(key=lambda r: (not r.get("ok"), r.get("latencyMs") or 0))
        return {"results": out}
    proxy = _proxy_from_params(params)
    if params.get("proxyKey"):
        key = params["proxyKey"]
        proxy = next((p for p in proxy_pool() if _proxy_label(p) == key), None)
        if proxy is None:
            _table()
            for row in database.get().q("SELECT proxy FROM userbot_accounts WHERE proxy IS NOT NULL"):
                if _proxy_label(row["proxy"]) == key:
                    proxy = _proxy_decode(row["proxy"])
                    break
    if not proxy:
        raise ValueError("proxyHost and proxyPort are required")
    try:
        import python_socks  # noqa: F401
    except Exception:  # noqa: BLE001
        raise ValueError("python-socks is not installed on the bot")
    await _geo_lookup([proxy["host"]])
    return await _probe_proxy(proxy)


async def cmd_proxies_get(params: dict) -> dict:
    _table()
    pool = proxy_pool()
    checks = database.get().kv_get("userbot:proxy_checks", {}) or {}
    bindings = {}
    for row in database.get().q("SELECT * FROM userbot_accounts"):
        label = _public_account(row)["proxy"]
        if not label or label in ("Direct", "Proxy Required", "Invalid saved proxy"):
            continue
        bindings.setdefault(label, []).append(row["id"])
        if label not in {_proxy_label(p) for p in pool}:
            decoded = _proxy_decode(row["proxy"])
            if decoded:
                pool = [*pool, decoded]
    pool_keys = {_proxy_label(p) for p in proxy_pool()}
    await _geo_lookup([p["host"] for p in pool])
    out = []
    for p in pool:
        label = _proxy_label(p)
        check = checks.get(label) or {}
        geo = _geo_cached(p["host"]) or {}
        out.append({"type": p["type"], "host": p["host"], "port": p["port"],
                    "hasAuth": bool(p.get("user") or p.get("pass")),
                    "inPool": label in pool_keys, "accountIds": bindings.get(label, []),
                    "countryCode": p.get("countryCode") or check.get("countryCode") or geo.get("cc") or "",
                    "countryName": p.get("countryName") or check.get("countryName") or geo.get("name") or "",
                    "check": checks.get(label), "network": "Unverified"})
    out.sort(key=lambda p: (not bool(p["accountIds"]),
                           not bool((p["check"] or {}).get("ok")),
                           (p["check"] or {}).get("latencyMs", 999999)))
    return {"proxies": out}


async def _fetch_proxy_candidates(country: str | None = None) -> list:
    """Download fresh public proxy lists. Best-effort: never raises, so a dead
    source or unreachable network simply yields an empty candidate list.
    With country set, denser country-specific lists are fetched as well."""
    import httpx
    sources = list(PROXY_FETCH_SOURCES)
    for extra in {str(country or "").upper(), "PH"}:
        sources = list(_country_sources(extra)) + sources
    out, seen = [], set()

    def add(ptype, host, port) -> bool:
        t = (ptype or "").lower()
        t = {"https": "http"}.get(t, t)
        try:
            port = int(port)
        except (TypeError, ValueError):
            return False
        if t not in ("http", "socks4", "socks5") or not host or not 0 < port < 65536:
            return False
        if (t, host, port) in seen:
            return False
        try:
            if not ipaddress.ip_address(host).is_global:
                return False
        except ValueError:
            return False
        seen.add((t, host, port))
        out.append({"type": t, "host": host, "port": port})
        return len(out) >= PROXY_DISCOVER_LIMIT

    try:
        async with httpx.AsyncClient(timeout=15, follow_redirects=True) as http:
            for ptype, url in sources:
                try:
                    text = (await http.get(url)).text
                except Exception:  # noqa: BLE001
                    continue
                try:
                    data = json.loads(text)
                except ValueError:
                    data = None
                if isinstance(data, dict) and isinstance(data.get("data"), list):
                    # geonode-style rows: {ip, port, protocols:[...]}
                    for row in data["data"]:
                        if not isinstance(row, dict):
                            continue
                        for proto in row.get("protocols") or [ptype]:
                            if add(proto, row.get("ip"), row.get("port")):
                                return out
                    continue
                for m in re.finditer(r"(?:(socks4|socks5|https?)://)?(\d{1,3}(?:\.\d{1,3}){3}):(\d{1,5})", text):
                    if add(m.group(1) or ptype, m.group(2), int(m.group(3))):
                        return out
    except Exception:  # noqa: BLE001
        pass
    return out


async def _probe_candidate(proxy: dict, timeout: float = PROXY_PROBE_TIMEOUT) -> dict | None:
    """Fast unrecorded probe used to filter bulk discovery results."""
    try:
        from python_socks.async_.asyncio import Proxy
        from python_socks import ProxyType
    except Exception:  # noqa: BLE001
        return None
    ptype = {"socks5": ProxyType.SOCKS5, "socks4": ProxyType.SOCKS4,
             "http": ProxyType.HTTP}[proxy["type"]]
    t0 = time.monotonic()
    try:
        async with _discover_slots:
            p = Proxy.create(ptype, proxy["host"], proxy["port"],
                             username=proxy.get("user"), password=proxy.get("pass"))
            await asyncio.wait_for(_telegram_proxy_challenge(p), timeout)
    except Exception:  # noqa: BLE001
        return None
    return {"proxy": proxy, "latencyMs": int((time.monotonic() - t0) * 1000)}


async def cmd_proxies_set(params: dict) -> dict:
    if params.get("discover") is True:
        # Fetch fresh lists, fast-filter them, then persist only entries that
        # pass the recorded Telegram-response check. Pool edits never touch an
        # existing account's pinned route or credentials.
        country = str(params.get("country") or "").strip().upper()[:2] or None
        pool = proxy_pool()
        known = {_proxy_label(p): p for p in pool}
        candidates = await _fetch_proxy_candidates(country)
        fetched = len(candidates)
        if country:
            # Geolocate the batch first and probe only matching exits. This is
            # much faster than probing every foreign endpoint in the lists.
            await _geo_lookup([c["host"] for c in candidates])
            candidates = [c for c in candidates
                          if (_geo_cached(c["host"]) or {}).get("cc") == country]
        labels = {_proxy_label(c) for c in candidates}
        candidates += [p for p in pool if _proxy_label(p) not in labels]
        hits = await asyncio.gather(*[_probe_candidate(p) for p in candidates])
        await _geo_lookup([h["proxy"]["host"] for h in hits if h])
        passers = []
        for h in hits:
            if not h:
                continue
            p = dict(h["proxy"])  # tag a copy; never mutate caller/pool dicts
            geo = _geo_cached(p["host"]) or {}
            if geo.get("cc"):
                p["countryCode"], p["countryName"] = geo["cc"], geo.get("name") or ""
            passers.append(p)
        results = await asyncio.gather(*[_probe_proxy(p) for p in passers])
        good = [p for p, r in zip(passers, results) if _proxy_ready(r)]
        if country:
            good = [p for p in good if (p.get("countryCode") or "").upper() == country]
        added = [p for p in good if _proxy_label(p) not in known][:max(0, 40 - len(pool))]
        saved_checks = database.get().kv_get("userbot:proxy_checks", {}) or {}
        set_proxy_pool([*pool, *added])
        database.get().kv_set("userbot:proxy_checks", saved_checks)
        return {**(await cmd_proxies_get({})), "added": len(added), "country": country or "",
                "working": len(good), "tested": len(candidates), "fetched": fetched}
    entries = params.get("proxies")
    if not isinstance(entries, list):
        raise ValueError("proxies must be a list of {type, host, port, user?, pass?}")
    set_proxy_pool(entries)
    return await cmd_proxies_get({})


_proxy_maintenance_lock = asyncio.Lock()


async def proxy_maintenance_job(_ctx=None) -> None:
    """Scheduled pool hygiene. Proxy data is only spent at login and re-login,
    so this job never probes: it restores presets when the pool empties and
    drops entries whose recorded checks failed 4+ times. Fresh discovery runs
    lazily inside a login that finds no eligible proxy."""
    if _proxy_maintenance_lock.locked():
        return
    async with _proxy_maintenance_lock:
        try:
            await _maintenance_once()
        except Exception as e:  # noqa: BLE001 - the recurring job must survive
            log.warning("proxy maintenance failed: %s", e)


async def _maintenance_once() -> None:
    _table()
    pool = proxy_pool()
    if not pool:
        pool = list(PROXY_PRESETS)
        database.get().kv_set("userbot:proxies", pool)
    checks = database.get().kv_get("userbot:proxy_checks", {}) or {}
    bound = set()
    for row in database.get().q("SELECT proxy FROM userbot_accounts WHERE proxy IS NOT NULL"):
        try:
            bound.add(_proxy_label(row["proxy"]))
        except Exception:  # noqa: BLE001
            pass
    keep = []
    evicted = 0
    for p in pool:
        check = checks.get(_proxy_label(p)) or {}
        dead = bool(check) and not check.get("ok") and check.get("fails", 0) >= 4
        if dead and _proxy_label(p) not in bound:
            evicted += 1
            continue
        keep.append(p)
    if evicted:
        database.get().kv_set("userbot:proxies", keep)
        keep_labels = {_proxy_label(p) for p in keep}
        checks = {k: v for k, v in checks.items() if k in keep_labels or k in bound}
        database.get().kv_set("userbot:proxy_checks", checks)


def _serialized_login(fn):
    @wraps(fn)
    async def run(params):
        async with _login_lock:
            return await fn(params)
    return run


@_serialized_login
async def cmd_start_login(params: dict) -> dict:
    """Step 1: create the MTProto client and ask Telegram for a login code."""
    await _prune_pending()
    account_id = int(params.get("accountId") or 0)
    account_row = _row(account_id) if account_id else None
    if account_id and not account_row:
        raise ValueError("Account not found")
    api_id = account_row["api_id"] if account_row else int(params.get("apiId") or 0)
    api_hash = account_row["api_hash"] if account_row else str(params.get("apiHash") or "").strip()
    phone = account_row["phone"] if account_row else re.sub(r"[^\d+]", "", str(params.get("phone") or ""))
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
    if not force:
        for prow in database.get().q("SELECT * FROM userbot_pending WHERE phone=?", (phone,)):
            if (prow["api_id"] == api_id and prow["api_hash"] == api_hash
                    and time.time() - (prow["created"] or 0) < PENDING_TTL):
                return {"pendingId": prow["id"], "codeSent": not bool(prow["needs_password"]),
                        "needsPassword": bool(prow["needs_password"]), "reused": True,
                        "proxy": _proxy_label(prow["proxy"]) or "Direct"}
    if not account_row:
        account_row = database.get().one("SELECT * FROM userbot_accounts WHERE phone=?", (phone,))
    if account_row:
        account_id = account_row["id"]
        async with _account_lock(account_id):
            cli = _clients.get(account_id)
            if cli is None and account_row["session"] and account_row["status"] not in ("revoked", "banned", "deleted", "reconnecting"):
                # Checking a saved session spends no proxy data: the proxy is only
                # needed when a brand-new login code must be requested.
                cli = _new_client(account_row["api_id"], account_row["api_hash"],
                                  account_row["session"], None, allow_direct=True)
                _clients[account_id] = cli
            if cli:
                authorized = False
                try:
                    await asyncio.wait_for(cli.connect(), 6)
                    authorized = await asyncio.wait_for(cli.is_user_authorized(), 6)
                    if authorized:
                        # is_user_authorized() may return Telethon's cached flag.
                        # Confirm remotely before reporting a saved session live.
                        me = await asyncio.wait_for(cli.get_me(), 6)
                        authorized = me is not None
                        if me is not None and me.id != account_row["user_id"]:
                            raise ValueError("Saved session belongs to a different account")
                    if authorized:
                        _save_session(cli, account_id)
                        database.get().x("UPDATE userbot_accounts SET status='active' WHERE id=?", (account_id,))
                        return {"connected": True, "reused": True,
                                "account": _public_account(_row(account_id)),
                                "proxy": _proxy_label(account_row["proxy"])}
                except Exception as e:
                    authorized = False
                    if not _auth_dead(e) and not (params.get("accountId") and params.get("keepProxy") is False):
                        raise ValueError("The saved session could not be checked. Check connectivity "
                                         "and retry; no new login was requested.") from None
                finally:
                    # Keep an authorized client in use; disconnect failures and
                    # revoked clients before a replacement login can be requested.
                    if not authorized:
                        await cli.disconnect()
                        _clients.pop(account_id, None)
            database.get().x("UPDATE userbot_accounts SET status='reconnecting' WHERE id=?", (account_id,))
    for prow in database.get().q("SELECT * FROM userbot_pending WHERE phone=?", (phone,)):
        if time.time() - (prow["created"] or 0) < 60:
            raise ValueError("Wait at least 60 seconds before requesting a new code")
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
    retry_key = f"userbot:login_after:{phone}"
    wait = int((database.get().kv_get(retry_key, 0) or 0) - time.time())
    if wait > 0:
        raise ValueError(f"Wait {wait + 1} seconds before requesting another login code")
    proxy = _proxy_from_params(params)
    proxy_key = params.get("proxyKey")
    if proxy_key:
        proxy = next((p for p in proxy_pool() if _proxy_label(p) == proxy_key), None)
        if proxy is None:
            raise ValueError("The selected proxy is no longer in the pool")
    keep_proxy = bool(account_row and account_row["proxy"] and params.get("keepProxy", True))
    if keep_proxy:
        proxy = _proxy_decode(account_row["proxy"])
    country = str(params.get("country") or "").strip().upper()[:2] or None
    # direct=true: the owner picked "no proxy". Login and every later op ride
    # the VPS IP, which is the safest pattern when server and phone share a
    # country - a direct login also never teleports exits mid-session.
    direct = bool(params.get("direct")) and proxy is None and not keep_proxy
    auto = proxy is None and not keep_proxy and not direct and params.get("autoProxy", True)
    if country is None and auto:
        # Match the proxy exit country to the phone's dial code when we can,
        # so a +63 number logs in through a Philippines exit by default.
        country = _phone_country(phone)
    if auto:
        proxy = await _pick_proxy(country=country)
        if proxy is None:
            # Login-time top-up: pull fresh public lists for this country, verify
            # them right now, then pick again. Discovery only runs at login time.
            try:
                await cmd_proxies_set({"discover": True, "country": country})
            except Exception:  # noqa: BLE001
                pass
            proxy = await _pick_proxy(country=country, recheck=False)
        if proxy is None:
            if country:
                raise ValueError(
                    f"No verified proxy exits in {country} for this phone's country. "
                    "Run Find Working for that country or add one manually. "
                    "No login code was requested and the VPS IP was not used.")
            raise ValueError("No pool proxy passed the 5-second connection limit. "
                             "Test the pool or add a reliable proxy. No login code was requested.")
    if proxy is None and not direct:
        raise ValueError("A working proxy is required. Direct Helper connections are disabled.")
    if country and not auto and not direct:
        # An explicitly filtered selection must not silently exit elsewhere.
        await _geo_lookup([proxy["host"]])
        cc = _proxy_country_of(proxy)
        if cc and cc != country:
            raise ValueError(f"The selected proxy exits in {cc}, not {country}. "
                             f"Pick a {country} proxy or clear the filter. "
                             "No login code was requested.")
    if not auto and not direct:
        check = await _probe_proxy(proxy)
        if not _proxy_ready(check):
            raise ValueError("The selected proxy failed its fresh check or was too slow. No login code was requested.")
    attempted = set()
    for attempt in range(2 if auto else 1):
        cli = _new_client(api_id, api_hash, proxy=proxy, allow_direct=direct)
        # Honor login FloodWait explicitly rather than sleeping past a command
        # timeout and inviting another code request.
        cli.flood_sleep_threshold = 0
        try:
            await asyncio.wait_for(cli.connect(), 8)
            break
        except Exception:
            await cli.disconnect()
            attempted.add(_proxy_label(proxy))
            if not auto or attempt == 1:
                raise ValueError("Could not connect using the selected route. No login code was requested.") from None
            proxy = await _pick_proxy(exclude=attempted, recheck=False, country=country)
            if proxy is None:
                raise ValueError("No other fast proxy is reachable. No login code was requested.") from None
    database.get().kv_set(retry_key, int(time.time()) + 60)
    try:
        sent = await asyncio.wait_for(cli.send_code_request(phone), CONNECT_TIMEOUT)
    except Exception as e:  # noqa: BLE001
        try:
            await cli.disconnect()
        except Exception:
            pass
        if type(e).__name__.startswith("FloodWait"):
            seconds = max(60, int(getattr(e, "seconds", 60)))
            database.get().kv_set(retry_key, int(time.time()) + seconds)
        nice = _friendly_login_error(e)
        if proxy and ("proxy" in nice.lower() or "timed out" in nice.lower()
                      or "connect" in nice.lower() or "refused" in nice.lower()):
            tag = "auto-picked " if auto else ""
            nice = (f"The {tag}proxy {proxy['host']}:{proxy['port']} could not connect ({nice}). "
                    "Test the proxy before retrying. The connection was not switched to direct.")
        raise ValueError(nice)
    pending_id = _secrets.token_hex(12)
    pend = {"client": cli, "api_id": api_id, "api_hash": api_hash, "phone": phone,
            "created": time.time(), "phone_code_hash": sent.phone_code_hash, "proxy": proxy,
            "account_id": account_id or None}
    _pending[pending_id] = pend
    _pending_save(pending_id, pend)
    database.get().kv_set("userbot:last_proxy", _proxy_label(proxy) if proxy else "direct")
    return {"pendingId": pending_id, "codeSent": True, "codeType": type(sent.type).__name__,
            "proxy": f"{proxy['type']}://{proxy['host']}:{proxy['port']}" if proxy else "Direct"}


@_serialized_login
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
        if await asyncio.wait_for(cli.is_user_authorized(), CONNECT_TIMEOUT):
            # sign_in already succeeded on this client (e.g. a later step failed)
            me = await asyncio.wait_for(cli.get_me(), CONNECT_TIMEOUT)
        else:
            me = await asyncio.wait_for(
                cli.sign_in(pend["phone"], code, phone_code_hash=pend["phone_code_hash"]), CONNECT_TIMEOUT)
    except SessionPasswordNeededError:
        pend["needs_password"] = True
        _pending_save(pending_id, pend)
        return {"needsPassword": True}
    except Exception as e:  # noqa: BLE001
        nice = _friendly_login_error(e)
        if type(e).__name__ in ("PhoneCodeInvalidError",):
            nice = "That login code is wrong - check the message from Telegram and try again."
        elif type(e).__name__ == "PhoneCodeExpiredError":
            await cli.disconnect()
            _pending_drop(pending_id)
            nice = "That login code expired - send a fresh code and try again."
        raise ValueError(nice)
    _pending_save(pending_id, pend)  # keep the authorized session durable before persisting
    return await _finish_login(pending_id, pend, me)


@_serialized_login
async def cmd_submit_password(params: dict) -> dict:
    """Step 3 (optional): the 2FA password when the account has one."""
    pending_id = str(params.get("pendingId") or "")
    pend = await _pending_get(pending_id)
    if not pend or not pend.get("needs_password"):
        raise ValueError("login session expired - start again")
    cli = pend["client"]
    try:
        if await asyncio.wait_for(cli.is_user_authorized(), CONNECT_TIMEOUT):
            me = await asyncio.wait_for(cli.get_me(), CONNECT_TIMEOUT)
        else:
            me = await asyncio.wait_for(
                cli.sign_in(password=str(params.get("password") or "")), CONNECT_TIMEOUT)
    except Exception as e:  # noqa: BLE001
        nice = "Wrong two-step verification password." if type(e).__name__ == "PasswordHashInvalidError" \
            else _friendly_login_error(e)
        raise ValueError(nice)
    _pending_save(pending_id, pend)
    return await _finish_login(pending_id, pend, me)


async def _finish_login(pending_id, pend, me):
    target = pend.get("account_id")
    if not target:
        row = database.get().one("SELECT id FROM userbot_accounts WHERE user_id=?", (me.id,))
        target = row["id"] if row else 0
    async with _account_lock(target):
        account = await _persist_login(pend, me)
    # Profile updates must not turn a successful authentication into a retry.
    _pending_drop(pending_id)
    _row_ = _row(account["accountId"])
    label = _row_["label"] if _row_ and "label" in _row_.keys() else None
    try:
        async with _account_lock(account["accountId"]):
            applied = await asyncio.wait_for(
                sync_profile(pend["client"], label=label), 20)
        failed = not isinstance(applied, dict) or "profileError" in applied or "error" in applied
        database.get().x("UPDATE userbot_accounts SET profile_pending=? WHERE id=?",
                         (1 if failed else 0, account["accountId"]))
    except Exception:
        applied = {"error": "Connected; profile update failed. Use Sync Profile to retry."}
        database.get().x("UPDATE userbot_accounts SET profile_pending=1 WHERE id=?",
                         (account["accountId"],))
    # The login route is only for login: drop the proxied client so later work
    # (rosters, wipes, health) reconnects directly and never spends proxy data.
    try:
        await pend["client"].disconnect()
    except Exception:  # noqa: BLE001
        pass
    _clients.pop(account["accountId"], None)
    _connect_last.pop(account["accountId"], None)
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
        row = _row(account_id)
        overrides = {k: params[k] for k in ("name", "about", "description", "username") if params.get(k)}
        applied = await sync_profile(cli, overrides or None,
                                     label=(row["label"] or None) if row else None)
        if overrides:
            set_defaults(overrides)
        if "profileError" not in applied:
            database.get().x(
                "UPDATE userbot_accounts SET profile_pending=0, first_name=?, updated=? WHERE id=?",
                ((row["label"] if row and row["label"] else applied.get("name") or ""),
                 int(time.time()), account_id))
        _save_session(cli, account_id)
    return {"accountId": account_id, "profileApplied": applied}


async def cmd_account_update(params: dict) -> dict:
    """Per-account edits: the Helper name. Other profile fields stay global."""
    account_id = int(params.get("accountId") or 0)
    row = _row(account_id)
    if not row:
        raise ValueError("Account not found")
    label = str(params.get("label") or "").strip()
    if label:
        database.get().x("UPDATE userbot_accounts SET label=?, profile_pending=1, updated=? WHERE id=?",
                         (label[:64], int(time.time()), account_id))
        applied = "offline"
        async with _account_lock(account_id):
            cli = await _connect(account_id)  # applies the pending profile itself
            if cli is not None:
                _save_session(cli, account_id)
                applied = True if not _row(account_id)["profile_pending"] else "pending"
        return {"account": _public_account(_row(account_id)), "profileNameApplied": applied}
    return {"account": _public_account(row)}


async def _health_one(row) -> dict:
    """Probe an account: can it connect, is it authorized, banned, restricted?"""
    account_id = row["id"]
    res = {"accountId": account_id, "alive": False, "status": "offline",
           "restricted": False, "deleted": False}
    # The probe attempt itself is the "last check" time: bump it for every
    # outcome so the panel stops showing a stale age after failed connects.
    database.get().x("UPDATE userbot_accounts SET updated=? WHERE id=?",
                     (int(time.time()), account_id))
    async with _account_lock(account_id):
        cli = await _connect(account_id)
        if cli is None:
            stored = _row(account_id)["status"]
            res["status"] = stored if stored in ("revoked", "banned", "deleted", "reconnecting", "proxy_required") else "offline"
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
            res.update(status=_auth_status(e), detail=type(e).__name__)
            database.get().x("UPDATE userbot_accounts SET status=?, updated=? WHERE id=?",
                             (res["status"], int(time.time()), account_id))
            await cli.disconnect()
            _clients.pop(account_id, None)
        except Exception as e:  # noqa: BLE001
            res.update(status=_auth_status(e) if _auth_dead(e) else "offline", detail=type(e).__name__)
            if _auth_dead(e):
                database.get().x("UPDATE userbot_accounts SET status=? WHERE id=?", (res["status"], account_id))
                await cli.disconnect()
                _clients.pop(account_id, None)
    return res


async def cmd_health(params: dict) -> dict:
    """Ban / restriction / liveness probe for one or all linked accounts."""
    _table()
    if params.get("accountId"):
        rows = [r for r in [_row(int(params["accountId"]))] if r]
    else:
        rows = database.get().q("SELECT * FROM userbot_accounts ORDER BY id")
    # Bounded parallelism: serial probes can overrun the API command lease when
    # several accounts are dead (each connect can take tens of seconds).
    sem = asyncio.Semaphore(4)

    async def probe(row):
        async with sem:
            return await _health_one(row)

    checks = await asyncio.gather(*(probe(r) for r in rows))
    return {"checks": checks}


# ------------------------------------------------------------------ powers used by bot features
async def _can_delete_all(cli, entity, me=None) -> bool:
    """True only when the helper can actually delete OTHER people's messages here.
    An admin rank alone is not enough - the "delete messages" right is required."""
    try:
        from telethon import functions
        from telethon.tl import types
        if isinstance(entity, types.Channel):
            perms = await asyncio.wait_for(cli.get_permissions(entity, "me"), CONNECT_TIMEOUT)
            return bool(perms.is_creator or (perms.is_admin and perms.delete_messages))
        if isinstance(entity, types.Chat):  # basic group: only admins/creator can purge others' messages
            if me is None:
                me = await cli.get_me()
            full = await asyncio.wait_for(
                cli(functions.messages.GetFullChatRequest(entity.id)), CONNECT_TIMEOUT)
            for p in full.full_chat.participants.participants:
                if p.user_id == me.id:
                    return isinstance(p, (types.ChatParticipantAdmin, types.ChatParticipantCreator))
            return False
    except Exception:  # noqa: BLE001
        return False
    return False


def _auth_dead(e: Exception) -> bool:
    """True when Telegram killed the session/account itself (not a retryable error)."""
    name = type(e).__name__
    return name in ("AuthKeyUnregisteredError", "AuthKeyDuplicatedError",
                    "SessionRevokedError", "UnauthorizedError", "UserDeactivatedError",
                    "UserDeactivatedBanError")


def _auth_status(e: Exception) -> str:
    return {"UserDeactivatedBanError": "banned",
            "UserDeactivatedError": "deleted"}.get(type(e).__name__, "revoked")


def _mark_revoked(account_id: int) -> None:
    database.get().x("UPDATE userbot_accounts SET status='revoked', updated=? WHERE id=?",
                     (int(time.time()), account_id))


async def wipe_preflight(chat_id: int) -> dict:
    """Bounded pre-wipe checks so the caller can tell the admin exactly what
    will and will not work BEFORE anything runs - a missing right surfaces at
    the confirm dialog, not halfway through a wipe. Never raises and never
    queues on an account lock: a locked account counts as busy, not dead."""
    out = {"blockers": [], "warnings": []}
    rows = _work_rows()
    if not rows:
        out["blockers"].append("no_helper")
        return out
    connected = member = admin = probed = False
    for row in rows:
        lock = _account_lock(row["id"])
        try:
            await asyncio.wait_for(lock.acquire(), LOCK_WAIT)
        except TimeoutError:
            continue  # another op is on this account - try the next one
        try:
            probed = True
            cli = await _connect(row["id"])
            if cli is None:
                continue
            connected = True
            try:
                entity = await asyncio.wait_for(cli.get_entity(chat_id), CONNECT_TIMEOUT)
            except Exception:  # noqa: BLE001 - not a member or unreachable chat
                continue
            member = True
            me = None
            try:
                me = await asyncio.wait_for(cli.get_me(), CONNECT_TIMEOUT)
            except Exception:  # noqa: BLE001
                pass
            if await _can_delete_all(cli, entity, me=me):
                admin = True
            try:
                from telethon import functions
                full = await asyncio.wait_for(
                    cli(functions.channels.GetFullChannelRequest(channel=entity)),
                    CONNECT_TIMEOUT)
                # a linked channel posts into the group as itself - only that
                # channel's owner can delete them, never a group admin
                if getattr(getattr(full, "full_chat", None), "linked_chat_id", None):
                    out["warnings"].append("linked_channel")
            except Exception:  # noqa: BLE001 - basic group or no full access
                pass
        finally:
            lock.release()
        if admin:
            break  # the whole path is already proven - stop probing accounts
    if not probed:
        out["blockers"].append("busy")
    elif not connected:
        out["blockers"].append("offline")
    elif not member:
        out["warnings"].append("helper_absent")
    elif not admin:
        out["warnings"].append("helper_not_admin")
    return out


async def wipe_chat(chat_id: int, progress=None, keep_ids=None) -> dict | None:
    """Delete EVERYTHING a bot can't: full history incl. >48h messages.
    `keep_ids` are message ids that must survive the wipe (the bot's own
    progress message). Returns {"wiped": True, ...} on success, {"wiped":
    False, "reason": ...} telling exactly why no Helper could do it, or None
    while one is running."""
    lock = _wipe_locks.setdefault(chat_id, asyncio.Lock())
    if lock.locked():
        return {"wiped": False, "reason": "busy"}
    try:
        await asyncio.wait_for(_ops.acquire(), OPS_WAIT * 4)
    except TimeoutError:
        # a hung op holding the slots must not freeze the wipe forever - fall
        # back to the bot-side sweep so the progress message still finishes
        return {"wiped": False, "reason": "busy"}
    try:
        async with lock:
            # hard ceiling: a stalled request must release the locks back to
            # the bot sweep instead of sitting at "Cleaning up 0" forever
            return await asyncio.wait_for(
                _wipe_chat_now(chat_id, progress, keep_ids), WIPE_TIMEOUT)
    except TimeoutError:
        return {"wiped": False, "reason": "busy"}
    finally:
        _ops.release()


_REASON_RANK = {"no_helper": 0, "offline": 1, "error": 2, "busy": 2, "not_member": 3,
                "not_admin": 4, "no_invite": 4, "bot_no_rights": 5}

LOCK_WAIT = 8     # seconds to wait for an account lock before skipping - a wipe holds it for hours
OPS_WAIT = 25     # seconds to wait for a heavy-op slot before giving up instead of freezing silently
WIPE_TIMEOUT = 1200  # a full wipe can take a while, but 20 min means it is hung, not slow


class _Busy(Exception):
    """Raised when an account lock is held by a long-running op."""


@asynccontextmanager
async def _account_lock_try(account_id: int, timeout: float = LOCK_WAIT):
    """Account lock that never waits forever: a wipe can hold one account for
    hours, and tagging must skip a busy helper instead of freezing the @all."""
    lock = _account_lock(account_id)
    try:
        await asyncio.wait_for(lock.acquire(), timeout)
    except TimeoutError:
        raise _Busy()
    try:
        yield lock
    finally:
        lock.release()


def _reason_rank(reason: str, candidate: str) -> str:
    """Keep the most actionable failure reason across several helper accounts."""
    return candidate if _REASON_RANK.get(candidate, 0) > _REASON_RANK.get(reason, 0) else reason


async def _delete_batch(cli, entity, ids: list) -> int:
    """Delete ids, return how many really vanished - never raises on one bad
    id. A single undeletable message (service notice, too-old pinned) fails a
    whole Telegram batch call, so on error we retry id by id. Basic groups
    return no usable pts count, so when Telegram reports nothing deleted we
    verify against the ids that are still fetchable instead of trusting it."""
    try:
        res = await asyncio.wait_for(
            cli.delete_messages(entity, ids, revoke=True), CONNECT_TIMEOUT * 3)
        got = getattr(res, "pts_count", None)
        if got:
            return got
        live = await asyncio.wait_for(cli.get_messages(entity, ids=ids), CONNECT_TIMEOUT)
        return sum(1 for m in live
                   if m is None or getattr(m, "id", None) is None
                   or type(m).__name__ == "MessageEmpty")
    except Exception:  # noqa: BLE001 - one bad id fails the batch: retry one by one
        n = 0
        for mid in ids:
            try:
                await asyncio.wait_for(
                    cli.delete_messages(entity, [mid], revoke=True), CONNECT_TIMEOUT)
                n += 1
            except Exception as de:  # noqa: BLE001
                # surfaced for diagnosis: channel-authored and service notices
                # refuse deletion even for admins - we need to see which
                log.info("userbot delete id %s refused: %r", mid, de)
        return n


async def _sweep_remaining(cli, entity, min_id: int, keep: set) -> tuple:
    """Delete every message above min_id except keep - the helper's join notice
    and anything posted while the one-shot history wipe ran. Pinned messages
    are unpinned one by one on the way down: unpinAll can fail silently and a
    still-pinned message may refuse deletion, so each pin is cleared with the
    per-message request before its id goes into a delete batch.

    Returns (removed, leftover). The message iteration itself can die half-way
    (a flood error the client cannot sleep off, a dead DC) and leave the older
    half silently behind, so a broken pass resumes from the last seen id a few
    times before giving up. A capped count pass at the end reports what is
    genuinely still there - posts forwarded from the linked channel and service
    notices are refused by Telegram no matter the rights."""
    from telethon import functions
    removed = 0
    batch = []
    seen = set()
    last = 0
    resumes = 0
    while True:
        try:
            async for m in cli.iter_messages(entity, min_id=min_id, offset_id=last):
                if m.id in keep or m.id in seen:
                    continue
                seen.add(m.id)
                last = m.id
                if getattr(m, "pinned", False):
                    try:
                        await asyncio.wait_for(cli(functions.messages.UpdatePinnedMessageRequest(
                            peer=entity, id=m.id, unpin=True)), CONNECT_TIMEOUT)
                    except Exception:  # noqa: BLE001 - no pin right: try deleting anyway
                        pass
                batch.append(m.id)
                if len(batch) >= 100:
                    removed += await _delete_batch(cli, entity, batch)
                    batch = []
            break
        except Exception as ie:  # noqa: BLE001
            resumes += 1
            log.info("userbot sweep iteration stopped early (%r); resume %s from id %s",
                     ie, resumes, last)
            if resumes > 3 or not last:
                break
            await asyncio.sleep(2)
    if batch:
        removed += await _delete_batch(cli, entity, batch)
    leftover = 0
    try:
        async for m in cli.iter_messages(entity, limit=200):
            if m.id in keep:
                continue
            leftover += 1
    except Exception:  # noqa: BLE001 - count is best-effort
        pass
    return removed, leftover


async def _wipe_chat_now(chat_id: int, progress=None, keep_ids=None) -> dict:
    reason = "no_helper"
    candidate = None  # connectable helper - the bot can invite it or promote it
    keep = set(keep_ids or ())
    keep_floor = min(keep) - 1 if keep else 0
    for row in _work_rows():
        lock = _account_lock(row["id"])
        try:
            await asyncio.wait_for(lock.acquire(), LOCK_WAIT)
        except TimeoutError:
            # another op is holding this account - skip it instead of
            # freezing the whole wipe on one stuck helper
            reason = _reason_rank(reason, "busy")
            continue
        try:
            cli = await _connect(row["id"])
            if cli is None:
                reason = _reason_rank(reason, "offline")
                continue
            try:
                entity = await asyncio.wait_for(cli.get_entity(chat_id), CONNECT_TIMEOUT)
            except Exception:
                reason = _reason_rank(reason, "not_member")
                if candidate is None and row["user_id"]:
                    candidate = (row["id"], row["user_id"])
                continue
            from telethon import functions
            from telethon.tl import types
            me = None
            try:
                me = await asyncio.wait_for(cli.get_me(), CONNECT_TIMEOUT)
            except Exception:  # noqa: BLE001
                pass
            if not await _can_delete_all(cli, entity, me=me):
                reason = _reason_rank(reason, "not_admin")
                if candidate is None and row["user_id"]:
                    candidate = (row["id"], row["user_id"])
                continue
            removed = 0
            processed = 0
            try:
                # A pinned message stays pinned after "everything" is wiped - it
                # refuses deletion while pinned and the pin bar survives on top of
                # an empty chat. Clear every pin first so the sweep can take it.
                try:
                    await asyncio.wait_for(
                        cli(functions.messages.UnpinAllMessagesRequest(peer=entity)), 30)
                except Exception as ue:  # noqa: BLE001 - no pin right or nothing pinned
                    log.info("userbot unpin-all failed (%r); the sweep unpins as it goes", ue)
                # channels/supergroups: one-shot history wipe (admin right required).
                # max_id stops just under the kept message, then the tail above it
                # (join notices, posts that landed during the wipe) is swept too.
                if isinstance(entity, types.Channel):
                    try:
                        await asyncio.wait_for(
                            cli(functions.channels.DeleteHistoryRequest(
                                channel=entity, max_id=keep_floor)), 60)
                        # verify the full range: DeleteHistory can leave
                        # stragglers behind (formerly pinned ones, posts that
                        # landed mid-wipe) - sweep whatever is left except keep
                        _sw, left = await _sweep_remaining(cli, entity, 0, keep)
                        _save_session(cli, row["id"])
                        if progress:
                            await progress(-1, -1)
                        return {"wiped": True, "accountId": row["id"],
                                "userId": row["user_id"], "removed": -1,
                                "leftover": left}
                    except Exception as e:  # noqa: BLE001
                        if _auth_dead(e):
                            _mark_revoked(row["id"])
                            return {"wiped": False, "reason": "offline"}
                        log.info("userbot DeleteHistory failed (%s), falling back to sweep", e)
                # basic groups (or fallback): paced sweep of every message id.
                # pacing is deliberately gentle + jittered - a fresh account bulk-deleting
                # fast is exactly what Telegram anti-abuse flags and logs out. Extra
                # passes catch messages that arrived while an earlier pass was running
                # and the helper's own join notice, so nothing visible is left behind.
                scanned = 0
                for _pass in range(4):
                    found = deleted_pass = 0
                    batch = []
                    async for m in cli.iter_messages(entity):
                        if m.id in keep:
                            continue
                        found += 1
                        batch.append(m.id)
                        if len(batch) >= 100:
                            deleted_pass += await _delete_batch(cli, entity, batch)
                            scanned += len(batch)
                            processed += len(batch)
                            batch = []
                            if progress:
                                await progress(scanned, removed + deleted_pass)
                            await asyncio.sleep(2.0 + _secrets.randbelow(20) / 10.0)  # 2.0-3.9s
                    if batch:
                        deleted_pass += await _delete_batch(cli, entity, batch)
                        scanned += len(batch)
                        processed += len(batch)
                        if progress:
                            await progress(scanned, removed + deleted_pass)
                    removed += deleted_pass
                    if found == 0 or deleted_pass == 0:
                        break
                    await asyncio.sleep(1.0)  # let stragglers land before the next pass
                if processed > 0 and removed == 0:
                    # Telegram accepted the calls but deleted nothing: the rank is not enough.
                    reason = _reason_rank(reason, "not_admin")
                    if candidate is None and row["user_id"]:
                        candidate = (row["id"], row["user_id"])
                    continue
                left = 0
                try:
                    async for m in cli.iter_messages(entity, limit=200):
                        if m.id not in keep:
                            left += 1
                except Exception:  # noqa: BLE001 - count is best-effort
                    pass
                _save_session(cli, row["id"])
                return {"wiped": True, "accountId": row["id"],
                        "userId": row["user_id"], "removed": removed,
                        "leftover": left}
            except Exception as e:  # noqa: BLE001
                if _auth_dead(e):
                    _mark_revoked(row["id"])
                    return {"wiped": False, "reason": "offline"}
                reason = _reason_rank(reason, "error")
                log.warning("userbot sweep failed: %s", e)
                continue
        finally:
            lock.release()
    out = {"wiped": False, "reason": reason}
    if candidate:
        out["accountId"], out["userId"] = candidate
    return out


async def _fetch_participants(cli, entity, limit: int):
    """(users, total) fast member pull: one request for basic groups, parallel
    200-sized segments for channels - serial iteration was the slow part."""
    from telethon import functions
    from telethon.tl import types
    if isinstance(entity, types.Chat):  # basic groups fit in one response
        full = await asyncio.wait_for(
            cli(functions.messages.GetFullChatRequest(entity.id)), CONNECT_TIMEOUT)
        parts = getattr(getattr(full, "full_chat", None), "participants", None)
        return list(getattr(full, "users", [])), len(getattr(parts, "participants", []) or []) or None
    total = None
    try:
        full = await asyncio.wait_for(
            cli(functions.channels.GetFullChannelRequest(channel=entity)), CONNECT_TIMEOUT)
        total = getattr(full.full_chat, "participants_count", None)
    except Exception:  # noqa: BLE001 - count is best-effort, the pull below still works
        pass
    want = limit if not total else min(limit, total)
    sem = asyncio.Semaphore(6)

    async def _seg(offset):
        async with sem:
            # a request can stall on a dead mtproto link - bound it so the op
            # lock and heavy-op slot are never held forever
            res = await asyncio.wait_for(cli(functions.channels.GetParticipantsRequest(
                entity, types.ChannelParticipantsSearch(""), offset=offset, limit=200, hash=0)),
                CONNECT_TIMEOUT * 3)
            return getattr(res, "users", [])

    pages = await asyncio.gather(*(_seg(o) for o in range(0, want, 200)))
    seen, users = set(), []
    for page in pages:
        for u in page:
            if u.id not in seen:
                seen.add(u.id)
                users.append(u)
    return users, total


async def member_roster(chat_id: int, limit: int = MAX_ROSTER) -> dict:
    """The real member list a bot can never get: {"members": [...]|None, "reason": str}.
    Capped and time-boxed so tag-all never stalls the bot on huge chats."""
    limit = min(int(limit or MAX_ROSTER), MAX_ROSTER)
    reason = "no_helper"
    candidate = None  # member helper lacking admin rights - the bot can promote it
    for row in _work_rows():
        try:
            async with _account_lock_try(row["id"]), _ops:
                cli = await _connect(row["id"])
                if cli is None:
                    reason = _reason_rank(reason, "offline")
                    continue
                try:
                    entity = await asyncio.wait_for(cli.get_entity(chat_id), CONNECT_TIMEOUT)
                except Exception:  # noqa: BLE001
                    reason = _reason_rank(reason, "not_member")
                    if candidate is None and row["user_id"]:
                        candidate = (row["id"], row["user_id"])
                    continue
                users, total = await _fetch_participants(cli, entity, limit)
                out = []
                for u in users:
                    if getattr(u, "bot", False):
                        continue
                    first = getattr(u, "first_name", None) or ""
                    last = getattr(u, "last_name", None) or ""
                    uname = getattr(u, "username", None) or None
                    name = (first + " " + last).strip() or (uname or "")
                    if not name:
                        continue  # deleted/empty account - a bare "member" mention is noise
                    out.append({"id": u.id, "name": name, "username": uname})
                # capped pull, or a non-admin roster far short of the real count
                partial = len(out) >= limit or bool(total and len(out) < total * 0.8)
                _save_session(cli, row["id"])
            return {"members": out, "reason": None, "partial": partial,
                    "accountId": row["id"], "userId": row["user_id"] or None}
        except Exception as e:  # noqa: BLE001
            if _auth_dead(e):
                _mark_revoked(row["id"])
                return {"members": None, "reason": "offline"}
            if type(e).__name__ == "ChatAdminRequiredError":
                reason = _reason_rank(reason, "not_admin")
                if candidate is None and row["user_id"]:
                    candidate = (row["id"], row["user_id"])
            else:
                reason = _reason_rank(reason, "error")
            continue
    out = {"members": None, "reason": reason}
    if candidate:
        out["accountId"], out["userId"] = candidate
    return out


async def tag_roster(bot, chat_id: int, limit: int = MAX_ROSTER) -> dict:
    """The real member list for @all - the same borrow cycle the wipe uses, but
    WITHOUT kicking the helper back out: a helper that stays is what makes the
    next tag instant, and join/promote/kick churn on every tag is exactly the
    traffic that flags userbot sessions (and burns admin-change rate limits).
    Tries every helper account until one yields the roster.
    {"members": [...]|None, "reason": str, "partial": bool, "promoted": bool}"""
    limit = min(int(limit or MAX_ROSTER), MAX_ROSTER)
    total = None
    username = None
    try:
        total = await bot.get_chat_member_count(chat_id)
    except Exception:  # noqa: BLE001 - count is best-effort, the pull still works
        pass
    try:
        username = getattr(await bot.get_chat(chat_id), "username", None) or None
    except Exception:  # noqa: BLE001 - private groups simply have none
        pass
    reason = "no_helper"
    for row in _work_rows():
        try:
            try:
                await asyncio.wait_for(_ops.acquire(), OPS_WAIT)
            except TimeoutError:
                # a wipe monopolises the heavy-op slots for hours; report it
                # instead of freezing the @all in silence forever
                return {"members": None, "reason": "busy"}
            try:
                invited = False
                async with _account_lock_try(row["id"]):
                    cli = await _connect(row["id"])
                    entity = None
                    if cli is not None:
                        try:
                            entity = await asyncio.wait_for(
                                cli.get_entity(chat_id), CONNECT_TIMEOUT)
                        except Exception:  # noqa: BLE001 - not resolvable
                            pass
                if cli is None:
                    reason = _reason_rank(reason, "offline")
                    continue

                async def _join():
                    """Pull the helper in. First through a bot-minted one-use
                    link; when the bot cannot mint links, a public group needs
                    no invite at all - the helper just walks in by username.
                    ImportChatInvite is idempotent, so both paths are safe even
                    when membership is unclear."""
                    try:
                        link = await bot.create_chat_invite_link(
                            chat_id, member_limit=1, name="Engganyo Helper")
                    except Exception:  # noqa: BLE001 - no invite right on the bot
                        if username:
                            return await join_public(row["id"], username)
                        raise
                    return await join_chat(row["id"], link.invite_link)

                async def _fetch():
                    """(users, total) or (None, None) on ANY refusal - never raises."""
                    try:
                        return await _fetch_participants(cli, entity, limit)
                    except Exception as e:  # noqa: BLE001
                        if _auth_dead(e):
                            raise
                        return None, None

                if entity is None:
                    if await _helper_present(bot, chat_id, except_users={row["user_id"]}):
                        # another helper already covers this chat - inviting a
                        # second one would just be kicked back out again
                        continue
                    try:
                        ok = await asyncio.wait_for(_join(), CONNECT_TIMEOUT + LOCK_WAIT)
                    except Exception as e:  # noqa: BLE001
                        reason = _reason_rank(
                            reason, "no_invite" if "right" in str(e).lower() else "not_member")
                        continue
                    if not ok:
                        reason = _reason_rank(reason, "not_member")
                        continue
                    invited = True
                    async with _account_lock_try(row["id"]):
                        try:
                            await asyncio.sleep(0.5)  # let the join land before resolving
                            entity = await asyncio.wait_for(
                                cli.get_entity(chat_id), CONNECT_TIMEOUT)
                        except Exception:  # noqa: BLE001
                            entity = None
                    if entity is None:
                        reason = _reason_rank(reason, "not_member")
                        continue

                async with _account_lock_try(row["id"]):
                    users, t = await _fetch()
                if not total and t:
                    total = t
                if users is None and not invited:
                    # The entity resolved but the read was refused: the account may
                    # have been kicked earlier (Telethon's cache still resolves it)
                    # or the member list is hidden. Pull it in for real and retry -
                    # unless another helper already covers this chat.
                    if await _helper_present(bot, chat_id, except_users={row["user_id"]}):
                        reason = _reason_rank(reason, "not_member")
                        continue
                    try:
                        joined = await asyncio.wait_for(_join(), CONNECT_TIMEOUT + LOCK_WAIT)
                    except Exception:  # noqa: BLE001
                        joined = False
                    if joined:
                        invited = True
                        await asyncio.sleep(0.5)
                        async with _account_lock_try(row["id"]):
                            users, t = await _fetch()
                            if not total and t:
                                total = t
                # short roster (or outright refused): a non-admin member often
                # only sees a slice - the bot hands it the admin rights it needs
                short = users is None or len(users) >= limit or bool(
                    total and len(users) < total * 0.8)
                promoted, blocked = False, None
                # Even on a good pull the helper should end up promoted: a
                # privileged helper has no limits now and is ready for the next
                # wipe without another promote round. Basic groups have no admin
                # ranks - a plain member there already reads and deletes all.
                needs_promo = short
                if not needs_promo and row["user_id"]:
                    from telethon.tl import types as _tlt
                    if not isinstance(entity, _tlt.Chat):
                        try:
                            mm = await bot.get_chat_member(chat_id, row["user_id"])
                            needs_promo = getattr(mm, "status", "") not in (
                                "administrator", "creator")
                        except Exception:  # noqa: BLE001 - status check is best-effort
                            pass
                if needs_promo and row["user_id"]:
                    promo = await promote_in_chat(bot, chat_id, row["user_id"])
                    if promo is True:
                        promoted = True
                        if short:
                            for _ in range(3):  # rights take a moment to propagate
                                await asyncio.sleep(1.2)
                                async with _account_lock_try(row["id"]):
                                    users, t = await _fetch()
                                if not total and t:
                                    total = t
                                if users is not None:
                                    break
                    elif promo == "no_rights":
                        blocked = "bot_no_rights"
                if users is None:
                    reason = _reason_rank(reason, blocked or "not_admin")
                    continue
                out = [{"id": u.id, "name": (u.first_name or "") or "member",
                        "username": u.username or None}
                       for u in users if not getattr(u, "bot", False)]
                if not out:
                    reason = _reason_rank(reason, "not_admin")
                    continue
                partial = len(out) >= limit or bool(total and len(out) < total * 0.8)
                _save_session(cli, row["id"])
                return {"members": out, "reason": blocked,
                        "partial": partial, "promoted": promoted, "invited": invited,
                        "accountId": row["id"], "userId": row["user_id"] or None}
            finally:
                _ops.release()
        except _Busy:
            # another long op (usually a wipe) owns this account right now;
            # try the next helper instead of freezing the mention-all
            reason = _reason_rank(reason, "busy")
            continue
        except Exception as e:  # noqa: BLE001
            if _auth_dead(e):
                _mark_revoked(row["id"])
                return {"members": None, "reason": "offline"}
            reason = _reason_rank(reason, "error")
            continue
    return {"members": None, "reason": reason}


def _member_present(m) -> bool:
    """ChatMember -> still inside the chat. A muted (restricted) member who is
    still inside counts; kicked/left do not."""
    status = getattr(m, "status", None)
    if status in ("member", "administrator", "creator", "owner"):
        return True
    return status == "restricted" and bool(getattr(m, "is_member", False))


async def _helper_present(bot, chat_id: int, except_users: set | None = None) -> bool:
    """True when a Helper account outside `except_users` is already inside this
    chat. One helper per group is enough - ops must not pull a second account
    in where one already covers the chat."""
    skip = except_users or set()
    for uid in _helper_user_ids():
        if uid in skip:
            continue
        try:
            m = await bot.get_chat_member(chat_id, uid)
        except Exception:  # noqa: BLE001 - unreachable user/chat: not present
            continue
        if _member_present(m):
            return True
    return False


async def join_chat(account_id: int, invite_link: str) -> bool:
    """Join a chat through a one-use invite link the bot just minted - the helper
    adds itself, nobody has to invite it by hand."""
    try:
        cli = await _connect(account_id)
        if cli is None:
            return False
        from telethon import functions
        token = invite_link.rstrip("/").rsplit("/", 1)[-1].lstrip("+")
        async with _account_lock(account_id):
            try:
                await asyncio.wait_for(cli(functions.messages.ImportChatInviteRequest(token)),
                                       CONNECT_TIMEOUT)
            except Exception as e:  # noqa: BLE001
                if type(e).__name__ != "UserAlreadyParticipantError":
                    raise
        _save_session(cli, account_id)
        return True
    except Exception as e:  # noqa: BLE001
        log.info("helper join via invite failed: %s", e)
        return False


async def join_public(account_id: int, username: str) -> bool:
    """Join a public group by its @username - no invite link and no bot
    rights needed, which is exactly the old-group case: the bot cannot mint
    links there but a public door is open to everyone."""
    try:
        cli = await _connect(account_id)
        if cli is None:
            return False
        from telethon import functions
        async with _account_lock(account_id):
            try:
                await asyncio.wait_for(
                    cli(functions.channels.JoinChannelRequest(username)), CONNECT_TIMEOUT)
            except Exception as e:  # noqa: BLE001
                if type(e).__name__ != "UserAlreadyParticipantError":
                    raise
        _save_session(cli, account_id)
        return True
    except Exception as e:  # noqa: BLE001
        log.info("helper join public %s failed: %s", username, e)
        return False


_ADMIN_RIGHT_FIELDS = (
    "is_anonymous", "can_manage_chat", "can_post_messages", "can_edit_messages",
    "can_delete_messages", "can_manage_video_chats", "can_restrict_members",
    "can_promote_members", "can_change_info", "can_invite_users",
    "can_pin_messages", "can_manage_topics", "can_post_stories",
    "can_edit_stories", "can_delete_stories", "can_manage_direct_messages",
    "can_manage_tags",
)


async def kick_from_chat(bot, chat_id: int, user_id: int) -> bool:
    """Remove a borrowed helper from the chat after an op: ban + unban, the
    classic kick that leaves no ban and no lingering member record. The bot
    performs it, so the helper account itself never sends join/leave traffic."""
    try:
        await bot.ban_chat_member(chat_id, int(user_id))
        await bot.unban_chat_member(chat_id, int(user_id), only_if_banned=True)
        return True
    except Exception as e:  # noqa: BLE001
        log.info("helper kick in %s failed: %s", chat_id, e)
        return False


async def promote_in_chat(bot, chat_id: int, user_id: int):
    """Give a Helper account the same admin rights the bot itself holds in
    this chat - Telegram only lets a promoter hand out rights it has, so
    mirroring the bot's own set always works when the bot can add admins.
    Returns True on success, "no_rights" when the bot itself lacks the
    Add admins right (the one failure the owner fixes in group settings),
    False on every other error."""
    try:
        me = await bot.get_chat_member(chat_id, bot.id)
        if getattr(me, "status", "") == "administrator":
            if getattr(me, "can_promote_members", False) is not True:
                log.info("helper promote in %s skipped: bot lacks Add admins", chat_id)
                return "no_rights"
            rights = {f: getattr(me, f) for f in _ADMIN_RIGHT_FIELDS
                      if getattr(me, f, None) is not None}
        else:  # creator (or an unknown status) - grant the full menu
            rights = {f: True for f in _ADMIN_RIGHT_FIELDS if f != "is_anonymous"}
            rights["is_anonymous"] = bool(getattr(me, "is_anonymous", False))
        promoted = await bot.promote_chat_member(chat_id, int(user_id), **rights)
        # Validate what Telegram actually granted - a partial promotion still
        # helps (delete work needs only Delete messages), but the gap is
        # logged so the owner sees which rights did not take.
        if promoted is not None:
            missing = [label for f, label in _RIGHT_LABELS.items()
                       if getattr(promoted, f, None) is False]
            if missing:
                log.info("helper promote in %s: missing rights %s", chat_id, ", ".join(missing))
        return True
    except Exception as e:  # noqa: BLE001 - basic groups and missing rights land here
        log.info("helper promote in %s failed: %s", chat_id, e)
        if "enough rights" in str(e).lower() or "promote" in str(e).lower():
            return "no_rights"
        return False


_RIGHT_LABELS = {
    "can_manage_video_chats": "Manage video chats", "can_promote_members": "Add admins",
    "can_change_info": "Change info", "can_delete_messages": "Delete messages",
    "can_restrict_members": "Ban users", "can_invite_users": "Invite users",
    "can_pin_messages": "Pin messages", "can_manage_chat": "Manage chat",
}


async def bot_missing_rights(bot, chat_id: int) -> list[str]:
    """Admin rights the bot itself lacks here. A Helper can only be promoted
    with rights the promoting bot holds, so each one listed is also missing
    from the Helper until the owner grants it to the bot."""
    try:
        me = await bot.get_chat_member(chat_id, bot.id)
    except Exception:  # noqa: BLE001
        return []
    if getattr(me, "status", "") != "administrator":
        return []
    return [label for f, label in _RIGHT_LABELS.items() if getattr(me, f, None) is False]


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


_helper_uid_cache = {"at": 0.0, "ids": set()}


def _helper_user_ids() -> set:
    """Telegram ids of every linked Helper account (cached - joins/leaves are
    hot but the account set rarely changes)."""
    c = _helper_uid_cache
    if time.time() - c["at"] < 30:
        return c["ids"]
    try:
        _table()
        c["ids"] = {r["user_id"] for r in database.get().q(
            "SELECT user_id FROM userbot_accounts WHERE user_id IS NOT NULL") if r["user_id"]}
        c["at"] = time.time()
    except Exception:  # noqa: BLE001
        pass
    return c["ids"]


def _voice_owner(chat_id: int) -> int | None:
    """Telegram uid of the Helper owning this chat's live/pending voice call.
    While it plays, that exact account must stay inside the chat - kicking it
    kills the music, and kicking the newcomer it needs would do the same."""
    try:
        from . import voice
        return voice.call_owner_uid(chat_id)
    except Exception:  # noqa: BLE001
        return None


async def _on_helper_service_msg(update, ctx) -> None:
    """Delete join/leave service messages involving Helper accounts - the
    invite -> promote -> kick lifecycle must not litter the chat with
    'joined via link' or 'was removed' notices. One helper per group is
    enough: when a second Helper account turns up in a chat another helper
    already covers (like a second family bot stepping aside), the newcomer
    is removed the same way the borrow cycle ends - ban+unban, no ban stays."""
    msg = update.effective_message
    if msg is None:
        return
    helpers = _helper_user_ids()
    new_helpers = sorted(u.id for u in (msg.new_chat_members or ()) if u.id in helpers)
    seen = set(new_helpers)
    if msg.left_chat_member:
        seen.add(msg.left_chat_member.id)
    if not seen or not (helpers & seen):
        return
    try:
        await msg.delete()
    except Exception:  # noqa: BLE001 - best effort; the wipe sweep is the backstop
        pass
    if not new_helpers or ctx is None or getattr(ctx, "bot", None) is None:
        return
    inside = set(new_helpers)
    for uid in helpers - inside:
        try:
            m = await ctx.bot.get_chat_member(msg.chat_id, uid)
        except Exception:  # noqa: BLE001 - unreachable user/chat: not present
            continue
        if _member_present(m):
            inside.add(uid)
    owner = _voice_owner(msg.chat_id)
    keep = owner if owner in inside else min(inside)
    for hid in inside:
        if hid == keep:
            continue
        try:
            await kick_from_chat(ctx.bot, msg.chat_id, hid)
        except Exception:  # noqa: BLE001 - a missed kick only delays the dedupe
            log.info("helper dedupe kick failed in %s for %s", msg.chat_id, hid)


# ------------------------------------------------------------------ stray-chat sweep

HELPER_SWEEP_INTERVAL_S = 900  # helpers must not linger in chats nobody sent them to


async def helper_sweep_job(ctx=None) -> None:
    """Helpers live inside managed chats only. A stranger who finds a Helper
    account can force-add it to a random group; sitting inside spam/scam
    groups is one of the quiet ways accounts collect restrictions, so every
    sweep drops every chat this bot family does not run. Two phases:
    helper-side (each session leaves its stray dialogs) then bot-side (kick
    extra helpers doubled up inside a managed chat - the service-message
    dedupe only sees fresh joins, this catches leftovers)."""
    try:
        managed = {r["chat_id"] for r in database.get().q(
            "SELECT chat_id FROM chats WHERE active=1")}
    except Exception:  # noqa: BLE001 - without the roster nothing is safe to drop
        return
    for row in _operable_rows():
        try:
            async with _account_lock_try(row["id"]):
                cli = await _connect(row["id"])
                if cli is None:
                    continue
                try:
                    async for dg in cli.iter_dialogs():
                        if not (getattr(dg, "is_group", False) or getattr(dg, "is_channel", False)):
                            continue
                        if dg.id in managed:
                            continue
                        try:
                            await cli.delete_dialog(dg.entity)
                            log.info("helper %s left stray chat %s (%s)",
                                     row["id"], dg.id, getattr(dg, "name", ""))
                        except Exception as le:  # noqa: BLE001 - retry next sweep
                            log.info("helper %s could not leave %s: %s", row["id"], dg.id, le)
                except Exception as e:  # noqa: BLE001 - dialogs listing failed
                    log.info("helper %s dialog sweep failed: %s", row["id"], e)
        except _Busy:
            continue
        except Exception as e:  # noqa: BLE001
            log.info("helper %s sweep failed: %s", row["id"], e)
    bot = getattr(ctx, "bot", None) if ctx is not None else None
    if bot is None:
        return
    helpers = _helper_user_ids()
    for chat_id in managed:
        inside = []
        for uid in helpers:
            try:
                m = await bot.get_chat_member(chat_id, uid)
            except Exception:  # noqa: BLE001 - user gone or bot not in the chat
                continue
            if _member_present(m):
                inside.append(uid)
        inside = sorted(inside)
        owner = _voice_owner(chat_id)
        keep = owner if owner in inside else (inside[0] if inside else None)
        for extra in inside:
            if extra == keep:
                continue
            try:
                await kick_from_chat(bot, chat_id, extra)
                log.info("helper dedupe: kicked %s out of %s (already covered)", extra, chat_id)
            except Exception as ke:  # noqa: BLE001
                log.info("helper dedupe kick failed in %s: %s", chat_id, ke)


def register(app):
    """Sweep the join/kick service messages the helper lifecycle leaves."""
    from telegram.ext import MessageHandler
    from telegram.ext import filters as F
    app.add_handler(MessageHandler(
        F.StatusUpdate.NEW_CHAT_MEMBERS | F.StatusUpdate.LEFT_CHAT_MEMBER,
        _on_helper_service_msg), group=-1)
    return None
