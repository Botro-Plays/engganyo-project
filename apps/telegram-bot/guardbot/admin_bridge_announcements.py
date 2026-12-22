"""Announcement composer and delivery operations for the website admin bridge.

Web "send now" commands are persisted as durable rows in web_delivery_jobs
before any in-memory runner is scheduled, so a process crash cannot strand a
command in a started-but-undelivered state. On startup the bridge resumes
every unfinished job. Per-target outcomes are checkpointed in the job row as
delivery proceeds; resumed jobs skip already-attempted targets and re-send
only unconfirmed ones. Telegram cannot confirm whether a send that was in
flight during a crash reached the recipient, so delivery is at-least-once
per target, never exactly-once. Job state is inspectable through
ANNOUNCEMENT_DELIVERY_GET.
"""

from __future__ import annotations

import asyncio
import json
import re
import time
from typing import Any

from . import config, database, directory_sync

MEDIA_TYPES = {"photo", "video", "animation", "document", "audio"}
EVERY_CHOICES = {1, 2, 3, 5, 10, 20}


def _int(params: dict, key: str) -> int:
    try:
        value = int(params.get(key) or 0)
    except (TypeError, ValueError):
        value = 0
    if not value:
        raise ValueError(f"{key} is required")
    return value


def _json(raw, default):
    try:
        return json.loads(raw) if raw else default
    except (TypeError, ValueError):
        return default


def _media(params: dict) -> dict | None:
    attachment = str(params.get("attachmentId") or "").strip()
    if attachment:
        if not re.fullmatch(r"[a-z0-9]{20,40}", attachment):
            raise ValueError("attachmentId must be an uploaded attachment id")
        media_type = str(params.get("mediaType") or "document")
        if media_type not in MEDIA_TYPES:
            raise ValueError(f"mediaType must be one of {sorted(MEDIA_TYPES)}")
        return {"type": media_type, "id": "webfile:" + attachment}
    url = str(params.get("mediaUrl") or "").strip()
    if not url:
        return None
    if not url.startswith("https://") or len(url) > 1500:
        raise ValueError("mediaUrl must be a public https URL up to 1500 characters")
    media_type = str(params.get("mediaType") or "photo")
    if media_type not in MEDIA_TYPES:
        raise ValueError(f"mediaType must be one of {sorted(MEDIA_TYPES)}")
    return {"type": media_type, "id": url}


def _selection(params: dict, key: str) -> list:
    raw = params.get(key)
    if not isinstance(raw, list):
        raise ValueError(f"{key} must be a list")
    out = []
    for item in raw[:500]:
        if item == "all":
            out.append("all")
        else:
            try:
                out.append(int(item))
            except (TypeError, ValueError):
                continue
    if "all" in out:
        return ["all"]
    return sorted(set(out))


def _user_selection(params: dict, key: str = "users") -> list:
    """Picked people as "botId:userId" strings. Missing means no narrowing; "all" is not valid here."""
    raw = params.get(key)
    if raw is None:
        return []
    if not isinstance(raw, list):
        raise ValueError(f"{key} must be a list")
    out = set()
    for item in raw[:3000]:
        try:
            bot_id, user_id = (int(x) for x in str(item).split(":", 1))
        except ValueError:
            continue
        if bot_id > 0 and user_id > 0:
            out.add(f"{bot_id}:{user_id}")
    return sorted(out)


def _reject_channels(params: dict) -> None:
    if params.get("channels"):
        raise ValueError("channels are never announced to; only groups (via /mentionall) and private chats are targets")


def _has_explicit_groups(groups: list) -> bool:
    """Mention mode needs named groups. The send-now "all" sentinel is not explicit."""
    return any(str(group) != "all" for group in groups)


def _validate_content(params: dict, allow_empty: bool = False) -> dict:
    text = str(params.get("text") or "")[:10000]
    buttons = "" if params.get("clearButtons") else str(params.get("buttons") or "")[:8000]
    media = _media(params)
    if not allow_empty and not text and not media:
        raise ValueError("text or mediaUrl is required")
    data = {"text": text, "media": media}
    if "buttons" in params or params.get("clearButtons"):
        data["buttons"] = buttons
    return data


def _row(aid: int):
    return database.get().one("SELECT * FROM announcements WHERE id=?", (aid,))


def _effect_key(command: dict) -> str:
    return f"webcmd:{command.get('commandId') or 'missing'}"


def _prior_effect(command: dict):
    if not command.get("commandId"):
        return None
    return database.get().kv_get(_effect_key(command), None)


def _store_effect(command: dict, result: dict):
    if command.get("commandId"):
        database.get().kv_set(_effect_key(command), result)


def announcement_options(params: dict, ctx) -> dict:
    from .handlers.announcements import _all_channels, _all_groups, _catalog
    if ctx is None:
        raise ValueError("Telegram runtime is unavailable")
    bots = [{"botId": bot_id, "label": label} for bot_id, label in _catalog(ctx)]
    groups = [{"chatId": g["chat_id"], "title": g["title"], "memberCount": g["member_count"], "botId": g["bot_id"]} for g in _all_groups()]
    channels = [{"chatId": c["chat_id"], "title": c["title"], "memberCount": c["member_count"], "botId": c["bot_id"], "announceable": False} for c in _all_channels()]
    return {"bots": bots, "groups": groups, "channels": channels, "everyChoices": sorted(EVERY_CHOICES), "mediaTypes": sorted(MEDIA_TYPES)}


def _job_public(job) -> dict:
    progress = _json(job["progress"], {})
    done_map = progress.get("done") or {}
    return {
        "jobId": job["id"],
        "commandId": job["command_id"],
        "status": job["status"],
        "attempt": job["attempt"],
        "targetsDone": len(done_map),
        "targetsOk": sum(1 for v in done_map.values() if v == "ok"),
        "targetsBad": sum(1 for v in done_map.values() if v == "bad"),
        "resumed": bool(progress.get("resumed")),
        "error": job["error"],
        "createdAt": job["created_at"],
        "startedAt": job["started_at"],
        "finishedAt": job["finished_at"],
        "updatedAt": job["updated_at"],
    }


def announcement_delivery_get(params: dict) -> dict:
    aid = _int(params, "announcementId")
    row = _row(aid)
    jobs = database.get().q(
        "SELECT * FROM web_delivery_jobs WHERE announcement_id=? ORDER BY id DESC LIMIT 10", (aid,))
    latest = _job_public(jobs[0]) if jobs else database.get().kv_get(f"web_delivery:{aid}", None)
    return {"delivery": {
        "announcementId": aid,
        "exists": bool(row),
        "sent": row["sent"] if row else 0,
        "failed": row["failed"] if row else 0,
        "shown": row["shown"] if row else 0,
        "lastAt": row["last_at"] if row else 0,
        "webRun": latest,
        "jobs": [_job_public(j) for j in jobs],
    }}


def announcement_create(params: dict, ctx, command: dict) -> dict:
    prior = _prior_effect(command)
    if prior:
        return {**prior, "reused": True}
    data = _validate_content(params)
    bots = _selection(params, "bots")
    groups = _selection(params, "groups")
    users = _user_selection(params)
    _reject_channels(params)
    if not bots and not groups and not users:
        raise ValueError("select at least one bot audience, person, or group target")
    mention = bool(params.get("mentionEnabled"))
    if mention and not _has_explicit_groups(groups):
        raise ValueError("select explicit groups before enabling mention mode")
    every = int(params.get("every") or 1)
    if every not in EVERY_CHOICES:
        raise ValueError("every must be one of 1, 2, 3, 5, 10, 20")
    d = database.get()
    d.con.execute("BEGIN IMMEDIATE")
    try:
        aid = d.x(
            "INSERT INTO announcements(data,bots,groups,channels,users,dm,grp,active,created,by_admin,every) VALUES(?,?,?,'[]',?,0,?,1,?,0,?)",
            (json.dumps(data), json.dumps(bots), json.dumps(groups), json.dumps(users), 1 if mention else 0, int(time.time()), every))
        result = {"announcementId": aid, "created": True}
        if command.get("commandId"):
            d.x("INSERT INTO kv(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                (_effect_key(command), json.dumps(result)))
            d._kv_cache.pop(_effect_key(command), None)
        d.con.execute("COMMIT")
    except Exception:
        d.con.execute("ROLLBACK")
        raise
    directory_sync.kick(ctx)
    return result


def announcement_update_content(params: dict, ctx, command: dict) -> dict:
    aid = _int(params, "announcementId")
    row = _row(aid)
    if not row:
        raise ValueError("announcement not found")
    new_data = _validate_content(params, allow_empty=True)
    old = _json(row["data"], {})
    if not params.get("mediaUrl") and not params.get("attachmentId") and not params.get("removeMedia") and old.get("media"):
        new_data["media"] = old["media"]
    if params.get("removeMedia"):
        new_data["media"] = None
    if not new_data.get("text") and not new_data.get("media"):
        raise ValueError("text or media is required")
    if "buttons" not in new_data and old.get("buttons"):
        new_data["buttons"] = old["buttons"]
    database.get().x("UPDATE announcements SET data=? WHERE id=?", (json.dumps(new_data), aid))
    directory_sync.kick(ctx)
    return {"announcementId": aid, "updated": True}


def announcement_set_audience(params: dict, ctx) -> dict:
    aid = _int(params, "announcementId")
    row = _row(aid)
    if not row:
        raise ValueError("announcement not found")
    bots = _selection(params, "bots")
    groups = _selection(params, "groups")
    users = _user_selection(params) if "users" in params else _json(row["users"], []) if "users" in row.keys() else []
    _reject_channels(params)
    if not bots and not groups and not users:
        raise ValueError("select at least one bot audience, person, or group target")
    if row["grp"] and not _has_explicit_groups(groups):
        raise ValueError("select explicit groups or disable mention mode first")
    database.get().x("UPDATE announcements SET bots=?, groups=?, channels='[]', users=? WHERE id=?", (json.dumps(bots), json.dumps(groups), json.dumps(users), aid))
    directory_sync.kick(ctx)
    return {"announcementId": aid, "bots": bots, "groups": groups, "users": users, "channels": []}


def announcement_set_mention(params: dict, ctx) -> dict:
    aid = _int(params, "announcementId")
    row = _row(aid)
    if not row:
        raise ValueError("announcement not found")
    enabled = bool(params.get("enabled"))
    if enabled and not _has_explicit_groups(_json(row["groups"], [])):
        raise ValueError("select explicit groups before enabling mention mode")
    every = int(params.get("every") or 1)
    if every not in EVERY_CHOICES:
        raise ValueError("every must be one of 1, 2, 3, 5, 10, 20")
    database.get().x("UPDATE announcements SET grp=?, every=?, active=1 WHERE id=?", (1 if enabled else 0, every, aid))
    directory_sync.kick(ctx)
    return {"announcementId": aid, "enabled": enabled, "every": every}


def announcement_delete(params: dict, ctx) -> dict:
    aid = _int(params, "announcementId")
    database.get().x("DELETE FROM announcements WHERE id=?", (aid,))
    directory_sync.kick(ctx)
    return {"announcementId": aid, "deleted": True}


_RUNNING_JOBS: set[int] = set()


def _dispatch_delivery(ctx, job_id: int) -> None:
    """Schedule the in-memory runner for a durable job row (idempotent)."""
    if job_id in _RUNNING_JOBS:
        return
    _RUNNING_JOBS.add(job_id)

    async def runner():
        try:
            await _run_delivery_job(ctx, job_id)
        finally:
            _RUNNING_JOBS.discard(job_id)

    try:
        if getattr(ctx, "application", None) is not None:
            ctx.application.create_task(runner())
        else:
            asyncio.create_task(runner())
    except Exception:
        _RUNNING_JOBS.discard(job_id)
        raise


async def _run_delivery_job(ctx, job_id: int) -> None:
    """Resume or run a persisted delivery job, checkpointing every target."""
    from .handlers.announcements import _deliver
    d = database.get()
    job = d.one("SELECT * FROM web_delivery_jobs WHERE id=?", (job_id,))
    if not job or job["status"] not in ("queued", "running"):
        return
    progress = _json(job["progress"], {})
    done_map = progress.get("done") or {}
    skip = set(done_map)
    pre_ok = sum(1 for v in done_map.values() if v == "ok")
    pre_bad = sum(1 for v in done_map.values() if v == "bad")
    if job["status"] == "running":
        progress["resumed"] = True
    now = int(time.time())
    d.x("UPDATE web_delivery_jobs SET status='running', attempt=attempt+1, progress=?, started_at=?, updated_at=? WHERE id=?",
        (json.dumps(progress), now, now, job_id))
    aid = job["announcement_id"]

    def checkpoint(key: str, sent: bool) -> None:
        done_map[key] = "ok" if sent else "bad"
        progress["done"] = done_map
        database.get().x("UPDATE web_delivery_jobs SET progress=?, updated_at=? WHERE id=?",
                         (json.dumps(progress), int(time.time()), job_id))

    status, error = "done", None
    try:
        await _deliver(ctx, aid, job["report_chat"], checkpoint=checkpoint, skip=skip,
                       pre_counted_ok=pre_ok, pre_counted_bad=pre_bad)
    except Exception as e:  # noqa: BLE001 - delivery state must become inspectable
        status, error = "failed", str(e)[:300]
    now = int(time.time())
    d.x("UPDATE web_delivery_jobs SET status=?, error=?, progress=?, finished_at=?, updated_at=? WHERE id=?",
        (status, error, json.dumps(progress), now, now, job_id))
    database.get().kv_set(f"web_delivery:{aid}", {"status": status, "jobId": job_id, "finishedAt": now, "error": error})
    directory_sync.kick(ctx)


def recover_delivery_jobs(ctx) -> int:
    """Dispatch runners for every job a previous process left unfinished."""
    if ctx is None:
        return 0
    rows = database.get().q("SELECT id FROM web_delivery_jobs WHERE status IN ('queued','running')")
    for row in rows:
        _dispatch_delivery(ctx, row["id"])
    return len(rows)


async def announcement_send_now(params: dict, ctx, command: dict) -> dict:
    if ctx is None:
        raise ValueError("Telegram runtime is unavailable")
    aid = _int(params, "announcementId")
    row = _row(aid)
    if not row:
        raise ValueError("announcement not found")
    prior = _prior_effect(command)
    if prior:
        return {**prior, "reused": True}
    from .handlers.announcements import _dm_targets, _group_targets
    targets = _dm_targets(row, ctx)
    groups = _group_targets(row)
    people = sum(len(v) for v in targets.values())
    if not people:
        if row["grp"] and groups:
            # a mention announcement lives on /mentionall polling only: a manual resend has no
            # private targets, so it is a clean no-op rather than a hard error
            return {"announcementId": aid, "started": False, "jobId": None,
                    "people": 0, "groups": 0, "channels": 0,
                    "groupsViaMention": len(groups)}
        raise ValueError("pick bots or people first; groups receive announcements through /mentionall and channels are never posted to")
    report_chat = int(config.OWNER_IDS[0]) if config.OWNER_IDS else 0
    now = int(time.time())
    d = database.get()
    d.con.execute("BEGIN IMMEDIATE")
    try:
        job_id = d.x(
            "INSERT INTO web_delivery_jobs(command_id,announcement_id,status,report_chat,progress,created_at,updated_at)"
            " VALUES(?,?,'queued',?,'{}',?,?)",
            (command.get("commandId"), aid, report_chat, now, now))
        started = {"announcementId": aid, "started": True, "jobId": job_id,
                   "people": people, "groups": 0, "channels": 0,
                   "groupsViaMention": len(groups) if row["grp"] else 0}
        if command.get("commandId"):
            d.x("INSERT INTO kv(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                (_effect_key(command), json.dumps(started)))
            d._kv_cache.pop(_effect_key(command), None)
        d.con.execute("COMMIT")
    except Exception:
        d.con.execute("ROLLBACK")
        raise
    _dispatch_delivery(ctx, job_id)
    return started


READ_HANDLERS = {
    "ANNOUNCEMENT_OPTIONS_GET": announcement_options,
    "ANNOUNCEMENT_DELIVERY_GET": announcement_delivery_get,
}

MUTATION_HANDLERS = {
    "ANNOUNCEMENT_CREATE": announcement_create,
    "ANNOUNCEMENT_UPDATE_CONTENT": announcement_update_content,
    "ANNOUNCEMENT_SET_AUDIENCE": announcement_set_audience,
    "ANNOUNCEMENT_SET_MENTION": announcement_set_mention,
    "ANNOUNCEMENT_DELETE": announcement_delete,
    "ANNOUNCEMENT_SEND_NOW": announcement_send_now,
}
