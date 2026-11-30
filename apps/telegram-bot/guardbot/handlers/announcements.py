"""Announcement runtime. Announcements are created and managed on the website admin.

The bot only delivers them: Send Now reaches private chats (main bot or clone), and a group sees one right after an
admin used /mentionall (at most once per group per hour). Channels are never announced to.
"""
from __future__ import annotations

import asyncio
import json
import logging

from telegram import Update
from telegram.error import Forbidden, RetryAfter, TelegramError
from telegram.ext import ContextTypes, TypeHandler

from .. import config, database
from ..core.utils import esc, now, send_msgdata

log = logging.getLogger(__name__)
GROUP_COOLDOWN = 3600  # one announcement per group per hour, and only after /mentionall
FAMILY_OK_TTL = 300  # re-check "am I the bot that keeps this chat" at most every 5 min


def _main_bot_id() -> int:
    tid = str(config.BOT_TOKEN or "").split(":", 1)[0]
    return int(tid) if tid.isdigit() else 0


def _family_rank(bot_id: int, main_id: int) -> tuple[int, int]:
    """The main bot always outranks clones; clones rank among themselves by bot_id."""
    return (0, bot_id) if bot_id == main_id else (1, bot_id)


async def family_yield(ctx, chat_id: int) -> bool:
    """One family bot per chat - the main bot keeps it, otherwise the lowest bot_id.

    Returns True when a higher-rank family bot is confirmed present in the chat. Stale
    bot_chats rows (peer left without us noticing) are cleaned up along the way.
    Negative results are cached briefly; positive ones are not, so callers that run
    again on the same update still see the conflict.
    """
    ok = ctx.bot_data.setdefault("fam_ok", {})
    t = now()
    if t - ok.get(chat_id, 0) < FAMILY_OK_TTL:
        return False
    d = database.get()
    main_id = _main_bot_id()
    mine = _family_rank(ctx.bot.id, main_id)
    for r in d.q("SELECT bot_id FROM bot_chats WHERE chat_id=? AND active=1 AND bot_id<>?", (chat_id, ctx.bot.id)):
        if _family_rank(r["bot_id"], main_id) >= mine:
            continue
        try:
            m = await ctx.bot.get_chat_member(chat_id, r["bot_id"])
        except TelegramError:
            m = None
        if m is not None and m.status in ("member", "administrator", "creator"):
            return True
        d.x("UPDATE bot_chats SET active=0 WHERE bot_id=? AND chat_id=?", (r["bot_id"], chat_id))
    ok[chat_id] = t
    return False


async def family_leave(ctx, chat_id: int, quiet: bool = False):
    """Step aside: mark our membership inactive, say why, leave the chat."""
    d = database.get()
    d.x("UPDATE bot_chats SET active=0 WHERE bot_id=? AND chat_id=?", (ctx.bot.id, chat_id))
    ctx.bot_data.setdefault("bot_chats_seen", set()).discard(chat_id)
    if not quiet:
        try:
            from ..lang import tr
            await ctx.bot.send_message(chat_id, tr(chat_id, "JOIN_LEAVE"), parse_mode="HTML")
        except TelegramError:
            pass
    try:
        await ctx.bot.leave_chat(chat_id)
    except TelegramError:
        pass


# ------------------------------------------------------------------ audience tracking
async def track_private(update: Update, ctx: ContextTypes.DEFAULT_TYPE):
    """Every bot (main or clone) remembers its own people (private chats) and its own groups / channels."""
    try:
        chat, user = update.effective_chat, update.effective_user
        d = database.get()
        if chat is not None and chat.type in ("group", "supergroup", "channel"):
            mc = update.my_chat_member
            if mc and mc.new_chat_member.status in ("left", "kicked"):
                d.x("UPDATE bot_chats SET active=0 WHERE bot_id=? AND chat_id=?", (ctx.bot.id, chat.id))
                if not d.one("SELECT 1 FROM bot_chats WHERE chat_id=? AND active=1 LIMIT 1", (chat.id,)):
                    d.set_chat(chat.id, active=0)
                ctx.bot_data.setdefault("bot_chats_seen", set()).discard(chat.id)
                return
            if await family_yield(ctx, chat.id):
                await family_leave(ctx, chat.id, quiet=chat.type == "channel")
                return
            seen = ctx.bot_data.setdefault("bot_chats_seen", set())
            if chat.id not in seen:
                seen.add(chat.id)
                d.ensure_chat(chat.id, chat.title or "", chat.type)
                d.x("UPDATE chats SET bot_id=COALESCE(bot_id,?) WHERE chat_id=?", (ctx.bot.id, chat.id))
                d.x("INSERT INTO bot_chats(bot_id,chat_id,ts,active) VALUES(?,?,?,1) "
                    "ON CONFLICT(bot_id,chat_id) DO UPDATE SET active=1,ts=excluded.ts", (ctx.bot.id, chat.id, now()))
            return
        if chat is None or chat.type != "private" or user is None or user.is_bot:
            return
        cache = ctx.bot_data.setdefault("bot_users_seen", set())
        if user.id in cache:
            return
        cache.add(user.id)
        d.touch_user(user)
        d.x("UPDATE users SET started=1 WHERE user_id=?", (user.id,))  # a private message proves the bot is not blocked
        d.x("INSERT OR IGNORE INTO bot_users(bot_id,user_id,ts) VALUES(?,?,?)", (ctx.bot.id, user.id, now()))
    except Exception as e:  # noqa: BLE001
        log.debug("track: %s", e)


def backfill_chats():
    """Groups and channels the bots were added to before per-bot tracking: from the chats table (bot_id), main bot for the rest."""
    d = database.get()
    d.x("INSERT OR IGNORE INTO bot_chats(bot_id,chat_id,ts) SELECT bot_id, chat_id, added_at FROM chats WHERE bot_id IS NOT NULL AND active=1 AND banned=0")
    main_id = _main_bot_id()
    if main_id:
        d.x("INSERT OR IGNORE INTO bot_chats(bot_id,chat_id,ts) SELECT ?, chat_id, added_at FROM chats WHERE bot_id IS NULL AND active=1 AND banned=0", (main_id,))


def backfill_main(bot_id: int):
    """People who started the main bot before audiences were tracked per bot."""
    d = database.get()
    if d.one("SELECT 1 FROM bot_users WHERE bot_id=? LIMIT 1", (bot_id,)) is None:
        d.x("INSERT OR IGNORE INTO bot_users(bot_id,user_id,ts) SELECT ?, user_id, ? FROM users WHERE started=1 AND is_bot=0", (bot_id, now()))


# ------------------------------------------------------------------ helpers
def _catalog(ctx) -> list[tuple[int, str]]:
    """[(bot id, label)] of the main bot and every active clone."""
    out = [(ctx.bot.id, f"{ctx.bot.first_name} (main)")]
    for r in database.get().q("SELECT bot_id,username FROM clones WHERE active=1 ORDER BY username"):
        out.append((r["bot_id"], "@" + (r["username"] or str(r["bot_id"]))))
    return out


def _bots_of(row, ctx) -> list[int]:
    bots = json.loads(row["bots"] or "[]")
    ids = [b for b, _ in _catalog(ctx)]
    return ids if "all" in bots else [b for b in ids if b in bots]


def _groups_of(row) -> list:
    return json.loads(row["groups"] or "[]")


def _bot_instance(bot_id, ctx):
    if not bot_id or bot_id == ctx.bot.id:
        return ctx.bot
    r = database.get().one("SELECT token FROM clones WHERE bot_id=?", (bot_id,))
    if not r:
        return None
    from . import clones
    app = clones.manager.apps.get(r["token"]) if clones.manager else None
    return app.bot if app else None


def _audience(bot_id: int) -> list[int]:
    """People who wrote to that bot in private and can still be reached (started=1 drops when they block it).
    A clone's owner and the developers have surely started it, so they are always included."""
    d = database.get()
    ids = {r["user_id"] for r in d.q("SELECT b.user_id FROM bot_users b JOIN users u ON u.user_id=b.user_id "
                                   "WHERE b.bot_id=? AND u.started=1", (bot_id,))}
    c = d.one("SELECT owner_id FROM clones WHERE bot_id=?", (bot_id,))
    if c:
        ids.add(c["owner_id"])
        ids.update(config.OWNER_IDS)
    return sorted(i for i in ids if i)


def _all_groups() -> list:
    """Every group the bots are in, with the bots that are in it (first one is the one that posts)."""
    d = database.get()
    out = []
    for g in d.q("SELECT chat_id,title,member_count FROM chats WHERE active=1 AND banned=0 AND type IN ('group','supergroup') ORDER BY lower(title)"):
        bots = [r["bot_id"] for r in d.q("SELECT bot_id FROM bot_chats WHERE chat_id=? AND active=1 ORDER BY ts", (g["chat_id"],))]
        if bots:
            out.append({"chat_id": g["chat_id"], "title": g["title"], "member_count": g["member_count"], "bot_id": bots[0], "bots": bots})
    return out


def _group_targets(row) -> list:
    gs = _groups_of(row)
    allg = _all_groups()
    return allg if "all" in gs else [g for g in allg if g["chat_id"] in gs]


def _channels_of(row) -> list:
    return json.loads(row["channels"] or "[]") if "channels" in row.keys() else []


def _all_channels() -> list:
    """Every channel the bots are in, with the bot that posts."""
    d = database.get()
    out = []
    for g in d.q("SELECT chat_id,title,member_count FROM chats WHERE active=1 AND banned=0 AND type='channel' ORDER BY lower(title)"):
        bots = [r["bot_id"] for r in d.q("SELECT bot_id FROM bot_chats WHERE chat_id=? AND active=1 ORDER BY ts", (g["chat_id"],))]
        if bots:
            out.append({"chat_id": g["chat_id"], "title": g["title"], "member_count": g["member_count"], "bot_id": bots[0], "bots": bots})
    return out


def _channel_targets(row) -> list:
    cs = _channels_of(row)
    allc = _all_channels()
    return allc if "all" in cs else [c for c in allc if c["chat_id"] in cs]


def _users_of(row) -> list:
    return json.loads(row["users"] or "[]") if "users" in row.keys() else []


def _dm_targets(row, ctx) -> dict[int, list[int]]:
    """{bot id: [user ids]} that receive this announcement in private chat.

    A non-empty "users" pick ("botId:userId") narrows delivery to exactly those people (each must really be in
    that bot's audience). Otherwise every person of the selected bots is included.
    """
    picked = _users_of(row)
    if not picked:
        return {b: _audience(b) for b in _bots_of(row, ctx)}
    known = {b for b, _ in _catalog(ctx)}
    audiences: dict[int, set] = {}
    out: dict[int, list[int]] = {}
    for item in picked:
        try:
            b, u = (int(x) for x in str(item).split(":", 1))
        except ValueError:
            continue
        if b not in known:
            continue
        if b not in audiences:
            audiences[b] = set(_audience(b))
        if u in audiences[b]:
            out.setdefault(b, []).append(u)
    return {b: sorted(set(v)) for b, v in out.items()}


def _label(row, ctx) -> str:
    bots = json.loads(row["bots"] or "[]")
    if "all" in bots:
        return "all bots"
    return ", ".join(lbl for b, lbl in _catalog(ctx) if b in bots) or "none"


def _glabel(row) -> str:
    gs = _groups_of(row)
    if "all" in gs:
        return "all groups"
    return f"{len([g for g in gs if g != 'all'])} picked" if gs else "none"


def _payload(data: dict) -> dict:
    """Message data including the dashboard buttons."""
    out = dict(data)
    if data.get("buttons"):
        from .chposts import norm_buttons
        out["text"] = (data.get("text") or "") + "\n" + norm_buttons(data["buttons"])
    return out


# ------------------------------------------------------------------ delivery
async def _deliver(ctx, aid: int, admin_chat: int, *, checkpoint=None, skip=None, pre_counted_ok: int = 0,
                   pre_counted_bad: int = 0):
    """Deliver an announcement to its selected audience.

    checkpoint(key, ok) - optional durable per-target hook; key is one of
    "dm:<bot_id>:<user_id>". Send Now is private-chat only: groups get announcements through /mentionall and
    channels are never posted to.
    skip - targets already attempted by an earlier (crashed) attempt; they are
    not sent again and their recorded outcomes are added back via
    pre_counted_ok/pre_counted_bad so the final counters stay accurate.
    Telegram cannot confirm whether a send in flight during a crash actually
    reached the recipient, so recovery is at-least-once per target, never
    exactly-once.
    """
    d = database.get()
    row = d.one("SELECT * FROM announcements WHERE id=?", (aid,))
    if not row:
        return
    data = _payload(json.loads(row["data"]))
    ok = bad = 0
    lines = []
    names = dict(_catalog(ctx))
    for bid, audience in _dm_targets(row, ctx).items():
        bot = _bot_instance(bid, ctx)
        b_ok = b_bad = 0
        for uid in audience:
            key = f"dm:{bid}:{uid}"
            if skip and key in skip:
                continue
            if bot is None:
                b_bad += 1
                if checkpoint:
                    checkpoint(key, False)
                continue
            sent = False
            try:
                m = await send_msgdata(bot, uid, data, user_id=uid, group_title="", store_chat=0)
                sent = bool(m)
                b_ok, b_bad = (b_ok + 1, b_bad) if m else (b_ok, b_bad + 1)
            except Forbidden:
                b_bad += 1
                d.x("UPDATE users SET started=0 WHERE user_id=?", (uid,))  # they blocked or deleted the bot
            except RetryAfter as e:
                await asyncio.sleep(e.retry_after + 1)
                b_bad += 1
            except TelegramError:
                b_bad += 1
            if checkpoint:
                checkpoint(key, sent)
            await asyncio.sleep(0.05)
        ok, bad = ok + b_ok, bad + b_bad
        lines.append(f"▫️ {esc(names.get(bid, str(bid)))}: ✅ {b_ok} · ❌ {b_bad}")
    d.x("UPDATE announcements SET sent=sent+?, failed=failed+?, dm=1 WHERE id=?",
        (ok + pre_counted_ok, bad + pre_counted_bad, aid))
    try:
        await ctx.bot.send_message(admin_chat, f"📬 <b>Announcement #{aid} sent</b>\n" + "\n".join(lines))
    except TelegramError:
        pass


# ------------------------------------------------------------------ with /mentionall in groups
async def after_mentionall(ctx, chat, reply_to: int | None, thread: int | None = None, source_message_id: int | None = None):
    """Called after an admin's /mentionall. One queued announcement at a time, at most once an hour per group.

    An announcement shows on the first /mentionall after it is created, then repeats every N uses (N = its
    own "every" value, counted per group). Several announcements rotate least-shown-first, so a long queue
    can never flood the chat - the hourly cap already limits it to one post per /mentionall round."""
    d = database.get()
    if not d.get_path(chat.id, "tagall.ann"):
        return  # group announcements are switched off for this group
    if source_message_id:
        message_key = f"annmsg:{chat.id}"
        last_message_id = int(d.kv_get(message_key, 0) or 0)
        if last_message_id >= source_message_id:
            return
        d.kv_set(message_key, source_message_id)
    uses = int(d.kv_get(f"annuse:{chat.id}", 0) or 0) + 1
    d.kv_set(f"annuse:{chat.id}", uses)
    last_key = f"annlast:{chat.id}"
    last_shown = int(d.kv_get(last_key, 0) or 0)
    current = now()
    if current - last_shown < GROUP_COOLDOWN:
        return
    d.kv_set(last_key, current)
    pick = None
    for r in d.q("SELECT * FROM announcements WHERE grp=1 AND active=1 ORDER BY shown ASC, last_at ASC, id ASC"):
        gs = _groups_of(r)
        if not gs or ("all" not in gs and chat.id not in gs):
            continue  # no groups picked means nowhere to show (an empty pick is not "all groups")
        last_use = int(d.kv_get(f"annuse:{chat.id}:a{r['id']}", -1) or -1)
        if last_use >= 0 and uses - last_use < max(1, int(r["every"] or 1)):
            continue  # its own cadence has not come around yet in this group
        pick = r
        break
    if pick is None:
        d.kv_set(last_key, last_shown)
        return
    data = _payload(json.loads(pick["data"]))
    try:
        m = await send_msgdata(ctx.bot, chat.id, data, group_title=chat.title or "", store_chat=chat.id, reply_to=reply_to, thread=thread)
    except TelegramError:
        d.kv_set(last_key, last_shown)
        return
    if m:
        d.x("UPDATE announcements SET shown=shown+1, last_at=? WHERE id=?", (current, pick["id"]))
        d.kv_set(f"annuse:{chat.id}:a{pick['id']}", uses)
    else:
        d.kv_set(last_key, last_shown)


def register(app):
    app.add_handler(TypeHandler(Update, track_private), group=-7)
