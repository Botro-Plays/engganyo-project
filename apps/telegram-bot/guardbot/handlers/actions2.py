"""More settings-menu actions: Warned List, Delete all messages, Personal Commands tabs, time zone, global silence…"""
from __future__ import annotations

import json
import logging
import re
import types
from zoneinfo import ZoneInfo, available_timezones

from telegram import InlineKeyboardButton as B, InlineKeyboardMarkup, Update
from telegram.constants import ParseMode
from telegram.error import RetryAfter, TelegramError
from telegram.ext import CallbackQueryHandler, ContextTypes

from .. import database, userbot
from ..core import perms as P
from ..core import punish as PU
from ..core.registry import action, on_input
from ..core.utils import esc, fmt_dur, mention, now, parse_duration
from ..lang import tr
from .menu import authorize, clear_pending, edit_menu, prompt, send_menu

log = logging.getLogger(__name__)


# ------------------------------------------------------------------ Warns ▸ Warned List
@action("warned_list")
async def act_warned_list(update, ctx, cid, q):
    d = database.get()
    rows = d.q("SELECT user_id, COUNT(*) c FROM warns WHERE chat_id=? AND (until=0 OR until>?) GROUP BY user_id ORDER BY c DESC",
               (cid, now()))
    lines = []
    for r in rows[:60]:
        u = d.user(r["user_id"])
        lines.append(f"• {mention(r['user_id'], (u['first_name'] if u else None) or str(r['user_id']))} - {r['c']}")
    mx = d.settings(cid)["warn"]["max"]
    text = tr(cid, "WARNED_HEAD", max=mx) + "\n" + ("\n".join(lines) or tr(cid, "WARNED_NONE"))
    await q.answer()
    await q.edit_message_text(text, parse_mode=ParseMode.HTML, reply_markup=InlineKeyboardMarkup(
        [[B("🔓 Free all", callback_data=f"wf|{cid}|ask")], [B("🔙 Back", callback_data=f"m|{cid}|warns")]]))


async def warnfree_cb(update: Update, ctx: ContextTypes.DEFAULT_TYPE):
    q = update.callback_query
    _, cid, step = q.data.split("|")
    cid = int(cid)
    if not await authorize(ctx, q.from_user.id, cid):
        return await q.answer(tr(cid, "NO_PERMISSION"), show_alert=True)
    await q.answer()
    if step == "ask":
        return await q.edit_message_text(tr(cid, "WARN_RESET_ASK"), reply_markup=InlineKeyboardMarkup(
            [[B("✅ Confirm", callback_data=f"wf|{cid}|go"), B("❌ Cancel", callback_data=f"wf|{cid}|no")]]))
    if step == "go":
        database.get().x("DELETE FROM warns WHERE chat_id=?", (cid,))
        await PU.log_event(ctx, cid, "❗ All warns reset", "manual")
    return await edit_menu(q, cid, "warns")


# ------------------------------------------------------------------ Deleting Messages ▸ Global Silence / Delete all messages
@action("global_silence")
async def act_global_silence(update, ctx, cid, q):
    d = database.get()
    row = d.chat(cid)
    new = 0 if row and row["silence"] else 1
    d.set_chat(cid, silence=new)
    await q.answer(("🔕 Global silence ON" if new else "🔔 Global silence OFF"), show_alert=True)


@action("delete_all")
async def act_delete_all(update, ctx, cid, q):
    if not await authorize(ctx, q.from_user.id, cid):
        return await q.answer(tr(cid, "NO_PERMISSION"), show_alert=True)
    # Pre-flight checks: tell the admin exactly what will and will not work
    # before the wipe runs - a missing right or an absent Helper surfaces on
    # the confirm dialog, not halfway through a silently partial wipe.
    try:
        me = await ctx.bot.get_chat_member(cid, ctx.bot.id)
        bot_del = me.status == "creator" or \
            (me.status == "administrator" and bool(me.can_delete_messages))
        bot_promote = me.status == "creator" or \
            (me.status == "administrator" and bool(me.can_promote_members))
    except TelegramError:
        bot_del = bot_promote = False
    pf = await userbot.wipe_preflight(cid)
    blockers, warns = set(pf.get("blockers") or []), set(pf.get("warnings") or [])
    helper_path = not (blockers & {"no_helper", "offline", "busy"})
    if not bot_del and not helper_path:
        return await q.answer(tr(cid, "DELETE_ALL_NOPERM"), show_alert=True)
    notes = []
    if not bot_del:
        notes.append(tr(cid, "DELETE_ALL_NOPERM"))
    if "no_helper" in blockers or "offline" in blockers:
        notes.append(tr(cid, "DELETE_ALL_PF_NOHELPER"))
    if "busy" in blockers:
        notes.append(tr(cid, "DELETE_ALL_PF_BUSY"))
    if "helper_not_admin" in warns and not bot_promote:
        notes.append(tr(cid, "DELETE_ALL_PF_NOPROMOTE"))
    if "helper_absent" in warns:
        notes.append(tr(cid, "DELETE_ALL_PF_ABSENT"))
    if "linked_channel" in warns:
        notes.append(tr(cid, "DELETE_ALL_PF_LINKED"))
    await q.answer()
    ask = tr(cid, "DELETE_ALL_ASK")
    if notes:
        ask += "\n" + "\n".join(notes)
    await q.edit_message_text(ask, reply_markup=InlineKeyboardMarkup(
        [[B("✅ Confirm", callback_data=f"da|{cid}|go"), B("❌ Cancel", callback_data=f"da|{cid}|no")]]))


async def deleteall_cb(update: Update, ctx: ContextTypes.DEFAULT_TYPE):
    q = update.callback_query
    _, cid, step = q.data.split("|")
    cid = int(cid)
    if not await authorize(ctx, q.from_user.id, cid):
        return await q.answer(tr(cid, "NO_PERMISSION"), show_alert=True)
    await q.answer()
    from .channels import is_channel
    home = "main" if is_channel(cid) else "delete"
    if step == "go":
        await edit_menu(q, cid, home)
        where, who = q.message.chat.id, q.from_user
        ctx.application.create_task(_wipe_chat(ctx, cid, where, who))
        return
    return await edit_menu(q, cid, home)


async def _wipe_chat(ctx, cid: int, where: int, who):
    """Sweep every message id, NEWEST first so the recent (deletable) messages go first.

    Bots need the Delete messages admin right, and Telegram refuses deletes for old messages and
    service messages - so the sweep stops early after a long run of un-deletable ids instead of
    grinding for hours, and the progress message is edited live.
    """
    import asyncio
    import time as _time
    from .moderation import _can_delete

    d = database.get()
    if not await _can_delete(ctx, cid):
        try:
            await ctx.bot.send_message(where, tr(cid, "DELETE_ALL_NOPERM"))
        except TelegramError:
            pass
        await PU.log_event(ctx, cid, f"🧹 Cleanup refused for {mention(who.id, who.full_name)} - bot lacks delete rights", "delete")
        return
    probe = None
    try:
        probe = await ctx.bot.send_message(cid, "🧹 Cleaning up…")
        top = probe.message_id
    except TelegramError:
        top = max([r["message_id"] for r in d.q("SELECT message_id FROM tracked WHERE chat_id=?", (cid,))] or [0])
        if top < 1:  # channels keep post ids in cposts refs instead of tracked
            for r in d.q("SELECT refs FROM cposts WHERE refs IS NOT NULL AND refs<>''"):
                try:
                    for ch_id, mid in json.loads(r["refs"]):
                        if ch_id == cid:
                            top = max(top, mid)
                except (ValueError, TypeError):
                    continue
    if top < 1:
        try:
            await ctx.bot.send_message(where, tr(cid, "DELETE_ALL_EMPTY"))
        except TelegramError:
            pass
        return
    status = None
    try:
        progress_txt = tr(cid, "DELETE_ALL_PROGRESS", done=0, top=top, n=0)
        if probe is not None and where == cid:  # reuse the probe instead of a second message
            await probe.edit_text(progress_txt)
            status = probe
        else:
            status = await ctx.bot.send_message(where, progress_txt)
    except TelegramError:
        pass

    # Preferred path: an Engganyo Helper userbot account that is admin here can wipe the
    # ENTIRE history, including the >48h messages the Bot API always refuses.
    async def _ub_progress(done: int, removed: int):
        if status:
            try:
                await status.edit_text(tr(cid, "DELETE_ALL_PROGRESS", done=max(done, 0), top=top, n=max(removed, 0)))
            except TelegramError:
                pass
    # keep the progress message only when it sits inside the chat being wiped -
    # a DM status id fed to a channel sweep would (rarely) collide with a real
    # message id and silently spare that one message
    keep_ids = {status.message_id} if status and where == cid else None
    try:
        ub = await userbot.wipe_chat(cid, progress=_ub_progress, keep_ids=keep_ids)
    except Exception as e:  # noqa: BLE001
        log.info("userbot wipe skipped: %s", e)
        ub = None
    helper_borrowed = False  # we pulled the helper in or promoted it for this op
    if ub and not ub.get("wiped") and ub.get("reason") in ("not_member", "not_admin") \
            and ub.get("accountId") and ub.get("userId"):
        ready = ub["reason"] == "not_admin"
        invited = False  # we pulled it in for this op - kick it out again if it cannot help
        if not ready:  # the Helper is not in the chat - invite it in itself, like the cleaner bots do
            try:
                link = await ctx.bot.create_chat_invite_link(cid, member_limit=1, name="Engganyo Helper")
                ready = invited = await userbot.join_chat(ub["accountId"], link.invite_link)
            except Exception as e:  # noqa: BLE001
                log.info("helper invite skipped: %s", e)
        # joined or already a member: promote it in the same pass, then retry once
        promo = await userbot.promote_in_chat(ctx.bot, cid, ub["userId"]) if ready else None
        if promo is True:
            helper_borrowed = True
            P.invalidate_admins(ctx, cid)
            try:
                ub = await userbot.wipe_chat(cid, progress=_ub_progress, keep_ids=keep_ids)
            except Exception as e:  # noqa: BLE001
                log.info("userbot wipe retry skipped: %s", e)
                ub = None
        else:
            if promo == "no_rights":  # the bot cannot hand out admin rights here
                ub["reason"] = "bot_no_rights"
            if invited:  # invited in but unusable - do not leave it lingering as a member
                if await userbot.kick_from_chat(ctx.bot, cid, ub["userId"]):
                    P.invalidate_admins(ctx, cid)
    if ub and ub.get("wiped") and helper_borrowed and ub.get("userId"):
        # job done - the bot kicks the helper back out (ban+unban): nothing
        # lingers and the account itself never sends join/leave traffic
        if await userbot.kick_from_chat(ctx.bot, cid, ub["userId"]):
            P.invalidate_admins(ctx, cid)
    if ub and ub.get("wiped"):
        try:
            d.x("DELETE FROM tracked WHERE chat_id=?", (cid,))
            d.kv_set(f"delete_all:{cid}", now())
            total_txt = tr(cid, "DELETE_ALL_UBDONE") if ub.get("removed", 0) < 0 else \
                tr(cid, "DELETE_ALL_UBDONE_N", n=ub["removed"])
            if ub.get("leftover", 0) > 0:
                total_txt += "\n" + tr(cid, "DELETE_ALL_UB_LEFT", n=ub["leftover"])
            await PU.log_event(ctx, cid, f"🗑 Full history wipe by Engganyo Helper (acct {ub['accountId']}) for {mention(who.id, who.full_name)}", "delete")
            delivered = False
            if status:
                try:
                    await status.edit_text(total_txt)
                    delivered = True
                except TelegramError:
                    pass  # the progress message was swept too - post the result fresh
            if not delivered:
                await ctx.bot.send_message(where, total_txt)
        except TelegramError:
            pass
        return

    n, dead, last_edit, err = 0, 0, 0.0, None
    status_id = status.message_id if status else 0
    try:
        for hi in range(top, 0, -100):
            chunk = [mid for mid in range(hi, max(hi - 100, 0), -1) if mid != status_id]
            if not chunk:
                continue
            try:
                await ctx.bot.delete_messages(cid, chunk)
                n += len(chunk)
                dead = 0
            except RetryAfter as e:
                # flood waits on mass deletes can run 30+ minutes - sleeping the
                # whole span freezes the progress and holds the heavy-op slot,
                # so cap the wait and let the per-id path grind through instead
                await asyncio.sleep(min(e.retry_after + 1, 60))
                try:
                    await ctx.bot.delete_messages(cid, chunk)
                    n += len(chunk)
                    dead = 0
                except RetryAfter:
                    dead += len(chunk)
                except TelegramError:
                    dead += len(chunk)
            except TelegramError:
                for mid in chunk:
                    try:
                        await ctx.bot.delete_message(cid, mid)
                        n += 1
                        dead = 0
                    except RetryAfter as e2:
                        await asyncio.sleep(min(e2.retry_after + 1, 60))
                        try:
                            await ctx.bot.delete_message(cid, mid)
                            n += 1
                            dead = 0
                        except TelegramError:
                            dead += 1
                    except TelegramError:
                        dead += 1
            if status and _time.monotonic() - last_edit >= 1.5:
                last_edit = _time.monotonic()
                try:
                    await status.edit_text(tr(cid, "DELETE_ALL_PROGRESS", done=top - max(hi - 100, 0), top=top, n=n))
                except TelegramError:
                    pass
            if dead >= 500:  # the remaining (older) ids are not deletable: stop instead of grinding for hours
                break
    except Exception as e:  # noqa: BLE001 - report, never die silently
        err = e
        log.warning("wipe %s failed: %s", cid, e)
    ub_hint = {  # why the Helper could not wipe the old messages itself
        "not_admin": "DELETE_ALL_UB_NOTADMIN",
        "bot_no_rights": "DELETE_ALL_UB_BOTRIGHTS",
        "not_member": "DELETE_ALL_UB_ABSENT",
        "no_helper": "DELETE_ALL_UB_ABSENT",
        "offline": "DELETE_ALL_UB_OFFLINE",
    }.get((ub or {}).get("reason") if isinstance(ub, dict) else None)
    try:
        d.x("DELETE FROM tracked WHERE chat_id=?", (cid,))
        d.kv_set(f"delete_all:{cid}", now())
        await PU.log_event(ctx, cid, f"🗑 Delete all messages by {mention(who.id, who.full_name)} · {n} removed", "delete")
        done_txt = (tr(cid, "DELETE_ALL_FAILED", err=str(err)[:200]) if err
                    else tr(cid, "DELETE_ALL_DONE", n=n))
        if ub_hint:
            done_txt += "\n" + tr(cid, ub_hint)
        delivered = False
        if status:
            try:
                await status.edit_text(done_txt)
                delivered = True
            except TelegramError:
                pass
        if not delivered:
            await ctx.bot.send_message(where, done_txt)
    except TelegramError:
        pass
    if err:
        raise err


# ------------------------------------------------------------------ Other ▸ Personal Commands (tabs)
def _pc_text(cid: int, kind: str) -> str:
    """The list shown by the List button."""
    d = database.get()
    if kind == "cmds":
        rows = [f"• /{r['name']}" for r in d.q("SELECT name FROM personals WHERE chat_id=? ORDER BY name", (cid,))]
        title, none = "Personal Commands List", "No personal command found"
    elif kind == "replies":
        rows = [f"• {esc(r['trigger'])}" for r in d.q("SELECT trigger FROM replies WHERE chat_id=? ORDER BY trigger", (cid,))]
        title, none = "Personal Replies List", "No personal reply found"
    else:
        rows = [f"• /{r['name']} ➜ {esc(r['cmd'])}" for r in d.q("SELECT name,cmd FROM aliases WHERE chat_id=? ORDER BY name", (cid,))]
        title, none = "Commands Alias List", "No alias found"
    return f"<b>{title}</b>" + chr(10) * 2 + (chr(10).join(rows[:80]) or none)


PC_TITLE = "Personal Commands, Personal Replies, Commands Alias"


def _pc_kb(cid: int, kind: str):
    """Tabs; the active one opens its List / Add·Remove / Delete all rows right under it."""
    from ..button_icons import decorate
    names = {"cmds": "Personal Commands", "replies": "Personal Replies", "alias": "Commands Alias"}
    rows = []
    for k, n in names.items():
        rows.append([B(decorate(f"»  {n}  «" if k == kind else n), callback_data=f"pc|{cid}|{k}")])
        if k == kind:
            rows.append([B(decorate("List"), callback_data=f"pc|{cid}|list|{kind}")])
            rows.append([B(decorate("Add"), callback_data=f"pc|{cid}|how|{kind}"), B(decorate("Remove"), callback_data=f"pc|{cid}|how|{kind}")])
            rows.append([B("🗑 Delete all", callback_data=f"pc|{cid}|del|{kind}")])
    rows.append([B(decorate("Back"), callback_data=f"m|{cid}|other")])
    return InlineKeyboardMarkup(rows)


def _pc_page(cid: int, kind: str):
    return PC_TITLE, _pc_kb(cid, kind)


for _n, _k in (("pc_cmds", "cmds"), ("pc_replies", "replies"), ("pc_alias", "alias")):
    def _mk(k):
        async def h(update, ctx, cid, q):
            await q.answer()
            await q.edit_message_text(PC_TITLE, reply_markup=_pc_kb(cid, k))
        return h
    action(_n)(_mk(_k))


@action("pc_howto")
async def act_pc_howto(update, ctx, cid, q):
    await q.answer(tr(cid, "PC_HOWTO")[:190], show_alert=True)


async def pc_cb(update: Update, ctx: ContextTypes.DEFAULT_TYPE):
    q = update.callback_query
    parts = q.data.split("|")
    cid, op = int(parts[1]), parts[2]
    if not await authorize(ctx, q.from_user.id, cid):
        return await q.answer(tr(cid, "NO_PERMISSION"), show_alert=True)
    d = database.get()
    if op in ("cmds", "replies", "alias"):
        await q.answer()
        return await q.edit_message_text(PC_TITLE, reply_markup=_pc_kb(cid, op))
    kind = parts[3] if len(parts) > 3 else "cmds"
    if op == "how":
        return await q.answer(tr(cid, "PC_HOWTO")[:190], show_alert=True)
    if op == "list":
        await q.answer()
        back = InlineKeyboardMarkup([[B("🔙 Back", callback_data=f"pc|{cid}|{kind}")]])
        return await q.edit_message_text(_pc_text(cid, kind), parse_mode=ParseMode.HTML, reply_markup=back)
    if op == "del":
        tbl = {"cmds": "personals", "replies": "replies", "alias": "aliases"}[kind]
        d.x(f"DELETE FROM {tbl} WHERE chat_id=?", (cid,))
        await q.answer("🗑")
        return await q.edit_message_text(PC_TITLE, reply_markup=_pc_kb(cid, kind))


# ------------------------------------------------------------------ Time zone (Lang ▸ Time Zone ▸ Set)
@action("tz_set")
async def act_tz_set(update, ctx, cid, q):
    await q.answer()
    await prompt(ctx, q, q.message.chat.id, q.from_user.id, cid, "tz", "", tr(cid, "TZ_PROMPT"))


@on_input("tz")
async def in_tz(update, ctx, pend, msg):
    raw = (msg.text or "").strip()
    name = None
    m = re.fullmatch(r"(?:UTC|GMT)?\s*([+-])(\d{1,2})(?::(\d{2}))?", raw, re.I)
    if m:
        name = f"UTC{m.group(1)}{int(m.group(2))}" + (f":{m.group(3)}" if m.group(3) else "")
    elif raw.upper() in ("UTC", "GMT"):
        name = "UTC"
    else:
        zones = available_timezones()
        cand = raw if raw in zones else next((z for z in zones if z.lower() == raw.lower()), None)
        if not cand and "/" not in raw:
            cand = next((z for z in sorted(zones) if z.lower().endswith("/" + raw.lower().replace(" ", "_"))), None)
        if cand:
            try:
                ZoneInfo(cand)
                name = cand
            except Exception:
                name = None
    if not name:
        await msg.reply_text(tr(pend["target"], "TZ_BAD"))
        return True
    database.get().set_chat(pend["target"], tz=name)
    clear_pending(pend["user_id"], pend["chat_id"])
    await msg.reply_text(tr(pend["target"], "TZ_OK", tz=name))
    await send_menu(ctx, msg.chat.id, pend["target"], "tzmenu")
    return True


# ------------------------------------------------------------------ Media ▸ 🔇🕒🚷 duration for mute/ban
@action("media_dur")
async def act_media_dur(update, ctx, cid, q):
    await q.answer()
    await prompt(ctx, q, q.message.chat.id, q.from_user.id, cid, "media_dur", "", tr(cid, "MEDIA_DUR_PROMPT"))


@on_input("media_dur")
async def in_media_dur(update, ctx, pend, msg):
    raw = (msg.text or "").strip()
    secs, _ = parse_duration(raw)
    if secs is None:
        secs = 0 if raw in ("0", "forever") else None
    if secs is None:
        await msg.reply_text("⚠️ I didn't understand that.\nTry: 1 hour · 2d · 0 (forever)")
        return True
    d = database.get()
    s = d.settings(pend["target"])
    n = 0
    for k, p in s["media"].items():
        if p.get("a") in ("mute", "ban"):
            p["t"] = secs
            n += 1
    d.save_settings(pend["target"], s)
    clear_pending(pend["user_id"], pend["chat_id"])
    await msg.reply_text(tr(pend["target"], "MEDIA_DUR_OK", n=n))
    return True


@action("bl_create_info")
async def act_bl_create_info(update, ctx, cid, q):
    await q.answer(tr(cid, "BL_CREATE_INFO")[:190], show_alert=True)


def register(app):
    app.add_handler(CallbackQueryHandler(warnfree_cb, pattern=r"^wf\|"))
    app.add_handler(CallbackQueryHandler(deleteall_cb, pattern=r"^da\|"))
    app.add_handler(CallbackQueryHandler(pc_cb, pattern=r"^pc\|"))
