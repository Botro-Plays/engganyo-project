"""Offline tests for the website admin bridge read-only executor.

Uses a temporary SQLite database and a fake platform API. Proves the bridge
returns the expected panel data while withholding clone tokens, bot tokens,
raw media file ids, database paths, and other secret-shaped material.
"""
import asyncio
import types
import json
import re
import sys
import tempfile
import time
import uuid
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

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

    async def send_message(self, user_id=None, text=None, parse_mode=None, reply_markup=None, chat_id=None, **kw):
        self.sent.append((user_id if user_id is not None else chat_id, text, parse_mode))
        return types.SimpleNamespace(message_id=len(self.sent), chat_id=user_id if user_id is not None else chat_id)

    async def send_photo(self, chat_id, photo, caption=None, **kw):
        self.sent.append((chat_id, photo, caption))
        return types.SimpleNamespace(message_id=len(self.sent) + 100, chat_id=chat_id)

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

    ann_id = d.one("SELECT id FROM announcements ORDER BY id LIMIT 1")["id"]
    detail = execute("ANNOUNCEMENT_GET", {"announcementId": ann_id})
    check("announcement detail includes safe text", detail["announcement"]["message"]["text"] == "Hello audience")
    check("announcement detail omits media file id", not list(scan(detail)))


    added = execute("BLOCKLIST_ADD", {"userId": 101, "reason": "test"}, command_id="block-fixed")
    check("blocklist add persists", added["blocked"] is True and d.one("SELECT 1 x FROM global_blocklist WHERE user_id=101")["x"] == 1)
    added_again = execute("BLOCKLIST_ADD", {"userId": 101, "reason": "test"}, command_id="block-fixed")
    check("mutation replay is deduped by command id", added_again.get("reused") is True)
    imported = execute("BLOCKLIST_IMPORT", {"userIds": [101, 103]})
    existing = d.one("SELECT reason,until FROM global_blocklist WHERE user_id=101")
    imported_row = d.one("SELECT reason,until FROM global_blocklist WHERE user_id=103")
    check("blocklist import is additive", imported["imported"] == 2 and existing["reason"] == "test" and imported_row["reason"] == "web_import")
    removed = execute("BLOCKLIST_REMOVE", {"userId": 101})
    check("blocklist remove persists", removed["blocked"] is False and d.one("SELECT 1 x FROM global_blocklist WHERE user_id=101") is None)

    wl = execute("WHITELIST_UPDATE", {"entries": ["example.com", "@Trusted", "example.com"]})
    check("whitelist update deduplicates", wl["entries"] == ["example.com", "@Trusted"])
    check("whitelist is stored on the bot", d.kv_get("global_whitelist", []) == ["example.com", "@Trusted"])
    wl_cleared = execute("WHITELIST_CLEAR")
    check("whitelist clear empties entries", wl_cleared["total"] == 0 and d.kv_get("global_whitelist", None) == [])

    reduced_on = execute("SYSTEM_SET_REDUCED", {"enabled": True})
    check("reduced mode set explicit on", reduced_on["reducedMode"] is True and d.kv_get("reduced", False) is True)
    reduced_off = execute("SYSTEM_SET_REDUCED", {"enabled": False})
    check("reduced mode set explicit off", reduced_off["reducedMode"] is False and d.kv_get("reduced", False) is False)
    d._settings_cache[-1001] = {"x": 1}
    fake_ctx = FakeCtx()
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

    social_ctx = FakeCtx()
    social_text = execute("SOCIAL_POST_SEND", {"chatId": "-100200", "text": "hello channel"}, ctx=social_ctx)
    check("social post sends text through the main bot",
          social_text["messageId"] == 1 and social_ctx.bot.sent[0][0] == -100200 and social_ctx.bot.sent[0][1] == "hello channel")
    social_ctx2 = FakeCtx()
    social_media = execute("SOCIAL_POST_SEND", {"chatId": "@mychan", "text": "with media",
                                                "mediaUrls": ["https://x.test/a.png", "https://x.test/b.png", "http://bad/x.png"]},
                           ctx=social_ctx2)
    check("social post sends https media and drops bad urls",
          social_media["messageIds"] == [101, 102] and len(social_ctx2.bot.sent) == 2)
    try:
        execute("SOCIAL_POST_SEND", {"chatId": "-100200"}, ctx=FakeCtx())
        check("social post requires text", False)
    except ValueError:
        check("social post requires text", True)
    replay = execute("SOCIAL_POST_SEND", {"chatId": "-100200", "text": "hello channel"}, command_id="social-fixed", ctx=FakeCtx())
    replay2 = execute("SOCIAL_POST_SEND", {"chatId": "-100200", "text": "hello channel"}, command_id="social-fixed", ctx=FakeCtx())
    check("social post send is idempotent per command id", replay2.get("reused") is True and replay2["messageId"] == replay["messageId"])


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
    created_row = d.one("SELECT data FROM announcements WHERE id=?", (new_id,))
    check("announcement inventory detects stored buttons", bool(json.loads(created_row["data"]).get("buttons")))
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

    d.x("INSERT OR IGNORE INTO users(user_id,first_name,started) VALUES(102,'Bob',1)")
    d.x("INSERT OR IGNORE INTO bot_users(bot_id,user_id,ts) VALUES(?,?,?)", (202, 102, now))
    picked = execute("ANNOUNCEMENT_SET_AUDIENCE", {"announcementId": new_id, "bots": [], "groups": [-1001], "users": ["202:102", "202:abc", "bad"]})
    check("audience can pick individual people", picked["users"] == ["202:102"])
    from guardbot.handlers.announcements import _dm_targets
    check("picked people replace whole-bot delivery", _dm_targets(d.one("SELECT * FROM announcements WHERE id=?", (new_id,)), FakeCtx()) == {202: [102]})
    d.x("UPDATE announcements SET users='[\"202:555\"]' WHERE id=?", (new_id,))
    check("a picked person outside the bot audience is ignored", _dm_targets(d.one("SELECT * FROM announcements WHERE id=?", (new_id,)), FakeCtx()) == {})
    empty_send = execute("ANNOUNCEMENT_SEND_NOW", {"announcementId": new_id}, ctx=FakeCtx())
    check("send now with only group targets is a clean no-op (they poll through /mentionall)",
          empty_send["started"] is False and empty_send["groupsViaMention"] == 1 and empty_send["people"] == 0)
    private_only = execute("ANNOUNCEMENT_CREATE", {"text": "Private only", "bots": [202], "groups": [], "mentionEnabled": False})
    d.x("UPDATE announcements SET users='[\"202:555\"]', bots='[]' WHERE id=?", (private_only["announcementId"],))
    try:
        execute("ANNOUNCEMENT_SEND_NOW", {"announcementId": private_only["announcementId"]}, ctx=FakeCtx())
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

    async def recovery_retry_flow():
        """A failed first recovery must not suppress retries; jobs dispatch once each."""
        live_ctx = FakeCtx()
        live_ctx.application = FakeApplication()
        retry_aid = d.x("INSERT INTO announcements(data,bots,groups,channels,grp,active,created,every) VALUES(?,?,?,?,0,1,?,1)",
                        (json.dumps({"text": "Retry me", "media": None}), "[]", "[]", "[]", int(time.time())))
        now2 = int(time.time())
        for cid in ("retry-a", "retry-b"):
            d.x("INSERT INTO web_delivery_jobs(command_id,announcement_id,status,attempt,report_chat,progress,created_at,updated_at)"
                " VALUES(?,?,?,?,?,?,?,?)", (cid, retry_aid, "queued", 0, 0, "{}", now2, now2))
        calls = {"n": 0}
        real_recover = admin_bridge.recover_delivery_jobs

        def flaky_recover(ctx2):
            calls["n"] += 1
            if calls["n"] == 1:
                raise RuntimeError("transient recovery failure")
            return real_recover(ctx2)

        admin_bridge.recover_delivery_jobs = flaky_recover
        try:
            admin_bridge._DELIVERY_RECOVERY_DONE = False
            admin_bridge_announcements._RUNNING_JOBS.clear()
            platform_api.enabled = lambda: True
            platform_api.recover_admin_commands = AsyncMock(return_value={"recovered": 0})
            platform_api.claim_admin_commands = AsyncMock(return_value=[])
            await admin_bridge.poll_job(live_ctx)  # poll 1: recovery raises inside, poll_job swallows
            flag_after_fail = admin_bridge._DELIVERY_RECOVERY_DONE
            running_after_fail = set(admin_bridge_announcements._RUNNING_JOBS)
            await admin_bridge.poll_job(live_ctx)  # poll 2: retry succeeds
            flag_after_ok = admin_bridge._DELIVERY_RECOVERY_DONE
            if live_ctx.application.tasks:
                await asyncio.gather(*live_ctx.application.tasks)
            jobs = d.q("SELECT command_id, status, attempt FROM web_delivery_jobs WHERE command_id IN ('retry-a','retry-b')")
            return flag_after_fail, running_after_fail, flag_after_ok, jobs, calls["n"], retry_aid
        finally:
            admin_bridge.recover_delivery_jobs = real_recover

    flag_fail, running_fail, flag_ok, retry_jobs, recover_calls, retry_aid = asyncio.run(recovery_retry_flow())
    check("failed recovery leaves flag unset, no blocked job, and retries on next poll",
          flag_fail is False and not running_fail and flag_ok is True and recover_calls == 2)
    check("each unfinished job dispatched exactly once after retry",
          all(j["status"] == "done" and j["attempt"] == 1 for j in retry_jobs) and len(retry_jobs) == 2)
    d.x("DELETE FROM announcements WHERE id=?", (retry_aid,))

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
    check("directory sweep pushes every mirror kind then finishes each", dir_ok and kinds == {"bots", "users", "chats", "blocklist", "state", "announcements"}
          and {p[1]["kind"] for p in dir_posts if p[0].endswith("/finish")} == kinds)
    check("directory marks the main bot and clones", any(b["isMain"] for b in bots_rows) and any(b["botId"] == 202 and not b["isMain"] and b["userCount"] >= 2 for b in bots_rows))
    check("clone bot rows carry the owner tag", any(b["botId"] == 202 and b["ownerId"] == 101 and b["ownerLabel"] == "@ada" for b in bots_rows))
    block_rows = [r for p in sync if p[1]["kind"] == "blocklist" for r in p[1]["rows"]]
    check("blocklist mirror carries the imported entry", any(r["userId"] == 103 and r["reason"] == "web_import" for r in block_rows))
    state_rows = [r for p in sync if p[1]["kind"] == "state" for r in p[1]["rows"]]
    check("state mirror carries reduced mode and whitelist", len(state_rows) >= 1 and all(r == {"reduced": False, "whitelist": []} for r in state_rows))
    ann_rows = [r for p in sync if p[1]["kind"] == "announcements" for r in p[1]["rows"]]
    check("announcement mirror carries the inventory", len(ann_rows) >= 1 and all("snippet" in r and "audience" in r and "sent" in r for r in ann_rows))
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

            async def send_document(self, chat_id=None, document=None, **kw):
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

    async def helper_proxy_regressions():
        from guardbot import userbot
        from telethon.errors import FloodWaitError

        userbot._table()
        p1 = {"type": "socks5", "host": "proxy.example", "port": 1080, "user": "fixture-user", "pass": "fixture-pass"}
        p2 = {"type": "http", "host": "second.example", "port": 8080}
        label1, label2 = userbot._proxy_label(p1), userbot._proxy_label(p2)
        userbot.set_proxy_pool([p1, p2])
        public = await userbot.cmd_proxies_get({})
        check("proxy pool never returns stored credentials", "fixture-" not in json.dumps(public))
        check("proxy pool indicates authentication without disclosing it", public["proxies"][0]["hasAuth"])
        await userbot.cmd_proxies_set({"proxies": public["proxies"]})
        check("editing pool preserves hidden username and password", userbot.proxy_pool()[0]["pass"] == "fixture-pass")
        userbot.set_proxy_pool([])
        check("an intentionally empty proxy pool stays empty", userbot.proxy_pool() == [])
        check("empty auto pool does not choose a direct route", await userbot._pick_proxy() is None)
        userbot.set_proxy_pool([p1, p2])

        async def probe(p, timeout=0):
            return {"ok": True, "proxy": userbot._proxy_label(p), "latencyMs": 100 if p["host"] == p1["host"] else 200,
                    "verification": "telegram", "checkedAt": int(time.time())}

        async def discovery_probe(p, timeout=0):
            result = await probe(p)
            stats = d.kv_get("userbot:proxy_checks", {}) or {}
            stats[result["proxy"]] = result
            d.kv_set("userbot:proxy_checks", stats)
            return result

        async def candidate_probe(p, timeout=0):
            if p["host"] == "dead.example":
                return None
            return {"proxy": p, "latencyMs": 100}

        userbot.set_proxy_pool([p1])
        dead = {"type": "http", "host": "dead.example", "port": 8080}
        with patch.object(userbot, "_fetch_proxy_candidates",
                          new=AsyncMock(return_value=[p2, dead])), \
                patch.object(userbot, "_probe_candidate", side_effect=candidate_probe), \
                patch.object(userbot, "_probe_proxy", side_effect=discovery_probe):
            imported = await userbot.cmd_proxies_set({"discover": True})
        check("discovery imports only freshly verified working proxies",
              imported["added"] == 1 and imported["working"] == 2 and len(userbot.proxy_pool()) == 2)
        check("discovery preserves existing private proxy credentials", userbot.proxy_pool()[0]["pass"] == "fixture-pass")
        check("verified discovery result survives pool persistence",
              userbot._proxy_ready(next(p["check"] for p in imported["proxies"] if p["host"] == p2["host"])))
        check("discovery reports fetched list size", imported["fetched"] == 2)
        with patch.object(userbot, "_fetch_proxy_candidates", new=AsyncMock(return_value=[p2])), \
                patch.object(userbot, "_probe_candidate", side_effect=candidate_probe), \
                patch.object(userbot, "_probe_proxy", side_effect=discovery_probe):
            existing = await userbot.cmd_proxies_set({"discover": True})
        check("discovery rechecks pool entries without duplicating them",
              existing["added"] == 0 and existing["working"] == 2 and len(userbot.proxy_pool()) == 2)
        with patch.object(userbot, "_fetch_proxy_candidates", new=AsyncMock(return_value=[])), \
                patch.object(userbot, "_probe_candidate", side_effect=candidate_probe), \
                patch.object(userbot, "_probe_proxy", side_effect=discovery_probe):
            empty_fetch = await userbot.cmd_proxies_set({"discover": True})
        check("a dead fetch source still rechecks the existing pool",
              empty_fetch["fetched"] == 0 and empty_fetch["working"] == 2)
        geo_map = {p2["host"]: {"cc": "PH", "name": "Philippines", "ts": int(time.time())},
                   "dead.example": {"cc": "DE", "name": "Germany", "ts": int(time.time())},
                   p1["host"]: {"cc": "US", "name": "United States", "ts": int(time.time())}}
        userbot.set_proxy_pool([p1, p2])
        userbot.set_proxy_pool([p1])
        with patch.object(userbot, "_fetch_proxy_candidates",
                          new=AsyncMock(return_value=[p2, dead])), \
                patch.object(userbot, "_geo_lookup", new=AsyncMock()), \
                patch.object(userbot, "_geo_cached", side_effect=lambda h: geo_map.get(h)), \
                patch.object(userbot, "_probe_candidate", side_effect=candidate_probe), \
                patch.object(userbot, "_probe_proxy", side_effect=discovery_probe):
            filtered = await userbot.cmd_proxies_set({"discover": True, "country": "PH"})
        check("country discovery imports only geolocated matches",
              filtered["added"] == 1 and filtered["country"] == "PH" and filtered["working"] == 1
              and userbot.proxy_pool()[-1]["host"] == p2["host"])
        userbot.set_proxy_pool([p1, {**p2, "countryCode": "", "countryName": ""}])

        class _FakeGeoResp:
            def __init__(self, rows): self._rows = rows
            def json(self): return self._rows

        class _FakeGeoHttp:
            def __init__(self, **kw): pass
            async def __aenter__(self): return self
            async def __aexit__(self, *a): return False
            async def post(self, url, json=None):
                return _FakeGeoResp([{"status": "success", "country": "Philippines", "countryCode": "PH"}
                                     for _ in (json or [])])

        with patch("httpx.AsyncClient", return_value=_FakeGeoHttp()):
            await userbot._geo_lookup(["8.8.8.8"])
        check("geo lookups are cached with country details",
              userbot._geo_cached("8.8.8.8")["cc"] == "PH")
        check("dial codes map a phone to its country",
              userbot._phone_country("+639085470270") == "PH"
              and userbot._phone_country("+14155552671") == "US"
              and userbot._phone_country("+9999999") is None)

        p3 = {"type": "http", "host": "ph.example", "port": 8080,
              "countryCode": "PH", "countryName": "Philippines"}
        userbot.set_proxy_pool([p1, p2, p3])
        with patch.object(userbot, "_geo_lookup", new=AsyncMock()), \
                patch.object(userbot, "_probe_candidate", side_effect=candidate_probe), \
                patch.object(userbot, "_probe_proxy", side_effect=discovery_probe):
            picked_ph = await userbot._pick_proxy(country="PH")
            picked_de = await userbot._pick_proxy(country="DE")
        check("country filtering selects only matching exits",
              userbot._proxy_label(picked_ph) == userbot._proxy_label(p3) and picked_de is None)
        userbot.set_proxy_pool([p1, {**p2, "countryCode": "", "countryName": ""}])

        with patch.object(userbot, "_probe_candidate", side_effect=candidate_probe), \
                patch.object(userbot, "_geo_lookup", new=AsyncMock()), \
                patch.object(userbot, "_probe_proxy", side_effect=probe):
            d.kv_set("userbot:last_proxy", label1)
            picked = await userbot._pick_proxy()
            check("automatic selection rotates among fast candidates", userbot._proxy_label(picked) == label2)
        with patch.object(userbot, "_probe_candidate", side_effect=candidate_probe), \
                patch.object(userbot, "_geo_lookup", new=AsyncMock()), \
                patch.object(userbot, "_probe_proxy", new=AsyncMock(return_value={"ok": True, "latencyMs": 6000})):
            check("automatic selection rejects slow proxies", await userbot._pick_proxy() is None)
        with patch.object(userbot, "_pick_proxy", new=AsyncMock(return_value=None)), patch.object(userbot, "_new_client") as factory:
            try:
                await userbot.cmd_start_login({"apiId": 123, "apiHash": "fixture", "phone": "+15550000000"})
                stopped = False
            except ValueError:
                stopped = True
            check("dead pool stops before creating any direct client", stopped and not factory.called)

        direct_client = SimpleNamespace(
            session=SimpleNamespace(save=lambda: "ds"),
            connect=AsyncMock(), disconnect=AsyncMock(),
            send_code_request=AsyncMock(return_value=SimpleNamespace(
                phone_code_hash="h", type=SimpleNamespace())),
            flood_sleep_threshold=0)
        with patch.object(userbot, "_pick_proxy", new=AsyncMock(return_value=None)), \
                patch.object(userbot, "_new_client", return_value=direct_client) as factory:
            out = await userbot.cmd_start_login({"apiId": 123, "apiHash": "fixture",
                                                 "phone": "+15550000002", "direct": True})
        check("an explicit direct login needs no proxy",
              bool(out.get("pendingId")) and out.get("proxy") == "Direct")
        check("the direct client is built with allow_direct",
              factory.call_args is not None and factory.call_args.kwargs.get("allow_direct") is True)
        out2 = await userbot.cmd_start_login({"apiId": 123, "apiHash": "fixture", "phone": "+15550000002"})
        check("a pending direct login is reused, not restarted",
              out2.get("reused") and out2.get("proxy") == "Direct" and out2.get("pendingId") == out["pendingId"])
        userbot._pending_drop(out["pendingId"])

        client = SimpleNamespace(session=SimpleNamespace(save=lambda: "fixture-session"),
                                 connect=AsyncMock(), disconnect=AsyncMock(),
                                 is_user_authorized=AsyncMock(return_value=True),
                                 get_me=AsyncMock(), sign_in=AsyncMock())
        me = SimpleNamespace(id=76543, first_name="Helper", username="helper")
        client.get_me.return_value = me
        pend = {"client": client, "api_id": 123, "api_hash": "fixture",
                "phone": "+15550000001", "phone_code_hash": "fixture-code",
                "created": time.time(), "proxy": p1}
        account = await userbot._persist_login(pend, me)
        aid = account["accountId"]
        row = userbot._row(aid)
        check("first login actually inserts account into SQLite", row["user_id"] == me.id and row["first_name"] == "Helper")
        check("account proxy retains optional credentials", json.loads(row["proxy"])["pass"] == "fixture-pass")
        check("first helper is named after its slot",
              row["slot"] == 1 and row["label"] == "Engganyo Helper 1")
        pend["account_id"] = aid
        again = await userbot._persist_login(pend, me)
        check("re-login updates the same row without deleting account", again["accountId"] == aid and
              len(d.q("SELECT id FROM userbot_accounts WHERE user_id=?", (me.id,))) == 1)
        second = await userbot._persist_login(
            dict(pend, account_id=None, phone="+15550000990",
                 client=SimpleNamespace(session=SimpleNamespace(save=lambda: "s2"))),
            SimpleNamespace(id=800002, first_name="Two", username="two"))
        check("the next helper takes the next number",
              userbot._row(second["accountId"])["slot"] == 2
              and userbot._row(second["accountId"])["label"] == "Engganyo Helper 2")
        bare = {"proxy": None, "id": 9, "label": "", "phone": "", "user_id": 1,
                "username": "", "first_name": "", "created": 0, "updated": 0}
        check("proxy-less account reports Direct as its login route",
              userbot._public_account({**bare, "status": "ready"})["proxy"] == "Direct")
        check("failed account still reports Proxy Required",
              userbot._public_account({**bare, "status": "proxy_required"})["proxy"] == "Proxy Required")
        await userbot.cmd_remove({"accountId": second["accountId"]})
        third = await userbot._persist_login(
            dict(pend, account_id=None, phone="+15550000991",
                 client=SimpleNamespace(session=SimpleNamespace(save=lambda: "s3"))),
            SimpleNamespace(id=800003, first_name="Three", username="three"))
        check("a removed helper's number is filled by the next login",
              userbot._row(third["accountId"])["slot"] == 2)
        d.x("UPDATE userbot_accounts SET status='banned' WHERE id=?", (third["accountId"],))
        fourth = await userbot._persist_login(
            dict(pend, account_id=None, phone="+15550000992",
                 client=SimpleNamespace(session=SimpleNamespace(save=lambda: "s4"))),
            SimpleNamespace(id=800004, first_name="Four", username="four"))
        check("a banned account releases its number for the next helper",
              userbot._row(fourth["accountId"])["slot"] == 2)
        renamed = await userbot.cmd_account_update({"accountId": aid, "label": "Main Helper"})
        check("rename keeps the account row and updates the label",
              renamed["account"]["accountId"] == aid and renamed["account"]["label"] == "Main Helper")
        check("an offline rename queues the profile push instead of lying",
              renamed["profileNameApplied"] in ("offline", "pending")
              and userbot._row(aid)["profile_pending"] == 1)

        # The pending profile applies the moment a session actually connects.
        apply_client = SimpleNamespace(
            session=SimpleNamespace(save=lambda: "fixture-session"),
            is_connected=lambda: True,
            connect=AsyncMock(), disconnect=AsyncMock(),
            is_user_authorized=AsyncMock(return_value=True),
            get_me=AsyncMock(return_value=SimpleNamespace(id=76543, restricted=False,
                                                          deleted=False, username="helper",
                                                          first_name="Main Helper",
                                                          restriction_reason=None)))
        with patch.object(userbot, "sync_profile", new=AsyncMock(return_value={"name": "Main Helper"})):
            userbot._clients[aid] = apply_client
            again = await userbot._connect(aid)
        check("a pending profile applies on the next successful connect",
              again is apply_client and userbot._row(aid)["profile_pending"] == 0
              and userbot._row(aid)["first_name"] == "Main Helper")

        with patch.object(userbot, "_new_client", return_value=apply_client):
            defaults_res = await userbot.cmd_defaults_set({"about": "fixture bio"})
            health_res = await userbot.cmd_health({})
        check("saving defaults marks operable accounts for a profile push",
              defaults_res["defaults"]["about"] == "fixture bio"
              and "appliedTo" in defaults_res and "pending" in defaults_res)
        check("health probes every linked account in one round",
              isinstance(health_res["checks"], list)
              and len(health_res["checks"]) == len(d.q("SELECT id FROM userbot_accounts")))
        # Reproduce the old JSON-inside-JSON pending row, then restore it.
        userbot._pending_save("fixture-pending", pend)
        d.x("UPDATE userbot_pending SET proxy=? WHERE id=?", (json.dumps(json.dumps(p1)), "fixture-pending"))
        with patch.object(userbot, "_new_client", return_value=client):
            restored = await userbot._pending_get("fixture-pending")
        userbot._pending_save("fixture-pending", restored)
        check("pending restore repairs nested proxy JSON across restarts",
              json.loads(d.one("SELECT proxy FROM userbot_pending WHERE id='fixture-pending'")["proxy"]) == p1)
        check("pending restore keeps re-login target", restored["account_id"] == aid)
        userbot._pending_drop("fixture-pending")
        out = await userbot.cmd_start_login({"accountId": aid, "keepProxy": True})
        check("healthy re-login reuses authorization without asking for code", out["connected"] and out["reused"])
        check("healthy re-login keeps current proxy pinned", out["proxy"] == label1)
        userbot._pending_drop("fixture-pending")
        userbot._pending_save("fixture-pending", pend)
        userbot._pending["fixture-pending"] = pend
        with patch.object(userbot, "sync_profile", new=AsyncMock(side_effect=RuntimeError("fixture"))):
            out = await userbot.cmd_submit_code({"pendingId": "fixture-pending", "code": "consumed"})
        check("authorized retry skips sign-in even after profile failure", out["connected"] and not client.sign_in.called)
        check("profile failure is reported without losing connected account", "error" in out["profileApplied"])
        check("successful retry removes pending login", d.one("SELECT id FROM userbot_pending WHERE id='fixture-pending'") is None)
        # The pool can change without mutating the account's pinned credentials.
        userbot.set_proxy_pool([p2])
        public = await userbot.cmd_proxies_get({})
        check("current proxy appears first even after removal from pool",
              public["proxies"][0]["host"] == p1["host"] and aid in public["proxies"][0]["accountIds"]
              and public["proxies"][0]["inPool"] is False)
        check("pool edits do not change a saved account proxy", userbot._row(aid)["proxy"] == row["proxy"])
        rejected = 0
        for invalid in ('"broken"', {}, {"type": "http"}):
            try:
                userbot._proxy_tuple(invalid)
            except (ValueError, TypeError):
                rejected += 1
        check("corrupt or incomplete proxy settings cannot fall back to direct", rejected == 3)

        new_client = SimpleNamespace(session=SimpleNamespace(save=lambda: "replacement-session"),
                                     connect=AsyncMock(), disconnect=AsyncMock(),
                                     is_user_authorized=AsyncMock(return_value=True),
                                     get_me=AsyncMock(return_value=None),
                                     send_code_request=AsyncMock(return_value=SimpleNamespace(phone_code_hash="new-hash", type=object())))
        # Reproduce a remotely revoked session whose Telethon auth flag is
        # still cached as true. get_me() returns None for unauthorized clients.
        client.is_user_authorized.return_value = True
        client.get_me.return_value = None
        with patch.object(userbot, "_new_client", return_value=new_client), patch.object(userbot, "_probe_proxy", side_effect=probe):
            started = await userbot.cmd_start_login({"accountId": aid, "keepProxy": True})
            reused = await userbot.cmd_start_login({"accountId": aid, "keepProxy": True})
        check("revoked account can re-login using stored credentials", started["pendingId"] and started["proxy"] == label1)
        check("cached authorization cannot falsely complete re-login",
              not started.get("connected") and new_client.disconnect.await_count >= 1)
        check("repeated start resumes pending login instead of requesting another code",
              reused["pendingId"] == started["pendingId"] and new_client.send_code_request.await_count == 1)
        check("re-login does not delete saved account while waiting for code", userbot._row(aid) is not None)
        new_client.send_code_request.side_effect = FloodWaitError(request=None, capture=120)
        with patch.object(userbot, "_new_client", return_value=new_client), patch.object(userbot, "_probe_proxy", side_effect=probe):
            try:
                await userbot.cmd_start_login({"apiId": 123, "apiHash": "fixture", "phone": "+15550000003", "proxyKey": label2})
            except ValueError:
                pass
        check("Telegram login FloodWait persists across restarts",
              d.kv_get("userbot:login_after:+15550000003", 0) >= int(time.time()) + 119)
        failing = SimpleNamespace(connect=AsyncMock(side_effect=OSError("offline")),
                                  disconnect=AsyncMock(), send_code_request=AsyncMock())
        new_client.send_code_request.side_effect = None
        new_client.send_code_request.reset_mock()
        with patch.object(userbot, "_pick_proxy", new=AsyncMock(side_effect=[p1, p2])), \
                patch.object(userbot, "_new_client", side_effect=[failing, new_client]):
            failover = await userbot.cmd_start_login({"apiId": 123, "apiHash": "fixture", "phone": "+15550000004"})
        check("connection failure rotates before requesting a code", failover["proxy"] == label2
              and not failing.send_code_request.called and new_client.send_code_request.await_count == 1)
        new_client.send_code_request.reset_mock()
        lazy_discoveries, pick_calls = [], []
        async def pick_seq(exclude=(), recheck=True, country=None):
            pick_calls.append(country)
            return None if len(pick_calls) == 1 else p1
        with patch.object(userbot, "_pick_proxy", side_effect=pick_seq), \
                patch.object(userbot, "cmd_proxies_set",
                             side_effect=lambda p: (lazy_discoveries.append(p), {"proxies": []})[1]), \
                patch.object(userbot, "_new_client", return_value=new_client):
            lazy = await userbot.cmd_start_login({"apiId": 123, "apiHash": "fixture", "phone": "+15550000042"})
        check("a login without an eligible proxy rescans fresh lists on the spot",
              bool(lazy.get("pendingId"))
              and lazy_discoveries == [{"discover": True, "country": "US"}])
        captured = {}
        async def pick_capture(exclude=(), recheck=True, country=None):
            captured["country"] = country
            return p1
        with patch.object(userbot, "_pick_proxy", side_effect=pick_capture), \
                patch.object(userbot, "_new_client", return_value=new_client):
            await userbot.cmd_start_login({"apiId": 123, "apiHash": "fixture", "phone": "+63900000111"})
        check("a +63 phone auto-derives a Philippines exit", captured["country"] == "PH")
        captured.clear()
        with patch.object(userbot, "_pick_proxy", side_effect=pick_capture), \
                patch.object(userbot, "_new_client", return_value=new_client):
            await userbot.cmd_start_login({"apiId": 123, "apiHash": "fixture", "phone": "+15550000999"})
        check("a US phone derives the United States exit", captured["country"] == "US")
        p_us = {"type": "http", "host": "us.example", "port": 8080, "countryCode": "US"}
        userbot.set_proxy_pool([p1, p2, p_us])
        with patch.object(userbot, "_geo_lookup", new=AsyncMock()), \
                patch.object(userbot, "_new_client") as factory:
            try:
                await userbot.cmd_start_login({"apiId": 123, "apiHash": "fixture", "phone": "+15550000007",
                                               "proxyKey": userbot._proxy_label(p_us), "country": "PH"})
                mismatched = False
            except ValueError:
                mismatched = True
            check("explicit country filter rejects a foreign exit before any client",
                  mismatched and not factory.called)
        p_dead = {"type": "http", "host": "dead2.example", "port": 8080}
        userbot.set_proxy_pool([p1, p_dead])
        d.kv_set("userbot:proxy_checks", {
            userbot._proxy_label(p_dead): {"ok": False, "fails": 5, "checkedAt": int(time.time())},
        })

        probes, discoveries = [], []
        async def banned_probe(p, timeout=0):
            probes.append(p)
            return {"ok": False}
        async def fake_discover(params):
            discoveries.append(params)
            return {"proxies": []}

        with patch.object(userbot, "_geo_lookup", new=AsyncMock()), \
                patch.object(userbot, "_probe_proxy", side_effect=banned_probe), \
                patch.object(userbot, "cmd_proxies_set", side_effect=fake_discover):
            await userbot._maintenance_once()
        check("maintenance evicts persistently dead unbound proxies",
              all(p["host"] != "dead2.example" for p in userbot.proxy_pool()))
        check("maintenance spends no proxy data between logins",
              not probes and not discoveries)
        check("untested pool entries are kept for login-time checks",
              any(p["host"] == p1["host"] for p in userbot.proxy_pool()))
        userbot.set_proxy_pool([p1, p2])
        new_client.send_code_request.reset_mock()
        with patch.object(userbot, "_new_client", return_value=new_client), patch.object(userbot, "_probe_proxy", side_effect=probe):
            parallel = await asyncio.gather(*[
                userbot.cmd_start_login({"apiId": 123, "apiHash": "fixture",
                                         "phone": "+15550000005", "proxyKey": label2})
                for _ in range(2)])
        check("simultaneous login clicks request exactly one code",
              parallel[0]["pendingId"] == parallel[1]["pendingId"] and
              new_client.send_code_request.await_count == 1)
        before = userbot._row(aid)["session"]
        try:
            await userbot._persist_login(pend, SimpleNamespace(id=999999, first_name="Other", username="other"))
            rejected_other = False
        except ValueError:
            rejected_other = True
        check("re-login cannot overwrite a different Telegram identity",
              rejected_other and userbot._row(aid)["session"] == before)
        check("revoked auth is not falsely reported as an account ban",
              userbot._auth_status(type("AuthKeyUnregisteredError", (Exception,), {})()) == "revoked")
        socket = SimpleNamespace(close=lambda: None)
        fake_proxy = SimpleNamespace(connect=AsyncMock(return_value=socket))
        with patch("python_socks.async_.asyncio.Proxy.create", return_value=fake_proxy), \
                patch.object(userbot, "_telegram_proxy_challenge", new=AsyncMock()):
            result = await userbot._probe_proxy(p1)
        check("proxy test persists timestamped results without credentials",
              result["ok"] and result["checkedAt"] and
              d.kv_get("userbot:proxy_checks", {})[label1] == result and
              "fixture-" not in json.dumps(result))
        try:
            userbot._new_client(123, "fixture")
            no_direct = False
        except ValueError:
            no_direct = True
        check("client factory blocks all proxy-less Helper sessions", no_direct)
        with patch.object(userbot, "_new_client") as factory:
            try:
                await userbot.cmd_start_login({"apiId": 123, "apiHash": "fixture",
                                               "phone": "+15550000006", "autoProxy": False})
                no_direct = False
            except ValueError:
                no_direct = True
        check("explicit direct login cannot create a client or send a code", no_direct and not factory.called)
        import socket as socket_module
        import struct

        async def challenge_fixture(matches):
            async def respond(reader, writer):
                request = await reader.readexactly(42)
                nonce = request[26:42] if matches else b"x" * 16
                body = struct.pack("<I", 0x05162463) + nonce + b"\0" * 40
                packet = struct.pack("<QQI", 0, 1, len(body)) + body
                writer.write(bytes([len(packet) // 4]) + packet)
                await writer.drain()
                writer.close()
            server = await asyncio.start_server(respond, "127.0.0.1", 0)
            async with server:
                sock = socket_module.socket()
                sock.setblocking(False)
                await asyncio.get_running_loop().sock_connect(sock, server.sockets[0].getsockname())
                proxy = SimpleNamespace(connect=AsyncMock(return_value=sock))
                try:
                    await asyncio.wait_for(userbot._telegram_proxy_challenge(proxy), 1)
                    return True
                except ValueError:
                    return False
        check("protocol probe accepts a matching Telegram nonce response", await challenge_fixture(True))
        check("an opened tunnel with an invalid Telegram response fails the probe", not await challenge_fixture(False))
        old_direct = dict(pend, proxy=None)
        userbot._pending["legacy-direct"] = old_direct
        resumed_direct = await userbot._pending_get("legacy-direct")
        check("a direct pending session resumes code or password submission",
              resumed_direct is old_direct)
        d.x("UPDATE userbot_accounts SET proxy=NULL,status='active' WHERE id=?", (aid,))
        userbot._clients.pop(aid, None)
        userbot._connect_last.pop(aid, None)
        client.is_connected = lambda: False
        client.is_user_authorized.return_value = True
        with patch.object(userbot, "_new_client", return_value=client) as factory:
            connected = await userbot._connect(aid)
        check("proxy-less legacy sessions still reconnect directly",
              connected is client and factory.called
              and factory.call_args.args[3] is None
              and factory.call_args.kwargs.get("allow_direct") is True
              and userbot._row(aid)["status"] == "active")
        saved = {"type": "socks5", "host": "sticky.example", "port": 1080}
        d.x("UPDATE userbot_accounts SET proxy=? WHERE id=?", (json.dumps(saved), aid))
        userbot._clients.pop(aid, None)
        userbot._connect_last.pop(aid, None)
        with patch.object(userbot, "_new_client", return_value=client) as factory:
            connected = await userbot._connect(aid)
        check("ops reconnect through the session's saved proxy, never direct",
              connected is client and factory.called
              and json.loads(factory.call_args.args[3]) == saved
              and factory.call_args.kwargs.get("allow_direct") is False)
        with patch.object(userbot, "_connect", new=AsyncMock(return_value=None)):
            roster_res = await userbot.member_roster(-100999)
        check("roster reports why no helper could read the group",
              roster_res["members"] is None and roster_res["reason"] == "offline")

        member_client = SimpleNamespace(
            get_entity=AsyncMock(return_value=SimpleNamespace()),
            get_me=AsyncMock(return_value=SimpleNamespace(id=row["user_id"])))
        with patch.object(userbot, "_connect", new=AsyncMock(return_value=member_client)), \
                patch.object(userbot, "_can_delete_all", new=AsyncMock(return_value=False)):
            wipe_res = await userbot._wipe_chat_now(-100999)
        check("wipe surfaces a promotable member helper",
              wipe_res["wiped"] is False and wipe_res["reason"] == "not_admin"
              and wipe_res.get("userId") in {r["user_id"] for r in d.q("SELECT user_id FROM userbot_accounts")})

        admin_me = SimpleNamespace(
            status="administrator",
            can_delete_messages=True, can_manage_chat=True, can_invite_users=True,
            can_promote_members=True, can_restrict_members=False,
            can_pin_messages=False, can_change_info=False,
            can_manage_video_chats=False)
        promoted = SimpleNamespace(
            id=555000111,
            get_chat_member=AsyncMock(return_value=admin_me),
            promote_chat_member=AsyncMock(return_value=True))
        check("bot promotes the helper with its own rights",
              await userbot.promote_in_chat(promoted, -100999, 76543) is True
              and promoted.promote_chat_member.call_args.kwargs.get("can_delete_messages") is True
              and promoted.promote_chat_member.call_args.kwargs.get("can_manage_chat") is True)
        promoted.get_chat_member = AsyncMock(return_value=SimpleNamespace(status="creator"))
        check("creator-owned chat promotes the helper to full admin",
              await userbot.promote_in_chat(promoted, -100999, 76543) is True
              and promoted.promote_chat_member.call_args.kwargs.get("can_promote_members") is True)
        no_promote_me = SimpleNamespace(
            status="administrator", can_promote_members=False,
            can_delete_messages=True)
        promoted.get_chat_member = AsyncMock(return_value=no_promote_me)
        promoted.promote_chat_member = AsyncMock(return_value=True)
        check("bot without Add admins is surfaced, not attempted",
              await userbot.promote_in_chat(promoted, -100999, 76543) == "no_rights"
              and not promoted.promote_chat_member.called)
        promoted.get_chat_member = AsyncMock(return_value=SimpleNamespace(status="creator"))
        promoted.promote_chat_member = AsyncMock(side_effect=RuntimeError("not enough rights"))
        check("rights rejection is surfaced as no_rights",
              await userbot.promote_in_chat(promoted, -100999, 76543) == "no_rights")
        promoted.promote_chat_member = AsyncMock(side_effect=RuntimeError("peer id invalid"))
        check("other promote failure is reported not raised",
              await userbot.promote_in_chat(promoted, -100999, 76543) is False)

        join_calls = []

        class _CallableCli:
            async def __call__(self, req):
                join_calls.append(type(req).__name__)
                return SimpleNamespace()

        with patch.object(userbot, "_connect", new=AsyncMock(return_value=_CallableCli())):
            check("helper joins a chat through a bot invite link",
                  await userbot.join_chat(aid, "https://t.me/+abcdef")
                  and join_calls == ["ImportChatInviteRequest"])
        with patch.object(userbot, "_connect", new=AsyncMock(return_value=None)):
            check("offline helper cannot join a chat", not await userbot.join_chat(aid, "https://t.me/+x"))
        kicked = SimpleNamespace(
            ban_chat_member=AsyncMock(return_value=True),
            unban_chat_member=AsyncMock(return_value=True))
        check("bot kicks a borrowed helper out after ops",
              await userbot.kick_from_chat(kicked, -100999, 76543) is True
              and kicked.ban_chat_member.called and kicked.unban_chat_member.called)
        kicked.ban_chat_member = AsyncMock(side_effect=RuntimeError("nope"))
        check("kick failure is reported not raised",
              await userbot.kick_from_chat(kicked, -100999, 76543) is False)

        from telethon.tl import types as _tl_types

        tag_members = [SimpleNamespace(id=2000 + i, first_name=f"U{i}", username=None, bot=False)
                       for i in range(5)]
        chat_entity = _tl_types.Chat(id=1, title="g", photo=None, date=None,
                                     participants_count=5, version=1)

        class _RosterCli:
            entity = chat_entity

            async def get_entity(self, cid):
                return self.entity

            async def __call__(self, req):
                from telethon import functions
                if isinstance(req, functions.messages.GetFullChatRequest):
                    return SimpleNamespace(
                        users=tag_members,
                        full_chat=SimpleNamespace(participants=SimpleNamespace(
                            participants=[object()] * len(tag_members))))
                if isinstance(req, functions.messages.ImportChatInviteRequest):
                    return SimpleNamespace()
                return SimpleNamespace()

        tag_bot = SimpleNamespace(
            id=555000111,
            get_chat_member_count=AsyncMock(return_value=5),
            create_chat_invite_link=AsyncMock(),
            get_chat_member=AsyncMock(return_value=SimpleNamespace(status="creator")),
            promote_chat_member=AsyncMock(return_value=True))
        with patch.object(userbot, "_connect", new=AsyncMock(return_value=_RosterCli())), \
                patch.object(userbot, "_save_session"):
            tag_res = await userbot.tag_roster(tag_bot, -100999)
        check("tag roster returns the real member list",
              len(tag_res["members"]) == 5 and tag_res["reason"] is None
              and not tag_bot.create_chat_invite_link.called
              and not tag_bot.promote_chat_member.called)

        tag_bot2 = SimpleNamespace(
            id=555000111,
            get_chat_member_count=AsyncMock(return_value=100),
            create_chat_invite_link=AsyncMock(),
            get_chat_member=AsyncMock(return_value=SimpleNamespace(status="creator")),
            promote_chat_member=AsyncMock(return_value=True))
        with patch.object(userbot, "_connect", new=AsyncMock(return_value=_RosterCli())), \
                patch.object(userbot, "_save_session"):
            tag_res2 = await userbot.tag_roster(tag_bot2, -100999)
        check("short roster triggers promote then a re-fetch",
              len(tag_res2["members"]) == 5 and tag_res2["partial"] is True
              and tag_res2["promoted"] is True and tag_bot2.promote_chat_member.called)

        class _JoinFirstCli(_RosterCli):
            def __init__(self):
                self.seen = 0

            async def get_entity(self, cid):
                self.seen += 1
                if self.seen == 1:
                    raise ValueError("no peer")
                return self.entity

        tag_bot3 = SimpleNamespace(
            id=555000111,
            get_chat_member_count=AsyncMock(return_value=5),
            create_chat_invite_link=AsyncMock(
                return_value=SimpleNamespace(invite_link="https://t.me/+zz9")),
            get_chat_member=AsyncMock(side_effect=lambda cid, uid: SimpleNamespace(
                status="left" if uid in userbot.linked_user_ids() else "creator")),
            promote_chat_member=AsyncMock(return_value=True))
        with patch.object(userbot, "_connect", new=AsyncMock(return_value=_JoinFirstCli())), \
                patch.object(userbot, "_save_session"):
            tag_res3 = await userbot.tag_roster(tag_bot3, -100999)
        check("helper not in the group is pulled in via bot invite",
              len(tag_res3["members"]) == 5 and tag_res3["invited"] is True
              and tag_bot3.create_chat_invite_link.called)

        class _StaleCli(_RosterCli):
            """Entity resolves from cache but the read is refused: the account
            is not really inside. Only joining makes the fetch work."""
            joined = False

            async def __call__(self, req):
                from telethon import functions
                if isinstance(req, functions.messages.ImportChatInviteRequest):
                    self.joined = True
                    return SimpleNamespace()
                if isinstance(req, functions.messages.GetFullChatRequest):
                    if not self.joined:
                        raise ValueError("UserNotParticipant")
                return await super().__call__(req)

        tag_bot5 = SimpleNamespace(
            id=555000111,
            get_chat_member_count=AsyncMock(return_value=5),
            create_chat_invite_link=AsyncMock(
                return_value=SimpleNamespace(invite_link="https://t.me/+st1")),
            get_chat_member=AsyncMock(side_effect=lambda cid, uid: SimpleNamespace(
                status="left" if uid in userbot.linked_user_ids() else "creator")),
            promote_chat_member=AsyncMock(return_value=True))
        with patch.object(userbot, "_connect", new=AsyncMock(return_value=_StaleCli())), \
                patch.object(userbot, "_save_session"):
            tag_res5 = await userbot.tag_roster(tag_bot5, -100999)
        check("resolvable-but-not-member helper rejoins and reads the roster",
              len(tag_res5["members"]) == 5 and tag_res5["invited"] is True
              and tag_bot5.create_chat_invite_link.called)

        chan_entity = _tl_types.Channel(id=1, title="c", photo=None, date=None)

        class _ChanRosterCli(_RosterCli):
            entity = chan_entity

            async def __call__(self, req):
                from telethon import functions
                if isinstance(req, functions.channels.GetFullChannelRequest):
                    return SimpleNamespace(full_chat=SimpleNamespace(participants_count=5))
                if isinstance(req, functions.channels.GetParticipantsRequest):
                    return SimpleNamespace(users=tag_members)
                return SimpleNamespace()

        tag_bot6 = SimpleNamespace(
            id=555000111,
            get_chat_member_count=AsyncMock(return_value=5),
            create_chat_invite_link=AsyncMock(),
            get_chat_member=AsyncMock(side_effect=lambda cid, uid: SimpleNamespace(
                status="creator" if uid == tag_bot6.id else "member")),
            promote_chat_member=AsyncMock(return_value=True))
        with patch.object(userbot, "_connect", new=AsyncMock(return_value=_ChanRosterCli())), \
                patch.object(userbot, "_save_session"):
            tag_res6 = await userbot.tag_roster(tag_bot6, -100999)
        check("full roster still promotes a plain-member helper",
              len(tag_res6["members"]) == 5 and tag_res6["promoted"] is True
              and tag_bot6.promote_chat_member.called)

        class _NoPeerCli(_RosterCli):
            async def get_entity(self, cid):
                raise ValueError("no peer")

        tag_bot4 = SimpleNamespace(
            id=555000111,
            get_chat_member_count=AsyncMock(return_value=100),
            create_chat_invite_link=AsyncMock(
                side_effect=RuntimeError("not enough rights to create link")),
            get_chat_member=AsyncMock(side_effect=lambda cid, uid: SimpleNamespace(
                status="left" if uid in userbot.linked_user_ids() else "creator")),
            promote_chat_member=AsyncMock(return_value=True))
        with patch.object(userbot, "_connect", new=AsyncMock(return_value=_NoPeerCli())), \
                patch.object(userbot, "_save_session"):
            tag_res4 = await userbot.tag_roster(tag_bot4, -100999)
        check("bot without invite rights is surfaced",
              tag_res4["members"] is None and tag_res4["reason"] == "no_invite")

        op_ids = [r["id"] for r in userbot._operable_rows()]
        starts = [userbot._work_rows()[0]["id"] for _ in range(len(op_ids))]
        check("consecutive ops rotate the starting helper",
              len(op_ids) >= 2 and set(starts) == set(op_ids))

        helper_ids = sorted(userbot.linked_user_ids())
        h_keep, h_dup = helper_ids[0], helper_ids[1]
        kicked = []
        dedupe_bot = SimpleNamespace(
            get_chat_member=AsyncMock(side_effect=lambda cid, uid: SimpleNamespace(
                status="member" if uid == h_keep else "left")),
            ban_chat_member=AsyncMock(side_effect=lambda cid, uid: kicked.append(uid)),
            unban_chat_member=AsyncMock(return_value=True))
        dup_msg = SimpleNamespace(
            chat_id=-1001, left_chat_member=None, delete=AsyncMock(),
            new_chat_members=(SimpleNamespace(id=h_dup),))
        await userbot._on_helper_service_msg(
            SimpleNamespace(effective_message=dup_msg), SimpleNamespace(bot=dedupe_bot))
        check("a second helper joining a covered chat is removed",
              kicked == [h_dup] and dup_msg.delete.called)

        kicked.clear()
        lone_bot = SimpleNamespace(
            get_chat_member=AsyncMock(return_value=SimpleNamespace(status="left")),
            ban_chat_member=AsyncMock(side_effect=lambda cid, uid: kicked.append(uid)),
            unban_chat_member=AsyncMock(return_value=True))
        lone_msg = SimpleNamespace(
            chat_id=-1001, left_chat_member=None, delete=AsyncMock(),
            new_chat_members=(SimpleNamespace(id=h_dup),))
        await userbot._on_helper_service_msg(
            SimpleNamespace(effective_message=lone_msg), SimpleNamespace(bot=lone_bot))
        check("a helper joining a chat no helper covers stays",
              not kicked and lone_msg.delete.called)

        kicked.clear()
        from guardbot import voice as _voice
        _voice._call_owner[-1001] = (0, h_dup)
        try:
            await userbot._on_helper_service_msg(
                SimpleNamespace(effective_message=dup_msg), SimpleNamespace(bot=dedupe_bot))
        finally:
            _voice._call_owner.pop(-1001, None)
        check("the voice call owner stays - the covering helper leaves instead",
              kicked == [h_keep])

        stray_left = []

        class _StrayCli:
            def iter_dialogs(self):
                async def gen():
                    for did, grp in ((-1001, True), (-2002, True), (-100555, True), (42, False)):
                        yield SimpleNamespace(id=did, is_group=grp, is_channel=False,
                                              name=str(did), entity=SimpleNamespace(id=did))
                return gen()

            async def delete_dialog(self, entity):
                stray_left.append(entity.id)

        with patch.object(userbot, "_connect", new=AsyncMock(return_value=_StrayCli())):
            await userbot.helper_sweep_job()
        check("stray groups are left while managed chats and DMs stay",
              stray_left and set(stray_left) == {-100555})

        kicked.clear()
        sweep_ctx = SimpleNamespace(bot=SimpleNamespace(
            get_chat_member=AsyncMock(return_value=SimpleNamespace(status="member")),
            ban_chat_member=AsyncMock(side_effect=lambda cid, uid: kicked.append(uid)),
            unban_chat_member=AsyncMock(return_value=True)))
        with patch.object(userbot, "_connect", new=AsyncMock(return_value=_StrayCli())):
            await userbot.helper_sweep_job(sweep_ctx)
        check("the sweep kicks doubled helpers out of every managed chat",
              len(kicked) == 2 * (len(helper_ids) - 1))

        kicked_pairs = []
        _voice._call_owner[-1001] = (0, h_dup)
        sweep_ctx2 = SimpleNamespace(bot=SimpleNamespace(
            get_chat_member=AsyncMock(return_value=SimpleNamespace(status="member")),
            ban_chat_member=AsyncMock(side_effect=lambda cid, uid: kicked_pairs.append((cid, uid))),
            unban_chat_member=AsyncMock(return_value=True)))
        try:
            with patch.object(userbot, "_connect", new=AsyncMock(return_value=_StrayCli())):
                await userbot.helper_sweep_job(sweep_ctx2)
        finally:
            _voice._call_owner.pop(-1001, None)
        check("the sweep keeps the call owner and kicks everyone else",
              (-1001, h_keep) in kicked_pairs and (-1001, h_dup) not in kicked_pairs
              and (-2002, h_dup) in kicked_pairs)

        deleted_batches = []
        live_ids = set(range(1, 8))

        class _SweepCli:
            async def get_entity(self, cid):
                return SimpleNamespace()  # basic group -> sweep path

            async def get_me(self):
                return SimpleNamespace(id=row["user_id"])

            def iter_messages(self, entity, min_id=0):
                async def gen():
                    for mid in sorted(live_ids, reverse=True):
                        yield SimpleNamespace(id=mid)
                return gen()

            async def delete_messages(self, entity, ids, revoke=True):
                deleted_batches.append(list(ids))
                live_ids.difference_update(ids)
                return SimpleNamespace(pts_count=len(ids))

        with patch.object(userbot, "_connect", new=AsyncMock(return_value=_SweepCli())), \
                patch.object(userbot, "_can_delete_all", new=AsyncMock(return_value=True)), \
                patch.object(userbot, "_save_session"):
            sweep_res = await userbot._wipe_chat_now(-100999, keep_ids={5})
        check("wipe keeps the progress message and deletes every other id",
              sweep_res["wiped"] is True
              and all(5 not in b for b in deleted_batches)
              and set().union(*deleted_batches) == {1, 2, 3, 4, 6, 7})

        class _ChanCli(_SweepCli):
            calls = []

            async def get_entity(self, cid):
                from telethon.tl import types
                return types.Channel(id=1, title="c", photo=None, date=None)

            async def __call__(self, req):
                from telethon import functions
                _ChanCli.calls.append(type(req).__name__)
                if isinstance(req, functions.channels.DeleteHistoryRequest):
                    deleted_batches.append(("history", req.max_id))
                return SimpleNamespace()

        deleted_batches.clear()
        _ChanCli.calls.clear()
        with patch.object(userbot, "_connect", new=AsyncMock(return_value=_ChanCli())), \
                patch.object(userbot, "_can_delete_all", new=AsyncMock(return_value=True)), \
                patch.object(userbot, "_save_session"):
            chan_res = await userbot._wipe_chat_now(-100999, keep_ids={5})
        check("channel wipe pauses history just under the kept message",
              chan_res["wiped"] is True
              and ("history", 4) in deleted_batches
              and all(5 not in b for b in deleted_batches if isinstance(b[0], int)))
        check("wipe clears pinned messages so nothing survives pinned",
              "UnpinAllMessagesRequest" in _ChanCli.calls)

        userbot._helper_uid_cache["at"] = 0.0
        helper_id = row["user_id"]
        svc = SimpleNamespace(
            new_chat_members=[SimpleNamespace(id=helper_id)],
            left_chat_member=None,
            delete=AsyncMock())
        await userbot._on_helper_service_msg(SimpleNamespace(effective_message=svc), None)
        check("helper join notice is swept", svc.delete.called)
        svc2 = SimpleNamespace(
            new_chat_members=[],
            left_chat_member=SimpleNamespace(id=helper_id + 4242),
            delete=AsyncMock())
        await userbot._on_helper_service_msg(SimpleNamespace(effective_message=svc2), None)
        check("unrelated member notices are left alone", not svc2.delete.called)

        userbot._pending.clear()
        userbot._clients.clear()
        userbot._account_locks.clear()

    asyncio.run(helper_proxy_regressions())

    repo_root = Path(__file__).resolve().parents[3]
    dto_text = (repo_root / "apps/api/src/modules/telegram/telegram-admin.dto.ts").read_text(encoding="utf-8")
    api_types = set(re.findall(r"'([A-Z][A-Z0-9_]+)'", dto_text.split("as const", 1)[0]))
    bot_types = set(admin_bridge.HANDLERS)
    web_text = "".join(p.read_text(encoding="utf-8") for p in (repo_root / "apps/web/src/app/(admin)/admin/telegrambot").glob("*.tsx"))
    web_types = set(re.findall(r"type=\"([A-Z][A-Z0-9_]+)\"", web_text))
    web_types |= set(re.findall(r"type: '([A-Z][A-Z0-9_]+)'", web_text))
    web_types |= set(re.findall(r"run\('([A-Z][A-Z0-9_]+)'", web_text))
    check("platform contract exposes every bot handler", api_types == bot_types)
    check("web admin references every contract command", api_types == web_types)
    database.get().con.close()

print(f"{len(PASS)} passed, {len(FAIL)} failed")
sys.exit(1 if FAIL else 0)
