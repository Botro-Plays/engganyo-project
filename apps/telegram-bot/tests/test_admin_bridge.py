"""Offline tests for the website admin bridge read-only executor.

Uses a temporary SQLite database and a fake platform API. Proves the bridge
returns the expected panel data while withholding clone tokens, bot tokens,
raw media file ids, database paths, and other secret-shaped material.
"""
import asyncio
import json
import re
import sys
import tempfile
import time
import uuid
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from guardbot import admin_bridge, admin_bridge_announcements, admin_bridge_features, config, database, platform_api
from guardbot.handlers import clones
from guardbot.handlers import announcements as announcement_runtime

PASS = []
FAIL = []


def check(name, cond):
    (PASS if cond else FAIL).append(name)
    print(("ok " if cond else "FAIL ") + name)


def scan(value, path=""):
    if isinstance(value, dict):
        for key, item in value.items():
            lower = str(key).lower()
            if any(part in lower for part in ("token", "secret", "password", "cookie", "session", "file_id", "fileid")):
                yield path + str(key)
            yield from scan(item, path + str(key) + ".")
    elif isinstance(value, list):
        for index, item in enumerate(value):
            yield from scan(item, f"{path}{index}.")
    elif isinstance(value, str):
        if value.count(":") == 1 and value.split(":", 1)[0].isdigit() and len(value.split(":", 1)[1]) > 20:
            yield path + "telegram-token-value"


class FakeBot:
    def __init__(self):
        self.id = 999
        self.first_name = "MainBot"
        self.sent = []
        self.documents = []
        self.left_chats = []
        self.invite_links = []

    async def send_message(self, user_id, text, parse_mode=None, reply_markup=None):
        self.sent.append((user_id, text, parse_mode))

    async def send_document(self, user_id, document, caption=None):
        self.documents.append((user_id, getattr(document, "name", None), caption))

    async def leave_chat(self, chat_id):
        self.left_chats.append(chat_id)
        return True

    async def export_chat_invite_link(self, chat_id):
        self.invite_links.append(chat_id)
        return f"https://t.me/+test{abs(chat_id)}"


class FakeApplication:
    def __init__(self):
        self.tasks = []

    def create_task(self, coroutine):
        task = asyncio.create_task(coroutine)
        self.tasks.append(task)
        return task


class FakeCtx:
    def __init__(self):
        self.bot = FakeBot()
        self.bot_data = {}
        self.application = None


def execute(command_type, params=None, command_id=None, ctx=None):
    return asyncio.run(admin_bridge.execute({"type": command_type, "params": params or {}, "commandId": command_id or uuid.uuid4().hex}, ctx))


with tempfile.TemporaryDirectory() as tmp:
    db_path = str(Path(tmp) / "bot.db")
    database.init(db_path)
    d = database.get()
    now = int(time.time())
    d.x("INSERT INTO users(user_id,first_name,last_name,username,lang,first_seen,last_seen,started,is_bot) VALUES(?,?,?,?,?,?,?,?,?)",
        (101, "Ada", "Lovelace", "ada", "en", now, now, 1, 0))
    d.x("INSERT INTO chats(chat_id,title,type,lang,tz,settings,owner_id,added_at,active,banned,member_count) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
        (-1001, "Main Group", "supergroup", "en", "UTC", "{}", 101, now, 1, 0, 42))
    d.x("INSERT INTO clones(token,bot_id,username,owner_id,active,ts) VALUES(?,?,?,?,?,?)",
        (":".join(("123456", "abcdefghijklmnopqrstuvwxyz")), 202, "CloneBot", 101, 1, now))
    d.x("INSERT INTO bot_users(bot_id,user_id,ts) VALUES(?,?,?)", (202, 101, now))
    d.x("INSERT INTO bot_chats(bot_id,chat_id,ts) VALUES(?,?,?)", (202, -1001, now))
    d.x("INSERT INTO chats(chat_id,title,type,lang,tz,settings,owner_id,added_at,active,banned,member_count) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
        (-2002, "Main Channel", "channel", "en", "UTC", "{}", 101, now, 1, 0, 500))
    d.x("INSERT INTO bot_chats(bot_id,chat_id,ts) VALUES(?,?,?)", (202, -2002, now))
    d.kv_set("start:202", {"on": True, "text": "Welcome %name%", "buttons": "Open|https://example.com", "add": True,
                           "media": {"type": "photo", "file_id": "secret-file-id"}})
    d.x("INSERT INTO announcements(data,bots,dm,grp,active,created,sent,failed,shown,last_at,by_admin,groups,every) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
        (json.dumps({"text": "Hello audience", "media": {"type": "photo", "file_id": "secret-file-id"}}),
         "[202]", 1, 1, 1, now, 7, 2, 3, now, 101, "[-1001]", 2))

    overview = execute("OVERVIEW")
    check("overview counts tracked rows", overview["counts"]["clones"] == 1 and overview["counts"]["botUsers"] == 1)
    check("overview includes developer panel parity counters", all(key in overview["counts"] for key in ("startedUsers", "membersTracked", "messagesToday", "activeWarns", "blockedUsers", "recurringMessages")))
    check("overview has no secret material", not list(scan(overview)))

    clone_listing = execute("CLONES_LIST")
    check("clone inventory returns username", clone_listing["clones"][0]["username"] == "CloneBot")
    check("clone inventory summarizes audience", clone_listing["clones"][0]["userCount"] == 1 and clone_listing["clones"][0]["chatCount"] == 2 and clone_listing["clones"][0]["groupCount"] == 1 and clone_listing["clones"][0]["channelCount"] == 1 and clone_listing["clones"][0]["groupTitles"] == ["Main Group"] and clone_listing["clones"][0]["channelTitles"] == ["Main Channel"])
    check("clone inventory omits token", "token" not in json.dumps(clone_listing).lower())

    users = execute("BOT_USERS_LIST", {"limit": 10})
    check("bot users joins user details", users["users"][0]["username"] == "ada" and users["users"][0]["botLabel"] == "@CloneBot")
    all_users = execute("USERS_LIST", {"limit": 10})
    check("all users list includes audience and group visibility", all_users["users"][0]["userId"] == 101 and all_users["users"][0]["botIds"] == [202] and "activeGroupCount" in all_users["users"][0])
    chats = execute("BOT_CHATS_LIST", {"limit": 10})
    check("bot chats joins group details", chats["chats"][0]["title"] == "Main Group" and chats["chats"][0]["memberCount"] == 42)
    check("bot chats expose channels and bot labels", any(c["type"] == "channel" and c["botLabel"] == "@CloneBot" for c in chats["chats"]))

    starts = execute("START_MESSAGES_LIST")
    check("start studio row is visible", starts["startMessages"][0]["botId"] == 202 and starts["startMessages"][0]["enabled"] is True)
    check("start media is type-only", starts["startMessages"][0]["media"] == {"type": "photo", "hasMedia": True})
    check("start output has no file id", not list(scan(starts)))
    start_detail = execute("START_MESSAGE_GET", {"botId": 202})
    check("start detail exposes editable safe content", start_detail["startMessage"]["text"] == "Welcome %name%" and start_detail["startMessage"]["media"] == {"type": "photo", "hasMedia": True})

    announcements = execute("ANNOUNCEMENTS_LIST", {"limit": 10})
    check("announcement counters are visible", announcements["announcements"][0]["sent"] == 7 and announcements["announcements"][0]["failed"] == 2)
    detail = execute("ANNOUNCEMENT_GET", {"announcementId": announcements["announcements"][0]["id"]})
    check("announcement detail includes safe text", detail["announcement"]["message"]["text"] == "Hello audience")
    check("announcement detail omits media file id", not list(scan(detail)))
    audience = execute("ANNOUNCEMENT_AUDIENCE_GET", {"announcementId": announcements["announcements"][0]["id"]})
    check("audience summarizes clone reach", audience["audience"]["bots"][0]["userCount"] == 1)
    check("audience summarizes selected group", audience["audience"]["groups"][0]["title"] == "Main Group")

    d.x("INSERT INTO tickets(user_id,chat_id,kind,text,status,ts) VALUES(?,?,?,?,?,?)", (101, 101, "support", "help", "open", now))

    groups = execute("GROUPS_LIST", {"limit": 10})
    check("groups list exposes moderation state", any(g["chatId"] == -1001 and g["active"] is True for g in groups["groups"]) and any(g["type"] == "channel" for g in groups["groups"]))
    group_detail = execute("GROUP_GET", {"chatId": -1001})
    check("group detail returns stored metadata", group_detail["group"]["title"] == "Main Group" and group_detail["group"]["memberCount"] == 42)
    exported = execute("GROUPS_EXPORT")
    check("groups export matches telegram panel csv shape", exported["rowCount"] == 2 and "chat_id,title,type,active" in exported["csv"] and "Main Group" in exported["csv"])
    check("groups export escapes spreadsheet formulas", admin_bridge_features._csv_cell("=HYPERLINK()").startswith("'") and admin_bridge_features._csv_cell("Main Group") == "Main Group")
    found_group = execute("GROUP_FIND", {"query": "Main Group"})
    check("group search finds by title", found_group["total"] == 1)
    found_user = execute("USER_FIND", {"query": "@ada"})
    check("user search joins groups and identity", found_user["user"]["username"] == "ada")

    ban = execute("GROUP_BAN", {"chatId": -1001})
    check("group ban mutation is explicit", ban["banned"] is True and d.chat(-1001)["banned"] == 1)
    unban = execute("GROUP_UNBAN", {"chatId": -1001})
    check("group unban mutation is explicit", unban["banned"] is False and d.chat(-1001)["banned"] == 0)
    reset = execute("GROUP_RESET_SETTINGS", {"chatId": -1001})
    check("group reset mutation succeeds", reset["settingsReset"] is True)
    group_ctx = FakeCtx()
    invite = execute("GROUP_INVITE_LINK", {"chatId": -1001}, ctx=group_ctx)
    check("group invite uses telegram runtime", invite["inviteLink"].startswith("https://t.me/") and group_ctx.bot.invite_links == [-1001])
    left = execute("GROUP_LEAVE", {"chatId": -1001}, ctx=group_ctx)
    check("group leave updates runtime and state", left["leftTelegram"] is True and left["active"] is False and group_ctx.bot.left_chats == [-1001] and d.chat(-1001)["active"] == 0)
    d.x("UPDATE chats SET active=1 WHERE chat_id=-1001")

    added = execute("BLOCKLIST_ADD", {"userId": 101, "reason": "test"}, command_id="block-fixed")
    check("blocklist add persists", added["blocked"] is True and d.one("SELECT 1 x FROM global_blocklist WHERE user_id=101")["x"] == 1)
    added_again = execute("BLOCKLIST_ADD", {"userId": 101, "reason": "test"}, command_id="block-fixed")
    check("mutation replay is deduped by command id", added_again.get("reused") is True)
    listed = execute("BLOCKLIST_LIST")
    check("blocklist list shows entry", listed["entries"][0]["userId"] == 101)
    imported = execute("BLOCKLIST_IMPORT", {"userIds": [101, 103]})
    existing = d.one("SELECT reason,until FROM global_blocklist WHERE user_id=101")
    imported_row = d.one("SELECT reason,until FROM global_blocklist WHERE user_id=103")
    check("blocklist import is additive", imported["imported"] == 2 and existing["reason"] == "test" and imported_row["reason"] == "web_import")
    removed = execute("BLOCKLIST_REMOVE", {"userId": 101})
    check("blocklist remove persists", removed["blocked"] is False and d.one("SELECT 1 x FROM global_blocklist WHERE user_id=101") is None)

    wl = execute("WHITELIST_UPDATE", {"entries": ["example.com", "@Trusted", "example.com"]})
    check("whitelist update deduplicates", wl["entries"] == ["example.com", "@Trusted"])
    wl_read = execute("WHITELIST_GET")
    check("whitelist readback matches", wl_read["total"] == 2)
    wl_cleared = execute("WHITELIST_CLEAR")
    check("whitelist clear empties entries", wl_cleared["total"] == 0 and d.kv_get("global_whitelist", None) == [])

    fake_ctx = FakeCtx()
    replied = execute("TICKET_REPLY", {"ticketId": 1, "text": "Use <b>care</b>"}, command_id="ticket-reply-fixed", ctx=fake_ctx)
    check("ticket reply sends through runtime", replied["status"] == "answered" and len(fake_ctx.bot.sent) == 1)
    check("ticket reply escapes html by default", "&lt;b&gt;care&lt;/b&gt;" in fake_ctx.bot.sent[0][1])
    replied_again = execute("TICKET_REPLY", {"ticketId": 1, "text": "Use <b>care</b>"}, command_id="ticket-reply-fixed", ctx=fake_ctx)
    check("ticket reply replay does not send twice", replied_again.get("reused") is True and len(fake_ctx.bot.sent) == 1)
    ticket_detail = execute("TICKET_GET", {"ticketId": 1})
    check("ticket detail exposes stored reply", ticket_detail["ticket"]["reply"] == "Use <b>care</b>" and ticket_detail["ticket"]["status"] == "answered")

    ticket_closed = execute("TICKET_CLOSE", {"ticketId": 1})
    check("ticket close is idempotent shape", ticket_closed["status"] == "closed")
    tickets = execute("TICKETS_LIST", {"status": "closed"})
    check("closed ticket appears in filtered list", tickets["total"] == 1)

    class FakeManager:
        apps = {}

        async def start(self, token):
            return object()
        async def stop(self, token):
            return None
    clones.manager = FakeManager()

    clone_stopped = execute("CLONE_SET_ACTIVE", {"cloneId": 1, "active": False})
    check("clone stop updates explicit state", clone_stopped["active"] is False and d.one("SELECT active x FROM clones WHERE id=1")["x"] == 0)
    clone_started = execute("CLONE_SET_ACTIVE", {"cloneId": 1, "active": True})
    check("clone start updates explicit state", clone_started["active"] is True and d.one("SELECT active x FROM clones WHERE id=1")["x"] == 1)
    d.x("INSERT INTO clones(token,bot_id,username,owner_id,active,ts) VALUES(?,?,?,?,?,?)",
        (":".join(("123457", "abcdefghijklmnopqrstuvwxyz")), 203, "RemoveBot", 101, 1, now))
    clone_removed = execute("CLONE_REMOVE", {"cloneId": 2})
    check("clone remove unregisters row", clone_removed["removed"] is True and d.one("SELECT 1 x FROM clones WHERE id=2") is None)

    admin_added = execute("ADMIN_ADD", {"userId": 101})
    check("admin add persists", admin_added["admin"] is True and d.one("SELECT 1 x FROM bot_admins WHERE user_id=101")["x"] == 1)
    admins = execute("ADMINS_LIST")
    check("admins list includes added admin", admins["admins"][0]["userId"] == 101)
    admin_removed = execute("ADMIN_REMOVE", {"userId": 101})
    check("admin remove persists", admin_removed["admin"] is False and d.one("SELECT 1 x FROM bot_admins WHERE user_id=101") is None)

    system = execute("SYSTEM_STATUS")
    check("system status exposes safe runtime state", "reducedMode" in system["system"] and "ownerCount" in system["system"])
    reduced_on = execute("SYSTEM_SET_REDUCED", {"enabled": True})
    check("reduced mode set explicit on", reduced_on["reducedMode"] is True and d.kv_get("reduced", False) is True)
    reduced_off = execute("SYSTEM_SET_REDUCED", {"enabled": False})
    check("reduced mode set explicit off", reduced_off["reducedMode"] is False and d.kv_get("reduced", False) is False)
    d._settings_cache[-1001] = {"x": 1}
    fake_ctx.bot_data["admin_cache"] = {"x": 1}
    caches = execute("SYSTEM_CLEAR_CACHES", {}, ctx=fake_ctx)
    check("cache clear empties runtime caches", caches["cachesCleared"] is True and not d._settings_cache and "admin_cache" not in fake_ctx.bot_data)

    old_owners, old_db_path = list(config.OWNER_IDS), config.DB_PATH
    try:
        config.OWNER_IDS = [101]
        config.DB_PATH = db_path
        backup = execute("SYSTEM_DB_BACKUP_TO_OWNERS", {}, ctx=fake_ctx)
        check("database backup is delivered only to owners", backup["delivered"] == 1 and len(fake_ctx.bot.documents) == 1 and fake_ctx.bot.documents[0][0] == 101)
    finally:
        config.OWNER_IDS = old_owners
        config.DB_PATH = old_db_path

    audit_rows = execute("AUDIT_LIST", {"limit": 5, "offset": 0})
    check("mutations write local audit rows", len(audit_rows["entries"]) > 0)
    check("audit list supports pagination metadata", audit_rows["limit"] == 5 and audit_rows["offset"] == 0 and audit_rows["total"] >= len(audit_rows["entries"]))

    configured_start = execute("START_MESSAGE_CONFIGURE", {
        "botId": 202, "text": "Configured %name%", "buttons": "Open - https://example.com",
        "addButton": False, "enabled": True, "mediaUrl": "https://example.com/welcome.jpg", "mediaType": "photo",
    }, command_id="start-configure-fixed")
    saved_start = d.kv_get("start:202")
    check("start configure saves full studio state", configured_start["saved"] is True and saved_start["text"] == "Configured %name%" and saved_start["add"] is False)
    check("start configure result hides media identifier", configured_start["startMessage"]["media"] == {"type": "photo", "hasMedia": True} and not list(scan(configured_start)))
    configured_again = execute("START_MESSAGE_CONFIGURE", {
        "botId": 202, "text": "Configured %name%", "buttons": "Open - https://example.com",
        "addButton": False, "enabled": True, "mediaUrl": "https://example.com/welcome.jpg", "mediaType": "photo",
    }, command_id="start-configure-fixed")
    check("start configure replay is deduped", configured_again.get("reused") is True)
    start_disabled = execute("START_MESSAGE_SET_ENABLED", {"botId": 202, "enabled": False})
    check("start disable preserves content", start_disabled["enabled"] is False and d.kv_get("start:202")["text"] == "Configured %name%")
    start_reset = execute("START_MESSAGE_RESET", {"botId": 202})
    check("start reset restores defaults", start_reset["reset"] is True and d.kv_get("start:202")["text"] == "")

    before_count = d.one("SELECT COUNT(*) c FROM announcements")["c"]
    try:
        execute("ANNOUNCEMENT_CREATE", {"text": "Unsafe mention", "bots": [202], "groups": [], "mentionEnabled": True})
        mention_create_rejected = False
    except ValueError as e:
        mention_create_rejected = "explicit groups" in str(e)
    check("mention create requires explicit groups", mention_create_rejected)
    try:
        execute("ANNOUNCEMENT_CREATE", {"text": "Unsafe mention", "bots": [202], "groups": ["all"], "mentionEnabled": True})
        all_mention_create_rejected = False
    except ValueError as e:
        all_mention_create_rejected = "explicit groups" in str(e)
    check("mention create rejects all-groups sentinel", all_mention_create_rejected)
    bots_only = execute("ANNOUNCEMENT_CREATE", {"text": "Bots only", "bots": [202], "groups": [], "mentionEnabled": False})
    try:
        execute("ANNOUNCEMENT_SET_MENTION", {"announcementId": bots_only["announcementId"], "enabled": True, "every": 1})
        mention_enable_rejected = False
    except ValueError as e:
        mention_enable_rejected = "explicit groups" in str(e)
    check("mention enable requires explicit groups", mention_enable_rejected)
    execute("ANNOUNCEMENT_DELETE", {"announcementId": bots_only["announcementId"]})
    create_params = {"text": "Web hello", "buttons": "Open|https://example.com", "bots": [202], "groups": [-1001], "mentionEnabled": True, "every": 2}
    try:
        execute("ANNOUNCEMENT_CREATE", {**create_params, "channels": [-2002]})
        channel_create_rejected = False
    except ValueError as e:
        channel_create_rejected = "channels are never announced" in str(e)
    check("announcement create refuses channel targets", channel_create_rejected)
    created = execute("ANNOUNCEMENT_CREATE", create_params, command_id="create-fixed")
    check("announcement create returns id", created["created"] is True and created["announcementId"] > 0)
    created_again = execute("ANNOUNCEMENT_CREATE", create_params, command_id="create-fixed")
    check("announcement create is deduped by command id", created_again.get("reused") is True and d.one("SELECT COUNT(*) c FROM announcements")["c"] == before_count + 1)
    new_id = created["announcementId"]
    new_row = d.one("SELECT * FROM announcements WHERE id=?", (new_id,))
    check("announcement create stores audience", json.loads(new_row["bots"]) == [202] and json.loads(new_row["groups"]) == [-1001] and json.loads(new_row["channels"]) == [] and new_row["grp"] == 1)
    fetched = execute("ANNOUNCEMENT_GET", {"announcementId": new_id})
    check("announcement get exposes editable content safely", fetched["announcement"]["message"]["text"] == "Web hello" and fetched["announcement"]["message"]["buttons"] == "Open|https://example.com")
    audience_read = execute("ANNOUNCEMENT_AUDIENCE_GET", {"announcementId": new_id})
    check("announcement audience read exposes raw selection", audience_read["audience"]["botsSelected"] == [202] and audience_read["audience"]["groupsSelected"] == [-1001] and audience_read["audience"]["channelsSelected"] == [] and audience_read["audience"]["usersSelected"] == [] and audience_read["audience"]["mentionEvery"] == 2)
    inventory_after_create = execute("ANNOUNCEMENTS_LIST", {"limit": 10})
    created_summary = next(x for x in inventory_after_create["announcements"] if x["id"] == new_id)
    check("announcement inventory detects stored buttons", created_summary["message"]["hasButtons"] is True)
    updated = execute("ANNOUNCEMENT_UPDATE_CONTENT", {"announcementId": new_id, "text": "Edited web hello"})
    check("announcement content update succeeds", updated["updated"] is True)
    updated_row = d.one("SELECT data FROM announcements WHERE id=?", (new_id,))
    updated_data = json.loads(updated_row["data"])
    check("announcement update preserves buttons", updated_data["buttons"] == "Open|https://example.com" and updated_data["text"] == "Edited web hello")
    cleared = execute("ANNOUNCEMENT_UPDATE_CONTENT", {"announcementId": new_id, "text": "Edited web hello", "buttons": "Stale - https://example.com", "clearButtons": True})
    cleared_data = json.loads(d.one("SELECT data FROM announcements WHERE id=?", (new_id,))["data"])
    check("announcement update can explicitly clear buttons", cleared["updated"] is True and cleared_data.get("buttons") == "")
    mention_off = execute("ANNOUNCEMENT_SET_MENTION", {"announcementId": new_id, "enabled": False, "every": 5})
    check("announcement mention can disable before broad audience", mention_off["enabled"] is False)
    audience_set = execute("ANNOUNCEMENT_SET_AUDIENCE", {"announcementId": new_id, "bots": ["all"], "groups": ["all"]})
    check("announcement audience set supports all", audience_set["bots"] == ["all"] and audience_set["groups"] == ["all"])
    try:
        execute("ANNOUNCEMENT_SET_MENTION", {"announcementId": new_id, "enabled": True, "every": 5})
        all_mention_rejected = False
    except ValueError as e:
        all_mention_rejected = "explicit groups" in str(e)
    check("all groups sentinel is not explicit mention audience", all_mention_rejected)
    explicit_audience = execute("ANNOUNCEMENT_SET_AUDIENCE", {"announcementId": new_id, "bots": ["all"], "groups": [-1001]})
    check("announcement audience can become explicit", explicit_audience["groups"] == [-1001])
    mention_set = execute("ANNOUNCEMENT_SET_MENTION", {"announcementId": new_id, "enabled": True, "every": 5})
    check("announcement mention set explicit", mention_set["enabled"] is True and mention_set["every"] == 5)
    try:
        execute("ANNOUNCEMENT_SET_AUDIENCE", {"announcementId": new_id, "bots": ["all"], "groups": ["all"]})
        audience_guarded = False
    except ValueError as e:
        audience_guarded = "explicit groups" in str(e)
    check("enabled mention audience cannot lose explicit groups", audience_guarded and json.loads(d.one("SELECT groups FROM announcements WHERE id=?", (new_id,))["groups"]) == [-1001])
    delivery = execute("ANNOUNCEMENT_DELIVERY_GET", {"announcementId": new_id})
    check("announcement delivery status shape", delivery["delivery"]["announcementId"] == new_id and "webRun" in delivery["delivery"])
    options_ctx = FakeCtx()
    options = execute("ANNOUNCEMENT_OPTIONS_GET", ctx=options_ctx)
    check("announcement options include bots groups and choices", any(x["botId"] == 202 for x in options["bots"]) and any(x["chatId"] == -1001 for x in options["groups"]) and any(x["chatId"] == -2002 and x["announceable"] is False for x in options["channels"]) and options["everyChoices"] == [1, 2, 3, 5, 10, 20])

    async def send_now_flow():
        app = FakeApplication()
        send_ctx = FakeCtx()
        send_ctx.application = app
        calls = []
        async def fake_deliver(ctx, aid, report_chat, **kw):
            calls.append((aid, report_chat))
        old_deliver = announcement_runtime._deliver
        announcement_runtime._deliver = fake_deliver
        try:
            result = await admin_bridge.execute({
                "type": "ANNOUNCEMENT_SEND_NOW",
                "params": {"announcementId": new_id},
                "commandId": "send-fixed",
            }, send_ctx)
            if app.tasks:
                await asyncio.gather(*app.tasks)
            return result, calls, database.get().kv_get(f"web_delivery:{new_id}", None), send_ctx
        finally:
            announcement_runtime._deliver = old_deliver

    send_result, send_calls, send_status, send_ctx = asyncio.run(send_now_flow())
    send_job = d.one("SELECT * FROM web_delivery_jobs WHERE command_id=?", ("send-fixed",))
    check("send now starts deduplicated delivery",
          send_result["started"] is True and send_calls and send_status["status"] == "done"
          and send_job is not None and send_job["status"] == "done" and send_result["jobId"] == send_job["id"])
    send_replayed = execute("ANNOUNCEMENT_SEND_NOW", {"announcementId": new_id}, command_id="send-fixed", ctx=send_ctx)
    replay_jobs = d.one("SELECT COUNT(*) c FROM web_delivery_jobs WHERE command_id=?", ("send-fixed",))
    check("send now replay does not start twice or create a second job",
          send_replayed.get("reused") is True and len(send_calls) == 1 and replay_jobs["c"] == 1)
    delivery_with_jobs = execute("ANNOUNCEMENT_DELIVERY_GET", {"announcementId": new_id})
    check("delivery status exposes durable job",
          delivery_with_jobs["delivery"]["webRun"]["status"] == "done"
          and delivery_with_jobs["delivery"]["jobs"][0]["jobId"] == send_job["id"])

    class DeadApplication:
        """create_task records but never schedules - the process died first."""

        def __init__(self):
            self.dropped = []

        def create_task(self, coroutine):
            self.dropped.append(coroutine)
            coroutine.close()
            return None

    async def crash_before_schedule_flow():
        """Command recorded + job queued, then 'crash': no runner executes until recovery."""
        dead_ctx = FakeCtx()
        dead_ctx.application = DeadApplication()
        calls = []

        async def fake_deliver(ctx2, aid, report_chat, **kw):
            calls.append((aid, report_chat))

        old_deliver = announcement_runtime._deliver
        announcement_runtime._deliver = fake_deliver
        try:
            result = await admin_bridge.execute({
                "type": "ANNOUNCEMENT_SEND_NOW",
                "params": {"announcementId": new_id},
                "commandId": "send-crash-pre",
            }, dead_ctx)
            job = d.one("SELECT * FROM web_delivery_jobs WHERE command_id=?", ("send-crash-pre",))
            mid_state = job["status"]
            admin_bridge_announcements._RUNNING_JOBS.clear()  # process restart clears in-memory state
            live_ctx = FakeCtx()
            live_ctx.application = FakeApplication()
            recovered = admin_bridge_announcements.recover_delivery_jobs(live_ctx)
            if live_ctx.application.tasks:
                await asyncio.gather(*live_ctx.application.tasks)
            final = d.one("SELECT * FROM web_delivery_jobs WHERE command_id=?", ("send-crash-pre",))
            return result, mid_state, recovered, final, calls
        finally:
            announcement_runtime._deliver = old_deliver

    cbs_result, mid_state, recovered, final_job, cbs_calls = asyncio.run(crash_before_schedule_flow())
    check("crash before scheduling leaves queued job recovered on restart",
          cbs_result["started"] is True and mid_state == "queued" and recovered >= 1
          and final_job["status"] == "done" and cbs_calls)
    replayed = execute("ANNOUNCEMENT_SEND_NOW", {"announcementId": new_id}, command_id="send-crash-pre", ctx=send_ctx)
    check("replayed recovered command reuses effect without a second job",
          replayed.get("reused") is True
          and d.one("SELECT COUNT(*) c FROM web_delivery_jobs WHERE command_id=?", ("send-crash-pre",))["c"] == 1)

    d.x("INSERT OR IGNORE INTO bot_users(bot_id,user_id,ts) VALUES(?,?,?)", (202, 102, now))
    picked = execute("ANNOUNCEMENT_SET_AUDIENCE", {"announcementId": new_id, "bots": [], "groups": [-1001], "users": ["202:102", "202:abc", "bad"]})
    check("audience can pick individual people", picked["users"] == ["202:102"])
    from guardbot.handlers.announcements import _dm_targets
    check("picked people replace whole-bot delivery", _dm_targets(d.one("SELECT * FROM announcements WHERE id=?", (new_id,)), FakeCtx()) == {202: [102]})
    d.x("UPDATE announcements SET users='[\"202:555\"]' WHERE id=?", (new_id,))
    check("a picked person outside the bot audience is ignored", _dm_targets(d.one("SELECT * FROM announcements WHERE id=?", (new_id,)), FakeCtx()) == {})
    try:
        execute("ANNOUNCEMENT_SEND_NOW", {"announcementId": new_id}, ctx=FakeCtx())
        empty_send_refused = False
    except ValueError as e:
        empty_send_refused = "pick bots or people" in str(e)
    check("send now refuses when nobody would receive it", empty_send_refused)
    execute("ANNOUNCEMENT_SET_AUDIENCE", {"announcementId": new_id, "bots": ["all"], "groups": [-1001], "users": []})

    async def crash_mid_delivery_flow():
        """Job dies mid-delivery with one target checkpointed; resume sends only the rest."""
        app = FakeApplication()
        ctx = FakeCtx()
        ctx.application = app
        sent_targets = []

        async def fake_send_msgdata(bot, chat_id, data, **kw):
            sent_targets.append(chat_id)
            return object()

        old_send = announcement_runtime.send_msgdata
        old_instance = announcement_runtime._bot_instance
        announcement_runtime.send_msgdata = fake_send_msgdata
        announcement_runtime._bot_instance = lambda bid, c: c.bot
        try:
            first_done = {"dm:202:101": "ok"}
            now = int(time.time())
            d.x("INSERT INTO web_delivery_jobs(command_id,announcement_id,status,attempt,report_chat,progress,created_at,updated_at)"
                " VALUES(?,?,?,?,?,?,?,?)",
                ("send-crash-mid", new_id, "running", 1, 0, json.dumps({"done": first_done}), now, now))
            recovered = admin_bridge_announcements.recover_delivery_jobs(ctx)
            if app.tasks:
                await asyncio.gather(*app.tasks)
            job = d.one("SELECT * FROM web_delivery_jobs WHERE command_id=?", ("send-crash-mid",))
            return recovered, job, sent_targets
        finally:
            announcement_runtime.send_msgdata = old_send
            announcement_runtime._bot_instance = old_instance

    mid_recovered, mid_job, mid_sent = asyncio.run(crash_mid_delivery_flow())
    mid_progress = json.loads(mid_job["progress"])
    check("crash during partial delivery resumes without re-sending confirmed targets",
          mid_recovered == 1 and mid_job["status"] == "done" and mid_job["attempt"] >= 2
          and mid_progress.get("resumed") is True
          and mid_progress["done"].get("dm:202:101") == "ok"
          and mid_progress["done"].get("dm:202:102") == "ok"
          and 101 not in mid_sent and 102 in mid_sent
          and not any(chat < 0 for chat in mid_sent))
    check("mid-delivery resume reports inspectable progress",
          execute("ANNOUNCEMENT_DELIVERY_GET", {"announcementId": new_id})["delivery"]["jobs"][0]["targetsDone"] == 2)
    deleted = execute("ANNOUNCEMENT_DELETE", {"announcementId": new_id})
    check("announcement delete succeeds", deleted["deleted"] is True and d.one("SELECT * FROM announcements WHERE id=?", (new_id,)) is None)

    async def lifecycle_recovery_flow():
        """Restart via the real poll_job lifecycle: unfinished jobs resume even with no commands."""
        live_ctx = FakeCtx()
        live_ctx.application = FakeApplication()
        live_ctx.bot.id = 999
        sent = []

        async def fake_send_msgdata(bot, chat_id, data, **kw):
            sent.append(chat_id)
            return object()

        rec_aid = d.x("INSERT INTO announcements(data,bots,groups,channels,grp,active,created,every) VALUES(?,?,?,?,0,1,?,1)",
                      (json.dumps({"text": "Resume me", "media": None}), "[202]", "[-1001]", "[]", int(time.time())))
        now = int(time.time())
        d.x("INSERT INTO web_delivery_jobs(command_id,announcement_id,status,attempt,report_chat,progress,created_at,updated_at)"
            " VALUES(?,?,?,?,?,?,?,?)",
            ("lifecycle-queued", rec_aid, "queued", 0, 0, "{}", now, now))
        d.x("INSERT INTO web_delivery_jobs(command_id,announcement_id,status,attempt,report_chat,progress,created_at,updated_at)"
            " VALUES(?,?,?,?,?,?,?,?)",
            ("lifecycle-running", rec_aid, "running", 1, 0, json.dumps({"done": {"dm:202:101": "ok"}}), now, now))
        d.x("INSERT INTO web_delivery_jobs(command_id,announcement_id,status,attempt,report_chat,progress,created_at,updated_at)"
            " VALUES(?,?,?,?,?,?,?,?)",
            ("lifecycle-done", rec_aid, "done", 1, 0, json.dumps({"done": {"dm:202:101": "ok"}}), now, now))

        old_send = announcement_runtime.send_msgdata
        old_instance = announcement_runtime._bot_instance
        announcement_runtime.send_msgdata = fake_send_msgdata
        announcement_runtime._bot_instance = lambda bid, c: c.bot
        try:
            admin_bridge._DELIVERY_RECOVERY_DONE = False
            admin_bridge_announcements._RUNNING_JOBS.clear()
            platform_api.enabled = lambda: True
            platform_api.recover_admin_commands = AsyncMock(return_value={"recovered": 0})
            platform_api.claim_admin_commands = AsyncMock(return_value=[])
            await admin_bridge.poll_job(live_ctx)  # real lifecycle entry point, zero commands claimed
            if live_ctx.application.tasks:
                await asyncio.gather(*live_ctx.application.tasks)
            queued_job = d.one("SELECT * FROM web_delivery_jobs WHERE command_id=?", ("lifecycle-queued",))
            running_job = d.one("SELECT * FROM web_delivery_jobs WHERE command_id=?", ("lifecycle-running",))
            done_job = d.one("SELECT * FROM web_delivery_jobs WHERE command_id=?", ("lifecycle-done",))
            return queued_job, running_job, done_job, sent, rec_aid
        finally:
            announcement_runtime.send_msgdata = old_send
            announcement_runtime._bot_instance = old_instance

    q_job, r_job, dn_job, life_sent, rec_aid = asyncio.run(lifecycle_recovery_flow())
    rq = json.loads(r_job["progress"])
    check("poll_job lifecycle resumes queued and crashed-running jobs without manual recovery call",
          q_job["status"] == "done" and r_job["status"] == "done" and dn_job["attempt"] == 1
          and rq.get("resumed") is True and rq["done"].get("dm:202:101") == "ok")
    check("lifecycle resume skips confirmed target and sends remaining",
          life_sent.count(101) == 1 and life_sent.count(102) == 2 and not any(chat < 0 for chat in life_sent))
    d.x("DELETE FROM announcements WHERE id=?", (rec_aid,))

    race_aid = d.x("INSERT INTO announcements(data,bots,groups,grp,active,created,every) VALUES(?,?,?,1,1,?,1)",
                   (json.dumps({"text": "Race safe", "media": None}), "[]", json.dumps([-1001]), now))
    d.x("DELETE FROM kv WHERE key IN (?,?,?)", (f"annuse:{-1001}", f"annlast:{-1001}", f"annmsg:{-1001}"))

    async def mention_race():
        sent = []

        async def fake_send_msgdata(*args, **kwargs):
            await asyncio.sleep(0.05)
            sent.append(args[1])
            return object()

        old_send_msgdata = announcement_runtime.send_msgdata
        announcement_runtime.send_msgdata = fake_send_msgdata
        try:
            chat = SimpleNamespace(id=-1001, title="Main Group")
            await asyncio.gather(*(announcement_runtime.after_mentionall(FakeCtx(), chat, None, None, 77) for _ in range(2)))
        finally:
            announcement_runtime.send_msgdata = old_send_msgdata
        return sent

    race_sent = asyncio.run(mention_race())
    check("concurrent mentionall handling announces once per group", len(race_sent) == 1 and int(d.kv_get(f"annuse:{-1001}", 0) or 0) == 1 and d.one("SELECT shown FROM announcements WHERE id=?", (race_aid,))["shown"] == 1)
    d.x("DELETE FROM announcements WHERE id=?", (race_aid,))

    music_status = execute("MUSIC_STATUS_GET", {"chatId": -1001})
    check("music status exposes settings and assistant state", music_status["music"]["enabled"] is False and music_status["music"]["who"] == "admins" and "configured" in music_status["music"])
    music_set = execute("MUSIC_SET", {"chatId": -1001, "enabled": True, "who": "all", "limit": 12, "maxDuration": 900, "volume": 80})
    check("music bridge updates all settings", music_set["music"]["enabled"] is True and music_set["music"]["who"] == "all" and music_set["music"]["limit"] == 12 and music_set["music"]["maxDuration"] == 900 and music_set["music"]["volume"] == 80)
    try:
        execute("MUSIC_SET", {"chatId": -1001, "limit": 0})
        music_bad_rejected = False
    except ValueError:
        music_bad_rejected = True
    check("music bridge rejects out-of-range settings", music_bad_rejected and d.settings(-1001)["music"]["limit"] == 12)

    from guardbot import music as music_runtime
    old_leave = music_runtime.engine.leave
    async def fake_leave(chat_id):
        return chat_id == -1001
    music_runtime.engine.leave = fake_leave
    try:
        music_stop = execute("MUSIC_CONTROL", {"chatId": -1001, "action": "stop"})
    finally:
        music_runtime.engine.leave = old_leave
    check("music bridge controls playback", music_stop["changed"] is True and music_stop["music"]["chatId"] == -1001)
    try:
        execute("MUSIC_CONTROL", {"chatId": -1001, "action": "explode"})
        music_control_rejected = False
    except ValueError:
        music_control_rejected = True
    check("music bridge rejects invalid playback action", music_control_rejected)

    mention = execute("MENTION_STATUS_GET")
    check("mention mode exposes cooldown", mention["mention"]["groupCooldownSeconds"] == 3600)
    settings = execute("OWNER_SETTINGS_GET")
    check("owner settings are non-sensitive", "ownerCount" in settings["settings"] and not list(scan(settings)))

    async def unsupported_is_failed_not_completed():
        completed = []
        failed = []
        platform_api.enabled = lambda: True
        platform_api.recover_admin_commands = AsyncMock(return_value={"recovered": 0})
        platform_api.claim_admin_commands = AsyncMock(return_value=[{
            "commandId": "cmd1", "type": "DELETE_EVERYTHING", "params": {}, "claimToken": "claim1", "attempt": 1,
        }])
        platform_api.complete_admin_command = AsyncMock(side_effect=lambda *args: completed.append(args) or {"ok": True})
        platform_api.fail_admin_command = AsyncMock(side_effect=lambda *args: failed.append(args) or {"ok": True})
        done = await admin_bridge.poll_once()
        return done, completed, failed

    done, completed, failed = asyncio.run(unsupported_is_failed_not_completed())
    check("unsupported command is not completed", done == 0 and not completed)
    check("unsupported command is failed through fencing token", failed and failed[0][0] == "cmd1" and failed[0][1] == "claim1")

    from guardbot import directory_sync

    async def directory_flow():
        posts = []

        async def fake_post(path, payload):
            posts.append((path, payload))
            return {"ok": True}

        old_post = platform_api._post
        old_enabled = platform_api.enabled
        platform_api._post = fake_post
        platform_api.enabled = lambda: True
        try:
            dctx = FakeCtx()
            dctx.bot.username = "MainBot"
            ok = await directory_sync.sweep(dctx)
            directory_sync._last_fingerprint = None
            directory_sync._last_sweep = 0
            await directory_sync.directory_job(dctx)
            first = len(posts)
            await directory_sync.directory_job(dctx)
            return ok, posts, first, len(posts)
        finally:
            platform_api._post = old_post
            platform_api.enabled = old_enabled

    dir_ok, dir_posts, after_first, after_second = asyncio.run(directory_flow())
    sync = [p for p in dir_posts if p[0].endswith("/sync")]
    kinds = {p[1]["kind"] for p in sync}
    chats_rows = [r for p in sync if p[1]["kind"] == "chats" for r in p[1]["rows"]]
    users_rows = [r for p in sync if p[1]["kind"] == "users" for r in p[1]["rows"]]
    bots_rows = [r for p in sync if p[1]["kind"] == "bots" for r in p[1]["rows"]]
    check("directory sweep pushes bots users and chats then finishes each", dir_ok and kinds == {"bots", "users", "chats"}
          and {p[1]["kind"] for p in dir_posts if p[0].endswith("/finish")} == {"bots", "chats", "users"})
    check("directory marks the main bot and clones", any(b["isMain"] for b in bots_rows) and any(b["botId"] == 202 and not b["isMain"] and b["userCount"] >= 2 for b in bots_rows))
    check("directory includes clone groups and channels with their owning bot", any(c["botId"] == 202 and c["type"] == "channel" for c in chats_rows) and any(c["botId"] == 202 and c["type"] == "supergroup" for c in chats_rows))
    check("directory includes clone users", any(u["botId"] == 202 and u["userId"] == 101 for u in users_rows))
    check("directory payload has no secret material", not list(scan({"rows": users_rows + chats_rows + bots_rows})))
    check("unchanged data does not trigger a second sweep", after_second == after_first)

    attach_id = "ckabcdefghijklmnopqrstuv1"
    with_file = execute("ANNOUNCEMENT_CREATE", {"text": "See file", "bots": [202], "groups": [], "attachmentId": attach_id, "mediaType": "document"})
    file_row = d.one("SELECT data FROM announcements WHERE id=?", (with_file["announcementId"],))
    check("announcement stores an uploaded attachment reference", json.loads(file_row["data"])["media"] == {"type": "document", "id": "webfile:" + attach_id})
    try:
        execute("ANNOUNCEMENT_CREATE", {"text": "Bad", "bots": [202], "groups": [], "attachmentId": "../etc/passwd"})
        bad_attach_rejected = False
    except ValueError as e:
        bad_attach_rejected = "attachmentId" in str(e)
    check("a malformed attachment id is rejected", bad_attach_rejected)
    kept = execute("ANNOUNCEMENT_UPDATE_CONTENT", {"announcementId": with_file["announcementId"], "text": "See file again"})
    check("editing text keeps the uploaded attachment", json.loads(d.one("SELECT data FROM announcements WHERE id=?", (with_file["announcementId"],))["data"])["media"]["id"] == "webfile:" + attach_id and kept["updated"])

    async def webfile_flow():
        import base64
        from guardbot.core import utils as core_utils

        class DocBot:
            def __init__(self):
                self.docs = []

            async def send_document(self, document=None, **kw):
                self.docs.append((document, kw))
                return object()

            async def _other(self, *a, **kw):
                return object()

            send_photo = send_video = send_animation = send_audio = send_voice = send_sticker = send_video_note = _other

        async def ok_fetch(file_id):
            return {"filename": "promo.pdf", "mimeType": "application/pdf", "dataBase64": base64.b64encode(b"%PDF-1.4 test").decode()}

        async def missing_fetch(file_id):
            return None

        old_fetch = platform_api.fetch_attachment
        core_utils._WEBFILE_CACHE.clear()
        bot = DocBot()
        try:
            platform_api.fetch_attachment = ok_fetch
            first = await core_utils.send_msgdata(bot, 5, {"text": "Caption **", "media": {"type": "document", "id": "webfile:" + attach_id}}, store_chat=0)
            platform_api.fetch_attachment = missing_fetch  # second send must come from cache
            second = await core_utils.send_msgdata(bot, 6, {"text": "Caption", "media": {"type": "document", "id": "webfile:" + attach_id}}, store_chat=0)
            core_utils._WEBFILE_CACHE.clear()
            missing = await core_utils.send_msgdata(bot, 7, {"text": "Caption", "media": {"type": "document", "id": "webfile:" + attach_id}}, store_chat=0)
            return bot, first, second, missing
        finally:
            platform_api.fetch_attachment = old_fetch
            core_utils._WEBFILE_CACHE.clear()

    wf_bot, wf_first, wf_second, wf_missing = asyncio.run(webfile_flow())
    check("uploaded attachment is sent to Telegram as a real file with its name", wf_first is not None and wf_bot.docs[0][0].filename == "promo.pdf" and wf_bot.docs[0][0].input_file_content == b"%PDF-1.4 test")
    check("the same attachment is not downloaded again for the next person", wf_second is not None and len(wf_bot.docs) == 2)
    check("a missing attachment fails that delivery instead of sending text only", wf_missing is None and len(wf_bot.docs) == 2)

    repo_root = Path(__file__).resolve().parents[3]
    dto_text = (repo_root / "apps/api/src/modules/telegram/telegram-admin.dto.ts").read_text(encoding="utf-8")
    api_types = set(re.findall(r"'([A-Z][A-Z0-9_]+)'", dto_text.split("as const", 1)[0]))
    bot_types = set(admin_bridge.HANDLERS)
    web_text = "".join(p.read_text(encoding="utf-8") for p in (repo_root / "apps/web/src/app/(admin)/admin/telegram-bot").glob("*.tsx"))
    web_types = set(re.findall(r"type=\"([A-Z][A-Z0-9_]+)\"", web_text))
    web_types |= set(re.findall(r"type: '([A-Z][A-Z0-9_]+)'", web_text))
    web_types |= set(re.findall(r"run\('([A-Z][A-Z0-9_]+)'", web_text))
    check("platform contract exposes every bot handler", api_types == bot_types)
    check("web admin references every contract command", api_types == web_types)
    database.get().con.close()

print(f"{len(PASS)} passed, {len(FAIL)} failed")
sys.exit(1 if FAIL else 0)
