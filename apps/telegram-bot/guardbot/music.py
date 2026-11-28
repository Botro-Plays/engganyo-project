"""YouTube audio playback for Telegram voice chats.

A bot account cannot join a voice chat. Playback is done by one configured user-account assistant
(MTProto session string), while this bot keeps commands, permissions and queues.
"""
from __future__ import annotations

import asyncio
import logging
import re
import time
from collections import deque
from dataclasses import dataclass, field

from . import config, database

log = logging.getLogger(__name__)
_YT_HOST = re.compile(r"^(?:https?://)?(?:www\.|m\.|music\.)?(?:youtube\.com|youtu\.be)/", re.I)
_URL = re.compile(r"^https?://", re.I)


class MusicError(Exception):
    def __init__(self, key: str, **params):
        super().__init__(key)
        self.key = key
        self.params = params


@dataclass
class Track:
    title: str
    stream_url: str
    webpage_url: str
    duration: int
    headers: dict | None
    requested_by: str
    requested_by_id: int
    fetched_at: float = field(default_factory=time.time)


@dataclass
class ChatState:
    current: Track | None = None
    queue: deque = field(default_factory=deque)
    paused: bool = False
    lock: asyncio.Lock = field(default_factory=asyncio.Lock)
    empty_since: float = 0.0
    started_at: float = 0.0


class MusicEngine:
    def __init__(self):
        self.client = None
        self.calls = None
        self.states: dict[int, ChatState] = {}
        self.start_error = ""
        self._start_lock = asyncio.Lock()

    def configured(self) -> bool:
        return bool(config.MUSIC_ENABLED and config.MUSIC_API_ID and config.MUSIC_API_HASH and config.MUSIC_ASSISTANT_SESSION)

    def _state(self, chat_id: int) -> ChatState:
        st = self.states.get(chat_id)
        if st is None:
            st = self.states[chat_id] = ChatState()
        return st

    async def start(self) -> bool:
        if not self.configured():
            self.start_error = "not_configured"
            return False
        if self.calls is not None:
            return True
        async with self._start_lock:
            if self.calls is not None:
                return True
            try:
                from pyrogram import Client
                from pytgcalls import PyTgCalls, filters
                from pytgcalls.types import StreamEnded
            except Exception as e:  # optional dependencies may not be installed in a lightweight checkout
                self.start_error = "missing_dependencies"
                log.warning("music dependencies unavailable: %s", type(e).__name__)
                return False
            try:
                client = Client("engganyo_music_assistant", api_id=config.MUSIC_API_ID, api_hash=config.MUSIC_API_HASH,
                                session_string=config.MUSIC_ASSISTANT_SESSION, in_memory=True, no_updates=False)
                calls = PyTgCalls(client)
                calls.on_update(filters.stream_end(StreamEnded.Type.AUDIO))(self._stream_ended)
                await calls.start()
                me = await client.get_me()
            except Exception as e:
                self.start_error = "assistant_start_failed"
                log.warning("music assistant did not start: %s", type(e).__name__)
                return False
            self.client, self.calls = client, calls
            self.start_error = ""
            log.info("music assistant @%s (%s) is ready", getattr(me, "username", None) or "-", getattr(me, "id", "-"))
            return True

    async def stop(self):
        for chat_id in list(self.states):
            try:
                await self.leave(chat_id)
            except Exception:
                pass
        if self.calls is not None:
            try:
                await self.client.stop()
            except Exception:
                pass
        self.client = self.calls = None

    async def _stream_ended(self, client, update):
        await self._advance(update.chat_id)

    def _ydl_query(self, query: str) -> str:
        q = query.strip()
        if _URL.match(q) and not _YT_HOST.match(q):
            raise MusicError("MUSIC_ONLY_YOUTUBE")
        return q if _YT_HOST.match(q) else "ytsearch1:" + q

    async def find_track(self, query: str, requester_name: str, requester_id: int) -> Track:
        target = self._ydl_query(query)

        def extract():
            from yt_dlp import YoutubeDL
            opts = {"quiet": True, "no_warnings": True, "noplaylist": True, "skip_download": True,
                    "format": "bestaudio/best", "socket_timeout": 20, "retries": 2,
                    "extract_flat": "discard_in_playlist"}
            with YoutubeDL(opts) as ydl:
                info = ydl.extract_info(target, download=False)
                if info and info.get("entries"):
                    info = next((x for x in info["entries"] if x), None)
                if info and info.get("_type") == "url" and info.get("url") and not info.get("formats"):
                    info = ydl.extract_info(info["url"], download=False)
            if not info:
                raise MusicError("MUSIC_NOT_FOUND")
            stream = info.get("url") or ""
            if not stream:
                for fmt in reversed(info.get("formats") or []):
                    if fmt.get("url") and fmt.get("acodec") != "none":
                        stream = fmt["url"]
                        break
            if not stream.startswith("http"):
                raise MusicError("MUSIC_NOT_FOUND")
            return Track(title=info.get("title") or "YouTube audio", stream_url=stream,
                         webpage_url=info.get("webpage_url") or info.get("original_url") or target,
                         duration=max(0, int(info.get("duration") or 0)), headers=info.get("http_headers"),
                         requested_by=requester_name, requested_by_id=requester_id)

        try:
            return await asyncio.to_thread(extract)
        except MusicError:
            raise
        except Exception as e:
            log.info("music search failed: %s", type(e).__name__)
            raise MusicError("MUSIC_NOT_FOUND") from e

    async def play(self, chat_id: int, track: Track, limit: int) -> tuple[str, int]:
        if not await self.start():
            raise MusicError("MUSIC_UNAVAILABLE")
        st = self._state(chat_id)
        async with st.lock:
            if st.current is not None or st.queue:
                if len(st.queue) >= limit:
                    raise MusicError("MUSIC_QUEUE_FULL", n=limit)
                st.queue.append(track)
                return "queued", len(st.queue)
            await self._start_track(chat_id, track)
            st.current = track
            st.paused = False
            st.empty_since = 0.0
            st.started_at = time.monotonic()
            return "playing", 0

    async def _refresh_track(self, track: Track):
        # YouTube stream URLs expire. A queued song is resolved again shortly before it plays.
        if time.time() - track.fetched_at < 3 * 3600 or not _YT_HOST.match(track.webpage_url):
            return
        fresh = await self.find_track(track.webpage_url, track.requested_by, track.requested_by_id)
        track.stream_url, track.headers, track.fetched_at = fresh.stream_url, fresh.headers, fresh.fetched_at

    async def _start_track(self, chat_id: int, track: Track):
        from pytgcalls.types import AudioQuality, GroupCallConfig, MediaStream
        await self._refresh_track(track)
        stream = MediaStream(track.stream_url, audio_parameters=AudioQuality.HIGH,
                             audio_flags=MediaStream.Flags.REQUIRED, video_flags=MediaStream.Flags.IGNORE,
                             headers=track.headers or None)
        try:
            await self.calls.play(chat_id, stream, config=GroupCallConfig(auto_start=True))
        except Exception as e:
            log.info("music play failed in %s: %s", chat_id, type(e).__name__)
            raise MusicError("MUSIC_JOIN_FAILED") from e
        try:
            volume = int(database.get().settings(chat_id)["music"].get("volume") or 100)
            if volume != 100:
                await self.calls.change_volume_call(chat_id, volume)
        except Exception:
            pass

    async def _advance(self, chat_id: int):
        st = self._state(chat_id)
        async with st.lock:
            if st.current:
                # A stream-end update can arrive late after /skip already replaced the source.
                # Do not kill the new song unless it has really reached its expected duration.
                played = None
                try:
                    played = await self.calls.time(chat_id)
                except Exception:
                    pass
                remaining = max(0, (st.current.duration or 0) - 2)
                if (played is not None and played < remaining) or time.monotonic() - st.started_at < remaining:
                    return
            while st.queue:
                track = st.queue.popleft()
                try:
                    await self._start_track(chat_id, track)
                    st.current = track
                    st.paused = False
                    st.started_at = time.monotonic()
                    return
                except MusicError:
                    continue
            st.current = None
            st.paused = False
            await self._schedule_idle_locked(chat_id, st)

    async def _schedule_idle_locked(self, chat_id: int, st: ChatState):
        st.empty_since = time.time()
        delay = config.MUSIC_IDLE_SECONDS
        if delay <= 0:
            await self._leave_locked(chat_id, st)
            return
        asyncio.get_running_loop().create_task(self._idle_leave(chat_id, st, st.empty_since))

    async def _idle_leave(self, chat_id: int, st: ChatState, token: float):
        await asyncio.sleep(config.MUSIC_IDLE_SECONDS)
        if self.calls is None or self.states.get(chat_id) is not st or st.empty_since != token:
            return
        async with st.lock:
            if self.states.get(chat_id) is not st or st.current or st.queue or st.empty_since != token:
                return
            await self._leave_locked(chat_id, st)

    async def _leave_locked(self, chat_id: int, st: ChatState):
        try:
            await self.calls.leave_call(chat_id)
        except Exception:
            pass
        self.states.pop(chat_id, None)

    async def skip(self, chat_id: int) -> bool:
        if not await self.start():
            raise MusicError("MUSIC_UNAVAILABLE")
        st = self._state(chat_id)
        async with st.lock:
            if not st.current:
                return False
            last_error = None
            while st.queue:
                track = st.queue.popleft()
                try:
                    await self._start_track(chat_id, track)
                    st.current = track
                    st.paused = False
                    st.started_at = time.monotonic()
                    return True
                except MusicError as e:
                    last_error = e
            st.current = None
            st.paused = False
            await self._leave_locked(chat_id, st)
            if last_error is not None:
                raise last_error
            return True

    async def pause(self, chat_id: int) -> bool:
        st = self._state(chat_id)
        if not st.current or st.paused:
            return False
        if not await self.start():
            raise MusicError("MUSIC_UNAVAILABLE")
        try:
            ok = await self.calls.pause(chat_id)
        except Exception as e:
            raise MusicError("MUSIC_UNAVAILABLE") from e
        st.paused = bool(ok)
        return bool(ok)

    async def resume(self, chat_id: int) -> bool:
        st = self._state(chat_id)
        if not st.current or not st.paused:
            return False
        if not await self.start():
            raise MusicError("MUSIC_UNAVAILABLE")
        try:
            ok = await self.calls.resume(chat_id)
        except Exception as e:
            raise MusicError("MUSIC_UNAVAILABLE") from e
        st.paused = not bool(ok)
        return bool(ok)

    async def volume(self, chat_id: int, volume: int) -> bool:
        st = self._state(chat_id)
        if not st.current:
            return False
        if not await self.start():
            raise MusicError("MUSIC_UNAVAILABLE")
        try:
            await self.calls.change_volume_call(chat_id, volume)
        except Exception as e:
            raise MusicError("MUSIC_UNAVAILABLE") from e
        return True

    async def leave(self, chat_id: int) -> bool:
        st = self._state(chat_id)
        async with st.lock:
            had = bool(st.current or st.queue)
            st.current = None
            st.queue.clear()
            st.paused = False
            if self.calls is not None:
                await self._leave_locked(chat_id, st)
            else:
                self.states.pop(chat_id, None)
            return had

    def status(self, chat_id: int) -> tuple[Track | None, list[Track], bool]:
        st = self._state(chat_id)
        return st.current, list(st.queue), st.paused


engine = MusicEngine()
