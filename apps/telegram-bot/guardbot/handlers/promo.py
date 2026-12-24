"""Community nudge: a soft "join us" reminder for people using the bot in private.

While a non-member taps buttons or sends commands, the reminder pops up now and then
(first tap always, then at random hours apart). The moment they join the community the
reminder deletes itself: the join update clears it instantly, and every private tap
re-checks membership against a short cache. Clone bots check through the main bot -
it is the family member that sits inside the community chat.
"""
from __future__ import annotations

import logging
import random

from telegram import InlineKeyboardButton as B, InlineKeyboardMarkup, Update
from telegram.error import Forbidden, TelegramError
from telegram.ext import ContextTypes

from .. import config, database
from ..core.utils import now

log = logging.getLogger(__name__)

# per-user membership cache lives in bot_data["promo_mem"]: uid -> (checked_at, state)
CHECK_TTL = {"member": 1800, "nonmember": 45, "unknown": 300, "blocked": 3600}
NOTICE_EVERY = 5 * 3600   # re-reminders stay hours apart
NOTICE_PROB = 0.5         # and still arrive at random, not like clockwork
_MEMBER = ("member", "administrator", "creator", "restricted")


def _tx(text: str) -> str:
    from .. import core_ui
    from ..lang import VIEW_LANG
    return core_ui.text(VIEW_LANG.get(), text)


def _required() -> str:
    return config.PROMO_CHAT


def _ref() -> str:
    want = _required()
    return want if want.startswith("@") or want.lstrip("-").isdigit() else "@" + want


def promo_chat_hit(ctx, chat) -> bool:
    """Is this chat_member update about the promoted community?"""
    want = _required()
    if not want or chat is None:
        return False
    if want.lstrip("-").isdigit():
        return chat.id == int(want)
    if (chat.username or "").lower() == want.lower():
        return True
    return chat.id == ctx.bot_data.get("promo_cid")


async def _membership(ctx, uid: int) -> str:
    """member / nonmember / unknown / blocked - cached so a busy bot never spams getChatMember."""
    mem = ctx.bot_data.setdefault("promo_mem", {})
    t = now()
    hit = mem.get(uid)
    if hit and t - hit[0] < CHECK_TTL.get(hit[1], 60):
        return hit[1]
    want = _required()
    from . import clones
    bot = clones.main_bot() or ctx.bot  # clones ask the main bot - it sits inside the community
    try:
        if "promo_cid" not in ctx.bot_data and not want.lstrip("-").isdigit():
            ctx.bot_data["promo_cid"] = (await bot.get_chat(_ref())).id  # lets join events match private chats too
    except TelegramError:
        ctx.bot_data["promo_cid"] = 0
    try:
        m = await bot.get_chat_member(_ref(), uid)
        state = "member" if m.status in _MEMBER or (m.status == "restricted" and getattr(m, "is_member", False)) \
            else "nonmember"
    except TelegramError:
        state = "unknown"
    mem[uid] = (t, state)
    return state


async def _clear_own(ctx, uid: int):
    """This bot's reminder for the user disappears."""
    d = database.get()
    rec = d.kv_get(f"subnote:{uid}", None) or {}
    mine = rec.pop(str(ctx.bot.id), None)
    if mine is None:
        return
    d.kv_set(f"subnote:{uid}", rec)
    ctx.bot_data.setdefault("promo_pending", set()).discard(uid)
    if mine.get("msg"):
        try:
            await ctx.bot.delete_message(uid, mine["msg"])
        except TelegramError:
            pass


async def joined_community(ctx, uid: int):
    """They just joined the community: every family bot's reminder for them goes away now."""
    d = database.get()
    rec = d.kv_get(f"subnote:{uid}", None)
    if not rec:
        return
    d.kv_set(f"subnote:{uid}", {})
    from . import clones
    for bid, item in rec.items():
        b = ctx.bot if int(bid) == ctx.bot.id else clones.bot_for(int(bid))
        if b and item.get("msg"):
            try:
                await b.delete_message(uid, item["msg"])
            except TelegramError:
                pass
    ctx.bot_data.setdefault("promo_mem", {})[uid] = (now(), "member")
    ctx.bot_data.setdefault("promo_pending", set()).discard(uid)


async def _nudge(update: Update, ctx: ContextTypes.DEFAULT_TYPE):
    uid = update.effective_user.id
    state = await _membership(ctx, uid)
    if state == "member":
        await _clear_own(ctx, uid)
        return
    if state != "nonmember":
        return
    d = database.get()
    t = now()
    rec = d.kv_get(f"subnote:{uid}", None) or {}
    mine = rec.get(str(ctx.bot.id))
    if mine:
        if t - int(mine.get("ts") or 0) < NOTICE_EVERY or random.random() >= NOTICE_PROB:
            return
        if mine.get("msg"):
            try:
                await ctx.bot.delete_message(uid, mine["msg"])
            except TelegramError:
                pass
    name = _required()
    try:
        m = await ctx.bot.send_message(
            uid,
            _tx("📣 <b>Join @{name}</b>\n"
                "<blockquote>Updates, new features and announcements live there.\n"
                "This message removes itself once you join.</blockquote>").replace("{name}", name),
            reply_markup=InlineKeyboardMarkup(
                [[B(_tx("✈️ Join @{name}").replace("{name}", name), url=f"https://t.me/{name}")]]),
            disable_web_page_preview=True)
    except Forbidden:
        ctx.bot_data.setdefault("promo_mem", {})[uid] = (t, "blocked")  # can't DM them: stop trying for a while
        return
    except TelegramError:
        return
    rec[str(ctx.bot.id)] = {"msg": m.message_id, "ts": t}
    d.kv_set(f"subnote:{uid}", rec)
    ctx.bot_data.setdefault("promo_last", {})[uid] = t
    ctx.bot_data.setdefault("promo_pending", set()).add(uid)


async def on_private(update: Update, ctx: ContextTypes.DEFAULT_TYPE):
    """Every private tap refreshes membership state - work is only scheduled when something is due."""
    chat, user = update.effective_chat, update.effective_user
    if not _required() or chat is None or chat.type != "private" or user is None or user.is_bot:
        return
    uid = user.id
    t = now()
    hit = ctx.bot_data.setdefault("promo_mem", {}).get(uid)
    if hit and t - hit[0] < CHECK_TTL.get(hit[1], 60):
        if hit[1] != "nonmember" and (hit[1] != "member" or uid not in ctx.bot_data.setdefault("promo_pending", set())):
            return
        if hit[1] == "nonmember" and t - ctx.bot_data.setdefault("promo_last", {}).get(uid, 0) < NOTICE_EVERY:
            return
    ctx.application.create_task(_nudge(update, ctx))


# on_private is called from app.set_user_lang (the every-update handler): a standalone
# handler group would lose updates to ApplicationHandlerStop raised by earlier groups
# (e.g. the Main menu button handler in group -4).
