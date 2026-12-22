"""Translations.

English is built in. Every other language is a file  locales/<code>.json  with two tables:
  "strings": {KEY: text}          messages sent by the bot (see strings_en.py)
  "ui":      {english text: text} menu texts, button labels and status words (looked up by their English text)
Missing entries fall back to English.  ``tools/build_locales.py`` generates the files (machine translation) and keeps
the hand-edited entries.

Special languages:
  * "variables" - every message is replaced by its STRING key (so admins can find what to /edit)
  * "custom"    - per-owner overrides edited with /edit KEY
"""
from __future__ import annotations

import json
import os
import logging
import re
import time
from contextvars import ContextVar

from . import config, database
from .strings_en import STRINGS as EN

log = logging.getLogger(__name__)
_strings: dict[str, dict] = {}
_ui: dict[str, dict] = {}
_ui_patterns: dict[str, list] = {}
LANG_NAMES = {"en": "English"}
CUR_LANG: ContextVar[str | None] = ContextVar("cur_lang", default=None)  # language of the user in a private chat
VIEW_LANG: ContextVar[str | None] = ContextVar("view_lang", default=None)  # the same, only while the person is in a private chat with the bot

# Language list with flags.
LANGS = [("en", "English"), ("tl", "Filipino"), ("it", "Italiano"), ("es", "Español"), ("pt", "Português"), ("de", "Deutsch"), ("fr", "Français"),
         ("ro", "Română"), ("nl", "Nederlands"), ("tr", "Türkçe"), ("zh", "简体中文"), ("zh-tw", "繁體中文"), ("uk", "Українська"),
         ("ru", "Русский"), ("kk", "Қазақ"), ("id", "Indonesia"), ("uz", "O'zbekcha"), ("uz-cyr", "Ўзбекча"), ("az", "Azərbaycanca"),
         ("ms", "Melayu"), ("so", "Soomaali"), ("sq", "Shqipe"), ("sr", "Srpski"), ("am", "Amharic"), ("el", "Ελληνικά"),
         ("ar", "العربية"), ("ko", "한국어"), ("fa", "پارسی"), ("ku", "کوردی"), ("hi", "हिंदी"), ("si", "සිංහල"), ("bn", "বাংলা"),
         ("ur", "اردو"), ("he", "עברית")]
FLAGS = {"en": "🇬🇧", "tl": "🇵🇭", "it": "🇮🇹", "es": "🇪🇸", "pt": "🇵🇹", "de": "🇩🇪", "fr": "🇫🇷", "ro": "🇷🇴", "nl": "🇳🇱", "tr": "🇹🇷", "zh": "🇨🇳",
         "zh-tw": "🇹🇼", "uk": "🇺🇦", "ru": "🇷🇺", "kk": "🇰🇿", "id": "🇮🇩", "uz": "🇺🇿", "uz-cyr": "🇺🇿", "az": "🇦🇿", "ms": "🇲🇾",
         "so": "🇸🇴", "sq": "🇦🇱", "sr": "🇷🇸", "am": "🇪🇹", "el": "🇬🇷", "ar": "🇸🇦", "ko": "🇰🇷", "fa": "🇮🇷", "ku": "☀️", "hi": "🇮🇳",
         "si": "🇱🇰", "bn": "🇧🇩", "ur": "🇵🇰", "he": "🇮🇱"}
# Telegram client language code -> our code (for users that never picked one)
CLIENT_MAP = {"zh-hans": "zh", "zh-hant": "zh-tw", "zh-cn": "zh", "zh-tw": "zh-tw", "pt-br": "pt", "iw": "he", "fil": "tl"}


def load_locales():
    _strings.clear()
    _ui.clear()
    _ui_patterns.clear()
    for f in config.LOCALES_DIR.glob("*.json"):
        try:
            data = json.loads(f.read_text(encoding="utf-8"))
            _strings[f.stem] = data.get("strings", {})
            # The locales are rebuilt: menu/label tables load unless GUARD_LANG_UI=0 turns them off.
            _ui[f.stem] = data.get("ui", {}) if os.getenv("GUARD_LANG_UI") != "0" else {}
            LANG_NAMES[f.stem] = data.get("_name", f.stem)
        except Exception as e:  # noqa
            log.warning("bad locale %s: %s", f, e)
    from . import core_ui  # hand-written words win over the machine translation
    for code, tbl in core_ui.CORE.items():
        _ui.setdefault(code, {}).update(tbl)
        _ui[code].update(core_ui.TEXTS.get(code, {}))
    core_ui.extend(_ui)


def available() -> dict[str, str]:
    return {**{c: f"{FLAGS.get(c, '')} {n}".strip() for c, n in LANGS}, "custom": "✏️ Custom", "variables": "🔣 Variables"}


def chat_lang(chat_id: int | None) -> tuple[str, int | None]:
    lang, owner = None, None
    if chat_id is not None and database.db is not None:
        r = database.get().chat(chat_id)
        if r:
            lang, owner = r["lang"], r["lang_owner"]
    if lang is None and chat_id is None:
        lang = CUR_LANG.get()
    return (lang or config.DEFAULT_LANG), owner


_ulang: dict = {}   # user_id -> (ts, code): one db hit per update is too much on busy chats


def user_lang(user) -> str:
    """Language of a user in private chat: his /lang choice, else his Telegram client language, else the default."""
    if user is None:
        return config.DEFAULT_LANG
    hit = _ulang.get(user.id)
    if hit is not None and time.time() - hit[0] < 300:
        return hit[1]
    try:
        r = database.get().one("SELECT lang FROM users WHERE user_id=?", (user.id,))
    except Exception:
        r = None
    code = (r["lang"] if r and r["lang"] else (getattr(user, "language_code", None) or "")).lower()
    code = CLIENT_MAP.get(code, code)
    if code not in _strings and code not in _ui:
        base = code.split("-")[0]
        code = base if (base in _strings or base in _ui) else config.DEFAULT_LANG
    if len(_ulang) > 100000:
        _ulang.clear()
    _ulang[user.id] = (time.time(), code)
    return code


def invalidate_user_lang(user_id: int):
    _ulang.pop(user_id, None)


def _lookup(lang: str, key: str, owner: int | None):
    if lang == "variables":
        return key
    if lang == "custom" and owner:
        r = database.get().one("SELECT text FROM lang_custom WHERE owner_id=? AND key=?", (owner, key))
        if r:
            return r["text"]
    if lang in _strings and key in _strings[lang]:
        return _strings[lang][key]
    return EN.get(key)


def tr(chat_id: int | None, key: str, **kw) -> str:
    lang, owner = chat_lang(chat_id)
    text = _lookup(lang, key, owner)
    if text is None:
        text = key
    if lang == "variables":
        return key
    try:
        return text.format(**kw) if kw else text
    except (KeyError, IndexError, ValueError):
        return text


def tr_user(user_id: int | None, key: str, **kw) -> str:
    """English keyed message in the saved language of one user (private alerts, clone notices)."""
    lang = config.DEFAULT_LANG
    if user_id and database.db is not None:
        try:
            r = database.get().one("SELECT lang FROM users WHERE user_id=?", (user_id,))
            lang = r["lang"] or lang if r else lang
        except Exception:
            pass
    text = _lookup(lang, key, None)
    if text is None:
        text = key
    if lang == "variables":
        return key
    try:
        return text.format(**kw) if kw else text
    except (KeyError, IndexError, ValueError):
        return text


# ---------------------------------------------------------------- UI (menu texts / labels / words)
_PREFIX = re.compile(r"^((?:✅|❌|»)\s*)?(.*?)((?:\s*«)?)$", re.S)


def _view(chat_id: int | None) -> str:
    """Menus and buttons a person looks at in a private chat follow *their* language; in a group, the group's."""
    v = VIEW_LANG.get()
    if v and v not in ("custom", "variables"):
        return v
    return chat_lang(chat_id)[0]


def _patterns(lang: str, table: dict) -> list:
    """Translated dynamic literals: builder patterns use {} where an f-string value goes."""
    pats = _ui_patterns.get(lang)
    if pats is not None:
        return pats
    pats = []
    for english, local in table.items():
        count = english.count("{}")
        if count and local.count("{}") == count:
            regex = re.escape(english).replace(re.escape("{}"), "(.*?)")
            pats.append((len(english), re.compile("^" + regex + "$", re.S), local))
    pats.sort(reverse=True, key=lambda item: item[0])
    _ui_patterns[lang] = pats
    return pats


def _pattern_ui(lang: str, table: dict, text: str) -> str | None:
    for _n, regex, local in _patterns(lang, table):
        m = regex.match(text)
        if not m:
            continue
        values = iter(m.groups())
        try:
            return re.sub(r"\{\}", lambda _m: next(values), local)
        except StopIteration:
            return None
    return None


def ui(chat_id: int | None, text: str) -> str:
    """Translate a menu text / word by its English literal (placeholders {{…}} and tags are preserved by the build script)."""
    lang = _view(chat_id)
    if lang in ("en", "custom", "variables") or not text:
        return text
    table = _ui.get(lang)
    if not table:
        return text
    if text in table:
        return table[text]
    return _pattern_ui(lang, table, text) or text


_TRAIL = re.compile(r"((?:\s*(?:✔️|✖️|✅|❌|🆕|🔐|⤵️))+)$")
_LEAD = re.compile(r"^((?:\d\ufe0f?\u20e3)|[^\w@/!]+)\s*")
_EMO_ANY = re.compile(r"[\U0001F000-\U0001FAFF\u2600-\u27BF\u2B00-\u2BFF®©]")


def _keep_lead_icon(src: str, out: str) -> str:
    """The translation tables sometimes drop a label's leading emoji: put it back so buttons always have one."""
    if _EMO_ANY.search(out):
        return out
    m = _LEAD.match(src)
    lead = m.group(0) if m else ""
    if lead and _EMO_ANY.search(lead):
        return lead.rstrip() + " " + out
    return out


def ui_label(chat_id: int | None, label: str) -> str:
    """Translate a button label, keeping state marks (» « ✅ ✔️ ✖️), badges (🆕 🔐) and the leading emoji."""
    lang = _view(chat_id)
    if lang in ("en", "custom", "variables") or not label:
        return label
    table = _ui.get(lang)
    if not table:
        return label
    if label in table:
        return _keep_lead_icon(label, table[label])
    m = _PREFIX.match(label)
    pre, core, post = (m.group(1) or ""), m.group(2), m.group(3)
    if core in table:
        return pre + _keep_lead_icon(core, table[core]) + post
    tm = _TRAIL.search(core)
    trail = tm.group(1) if tm else ""
    body = core[:tm.start()] if tm else core
    if body in table:
        return pre + _keep_lead_icon(body, table[body]) + trail + post
    lm = _LEAD.match(body)
    if lm and body[lm.end():] in table:
        sep = body[lm.start():lm.end()]
        return pre + sep + table[body[lm.end():]] + trail + post
    translated = _pattern_ui(lang, table, label)
    return _keep_lead_icon(label, translated) if translated is not None else label
