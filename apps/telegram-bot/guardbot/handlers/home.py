"""Private-chat home: a persistent button keyboard ("Main Menu") plus /menu and /hide."""
from __future__ import annotations

from telegram import InlineKeyboardButton as B, InlineKeyboardMarkup, ReplyKeyboardMarkup, ReplyKeyboardRemove, Update
from telegram.constants import ParseMode
from telegram.ext import ApplicationHandlerStop, ContextTypes, MessageHandler, filters as F

from .. import config, database
from ..core.registry import COMMANDS, command, on_input
from .menu import clear_pending, prompt
from .rk import CUR_BOT  # noqa: F401

BTN_ADD = "🚀 Add Me to a Group"
BTN_GROUPS = "🏘 My Communities"
BTN_GUIDE = "📖 Guide"
BTN_PROFILE = "👤 My Profile"
BTN_LANG = "🌐 Language"
BTN_SUPPORT = "💬 Support"
BTN_CLONES = "🤖 My Bots"
BTN_STUDIO = "🎨 Start Studio"
BTN_JOIN = "🤩 Join Us"
MENU_TITLE = "👇 Main menu"
ALL_BUTTONS = {BTN_STUDIO, BTN_ADD, BTN_GROUPS, BTN_GUIDE, BTN_PROFILE, BTN_LANG, BTN_SUPPORT, BTN_CLONES, BTN_JOIN}

ADMIN_RIGHTS = "change_info+delete_messages+restrict_members+invite_users+pin_messages+manage_topics+promote_members+manage_video_chats+manage_chat+post_stories+edit_stories+delete_stories"
ADD_URL = "https://t.me/{bot}?startgroup=true&admin=" + ADMIN_RIGHTS
ADD_CHANNEL_URL = "https://t.me/{bot}?startchannel=true&admin=" + ADMIN_RIGHTS + "+post_messages+edit_messages"


def _t(label: str) -> str:
    from .. import core_ui
    from ..lang import VIEW_LANG
    return core_ui.translate_label(VIEW_LANG.get(), label)


def _tx(text: str) -> str:
    from .. import core_ui
    from ..lang import VIEW_LANG
    return core_ui.text(VIEW_LANG.get(), text)


def home_keyboard(user_id: int) -> ReplyKeyboardMarkup:
    rows = [[BTN_ADD], [BTN_GROUPS, BTN_GUIDE], [BTN_PROFILE, BTN_LANG], [BTN_SUPPORT, BTN_CLONES], [BTN_JOIN]]
    bid = CUR_BOT.get()
    if bid and database.get().one("SELECT 1 FROM clones WHERE bot_id=? AND (owner_id=? OR ?)", (bid, user_id, 1 if user_id in config.OWNER_IDS else 0)):
        rows.append([BTN_STUDIO])  # the owner of a clone bot designs its welcome here
    rows = [[_t(b) for b in r] for r in rows]
    return ReplyKeyboardMarkup(rows, resize_keyboard=True, is_persistent=True, input_field_placeholder=_tx("Pick an option…"))


async def send_home(ctx, user_id: int):
    from . import rk
    await rk._forget_previous(ctx.bot, user_id, user_id)
    rk.clear(user_id)
    m = await ctx.bot.send_message(user_id, _tx(MENU_TITLE), reply_markup=home_keyboard(user_id))
    rk._save(user_id, user_id, {}, MENU_TITLE, m.message_id)
    await rk.purge(ctx.bot, user_id, m.message_id)  # the Main menu is a clean slate: older messages disappear


def next_steps() -> InlineKeyboardMarkup:
    """Friendly end-of-flow buttons so nobody has to remember what to type."""
    return InlineKeyboardMarkup([[B("🏘 My Communities", callback_data="hm|comm"), B("🏠 Main Menu", callback_data="hm|menu")]])


async def hm_cb(update: Update, ctx: ContextTypes.DEFAULT_TYPE):
    q = update.callback_query
    parts = q.data.split("|")
    op = parts[1]
    await q.answer()
    if op == "menu":
        return await send_home(ctx, q.from_user.id)
    if op == "comm":
        from .menu import private_settings
        page = int(parts[2]) if len(parts) > 2 and parts[2].isdigit() else 0
        return await private_settings(update, ctx, page=page, paging=len(parts) > 2)


async def send_contact(ctx, chat_id: int):
    """Support = the Engganyo.com contact channels (website, email, Telegram)."""
    from .. import config
    # Land on the site with the support chat already open (?chat=open is
    # read by the web ChatWidget on load).
    sep = "&" if "?" in config.SUPPORT_URL else "?"
    support_url = config.SUPPORT_URL + sep + "chat=open" if "chat=" not in config.SUPPORT_URL else config.SUPPORT_URL
    rows = [[B(_t("🌐 Engganyo.com Support"), url=support_url)]]
    if config.SUPPORT_EMAIL:
        rows.append([B(_t("✉️ Email Us"), url="mailto:" + config.SUPPORT_EMAIL)])
    if config.SUPPORT_TELEGRAM:
        rows.append([B(_t("✈️ Telegram Chat"), url="https://t.me/" + config.SUPPORT_TELEGRAM)])
    from . import rk
    await rk._forget_previous(ctx.bot, chat_id, chat_id)
    await ctx.bot.send_message(chat_id, _tx("💬 <b>Support</b>\n<blockquote>Questions, ideas or problems? The Engganyo team is one tap away.</blockquote>"),
                               reply_markup=InlineKeyboardMarkup(rows), disable_web_page_preview=True)


async def join_stats() -> dict:
    """Live platform numbers for the Join Us promo - empty dict when unreachable."""
    from .. import platform_api
    try:
        return await platform_api.get_public_stats() or {}
    except Exception:
        return {}


def _num(v) -> str | None:
    try:
        return f"{int(v):,}"
    except (TypeError, ValueError):
        return None


def site_url() -> str:
    return config.SUPPORT_URL.split("?")[0]  # promo links the homepage, not the chat deep-link


async def send_join_promo(bot, chat_id: int):
    """Group version of the Join Us promo: pitch + live stats + engganyo.com button, in the chat's language."""
    from ..lang import tr
    stats = await join_stats()
    text = tr(chat_id, "JOIN_PROMO")
    if stats:
        text += "\n\n" + tr(chat_id, "JOIN_STATS", users=_num(stats.get("totalUsers")) or "0",
                            tasks=_num(stats.get("totalTaskCompletions")) or "0",
                            countries=_num(stats.get("totalCountries")) or "0")
    me = bot.username or ""
    kb = [[B(tr(chat_id, "JOIN_MENU"), url=f"https://t.me/{me}?start=menu"),
           B(tr(chat_id, "JOIN_SETTINGS"), url=f"https://t.me/{me}?start=cfg{abs(chat_id)}")],
          [B(tr(chat_id, "JOIN_BTN"), url=site_url())]]
    await bot.send_message(chat_id, text, parse_mode="HTML", disable_web_page_preview=True,
                           reply_markup=InlineKeyboardMarkup(kb))


async def send_join_us(ctx, chat_id: int):
    """Join Us promo: short pitch + live platform stats + engganyo.com link."""
    stats = await join_stats()
    lines = []
    for emoji, label, value in (("👥", "creators", stats.get("totalUsers")),
                                ("✅", "tasks done", stats.get("totalTaskCompletions")),
                                ("🌍", "countries", stats.get("totalCountries"))):
        n = _num(value)
        if n is not None:
            lines.append(f"{emoji} <b>{n}</b> {label}")
    stats_block = _tx("\n\n📈 <b>Live right now:</b>\n") + "\n".join(lines) if lines else ""
    rows = [[B(_t("🌐 Join Engganyo"), url=site_url())]]
    from . import rk
    await rk._forget_previous(ctx.bot, chat_id, chat_id)
    await ctx.bot.send_message(
        chat_id,
        _tx("🤩 <b>Join Engganyo!</b>\n"
            "<blockquote>A Social Media Exchange platform where you engage with other creators posts to earn credits. "
            "Use your credits to exchange for likes, follows, shares, and comments on your own posts.</blockquote>")
        + stats_block,
        reply_markup=InlineKeyboardMarkup(rows), disable_web_page_preview=True)


@command("menu", "home", role="👥", desc="Show the main menu buttons", private=False)
async def cmd_menu(update, ctx, args):
    if update.effective_chat.type == "private":
        await send_home(ctx, update.effective_user.id)


@command("hide", role="👥", desc="Hide the menu buttons")
async def cmd_hide(update, ctx, args):
    if update.effective_chat.type == "private":
        await ctx.bot.send_message(update.effective_chat.id, "✅ Buttons hidden. Send /menu to bring them back.",
                                   reply_markup=ReplyKeyboardRemove())


@on_input("home_support")
async def in_support(update, ctx, pend, msg):
    clear_pending(pend["user_id"], pend["chat_id"])
    text = (msg.text or msg.caption or "").strip()
    if not text:
        return False
    await COMMANDS["support"](update, ctx, text)
    return True


async def on_button(update: Update, ctx: ContextTypes.DEFAULT_TYPE):
    msg, user, chat = update.effective_message, update.effective_user, update.effective_chat
    if not msg or not user or chat.type != "private" or not msg.text:
        return
    from .. import core_ui
    label = msg.text.strip()
    if label not in ALL_BUTTONS:
        label = core_ui.english_of(label)  # the same key in the person's own language
    if label not in ALL_BUTTONS:
        return
    clear_pending(user.id, chat.id)
    if label == BTN_ADD:
        link = ADD_URL.format(bot=ctx.bot.username)
        await ctx.bot.send_message(chat.id, _tx('🚀 <b>Add me to a group</b>\n<a href="{link}">Tap here, pick your group, and I will join as admin.</a>\n\n'
                                                "Then come back and press 🏘 <b>My Communities</b>.").replace("{link}", link),
                                   disable_web_page_preview=True)
    elif label == BTN_GROUPS:
        from .menu import private_settings
        await private_settings(update, ctx)
    elif label == BTN_GUIDE:
        from .helpmenu import send_help_home
        await send_help_home(ctx, chat.id)
    elif label == BTN_PROFILE:
        await COMMANDS["me"](update, ctx, "")
    elif label == BTN_LANG:
        await COMMANDS["lang"](update, ctx, "")
    elif label == BTN_SUPPORT:
        await send_contact(ctx, chat.id)
    elif label == BTN_JOIN:
        await send_join_us(ctx, chat.id)
    elif label == BTN_CLONES:
        await COMMANDS["clones"](update, ctx, "")
    elif label == BTN_STUDIO:
        from .studio import is_owner, show
        if is_owner(ctx, user.id):
            from . import rk
            await rk._forget_previous(ctx.bot, chat.id, user.id)
            await show(ctx, None, user.id)
    raise ApplicationHandlerStop


def register(app):
    from telegram.ext import CallbackQueryHandler
    app.add_handler(CallbackQueryHandler(hm_cb, pattern=r"^hm\|"))
    app.add_handler(MessageHandler(F.ChatType.PRIVATE & F.TEXT & ~F.COMMAND & ~F.UpdateType.EDITED_MESSAGE, on_button), group=-4)
