"""Generate locales/<code>.json for every language of the language menu (machine translation).

    python tools/build_locales.py            # all languages (resumes from the cache)
    python tools/build_locales.py es it      # only these

What is translated: bot messages (strings_en.py), menu texts / button labels / status words / help pages.
Protected (never translated): HTML tags, {{templates}}, {placeholders}, /commands, @names, URLs, emoji, numbers.
Hand-written entries already present in a locale file are kept.  Results are cached in data/translation_cache.json.
"""
from __future__ import annotations

import ast
import concurrent.futures as cf
import json
import re
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from guardbot.lang import LANGS  # noqa: E402
from guardbot.menu_texts import TEXTS  # noqa: E402
from guardbot.settings_schema import MENUS, PADS  # noqa: E402
from guardbot.strings_en import STRINGS  # noqa: E402

CACHE_FILE = ROOT / "data" / "translation_cache.json"
PACE = 0.8  # seconds between requests (the free services still block bursts)
GCODE = {"zh": "zh-CN", "zh-tw": "zh-TW", "he": "iw", "uz-cyr": "uz", "ku": "ckb", "sr": "sr"}
PROTECT = re.compile(
    r"(<[^>]+>|\{\{[^}]*\}\}|\{\[[^\]]*\]\}|\{[A-Za-z_]+\}|\{\}|%\w+%|&[A-Za-z]+;|https?://\S+|(?:www\.)?t\.me/\S+|/[a-z_]{2,}|@\w+|\n|"
    r"[\U0001F000-\U0001FAFF☀-➿⬀-⯿←-⇿⌀-⏿️‍⃣─-╿•└├➔»«…↩️\d]+)")
HAS_LETTER = re.compile(r"[^\W\d_]", re.U)
_EMOJI = re.compile(r"[\U0001F000-\U0001FAFF☀-➿⬀-⯿←-⇿⌀-⏿]")
_BUTTON_CALLS = {"KeyboardButton", "InlineKeyboardButton", "B", "_B"}  # B / _B are the handlers' aliases of InlineKeyboardButton
_TEXT_CALLS = {
    "reply_text", "reply_html", "reply_markdown", "send_message", "edit_message_text", "edit_text",
    "answer", "say", "show", "prompt", "set_my_commands", "send_photo", "reply_photo", "send_video",
    "reply_video", "send_document", "reply_document", "send_audio", "reply_audio", "send_animation",
    "reply_animation", "send_media_group",
}
_TEXT_KW = {"text", "caption", "input_field_placeholder", "placeholder", "show_alert", "message", "desc"}


def _public_dynamic(text: str) -> bool:
    """Likely people-facing dynamic text, not callback data, SQL, paths or machine strings."""
    return "{}" in text and bool(_EMOJI.search(text) or "<" in text or (" " in text and "=?" not in text))


def _handler_literals() -> set[str]:
    """English literals passed straight to Telegram, so group answers can use the ui table too."""
    out = set()
    limit = 48

    def name_of(fn):
        return fn.attr if isinstance(fn, ast.Attribute) else fn.id if isinstance(fn, ast.Name) else ""

    class Visitor(ast.NodeVisitor):
        def __init__(self):
            self.env = {}

        def _combine(self, left: set[str], right: set[str]) -> set[str]:
            if not left:
                return set(right)
            if not right:
                return set(left)
            if len(left) * len(right) > limit:
                return set()
            return {a + b for a in left for b in right}

        def _generic_joined(self, node) -> str:
            parts = []
            for item in node.values:
                if isinstance(item, ast.Constant):
                    parts.append(str(item.value))
                elif isinstance(item, ast.FormattedValue):
                    parts.append("{}")
            return "".join(parts)

        def _variants(self, node) -> set[str]:
            if isinstance(node, ast.Constant):
                return {node.value} if isinstance(node.value, str) else set()
            if isinstance(node, ast.Name):
                return set(self.env.get(node.id, ()))
            if isinstance(node, ast.IfExp):
                vals = self._variants(node.body) | self._variants(node.orelse)
                return vals if len(vals) <= limit else set()
            if isinstance(node, ast.BinOp) and isinstance(node.op, ast.Add):
                return self._combine(self._variants(node.left) or {"{}"}, self._variants(node.right) or {"{}"})
            if isinstance(node, ast.Call) and name_of(node.func) == "chr" and node.args and isinstance(node.args[0], ast.Constant):
                try:
                    return {chr(int(node.args[0].value))}
                except (TypeError, ValueError):
                    return {"{}"}
            if not isinstance(node, ast.JoinedStr):
                return set()
            parts = {""}
            for item in node.values:
                if isinstance(item, ast.Constant):
                    vals = {str(item.value)}
                elif isinstance(item, ast.FormattedValue):
                    vals = self._variants(item.value) or {"{}"}
                else:
                    vals = {"{}"}
                parts = self._combine(parts, vals)
                if not parts:
                    return {self._generic_joined(node)}
            return parts

        def _scan_vars(self, node):
            for item in ast.walk(node):
                value = getattr(item, "value", None)
                if not isinstance(item, (ast.Assign, ast.AnnAssign)) or value is None:
                    continue
                vals = self._variants(value)
                targets = item.targets if isinstance(item, ast.Assign) else [item.target]
                for target in targets:
                    if isinstance(target, ast.Name) and vals:
                        self.env.setdefault(target.id, set()).update(vals)

        def _collect(self, node):
            out.update(x for x in self._variants(node) if isinstance(x, str))

        def visit_FunctionDef(self, node):
            old, self.env = self.env, {}
            self._scan_vars(node)
            self.generic_visit(node)
            self.env = old

        visit_AsyncFunctionDef = visit_FunctionDef

        def visit_Return(self, node):
            if node.value is not None:
                out.update(x for x in self._variants(node.value) if isinstance(x, str) and _public_dynamic(x))
            self.generic_visit(node)

        def visit_Call(self, node):
            name = name_of(node.func)
            if name in _BUTTON_CALLS and node.args:
                self._collect(node.args[0])
            if name in _TEXT_CALLS:
                for arg in node.args:
                    self._collect(arg)
                for kw in node.keywords:
                    if kw.arg in _TEXT_KW:
                        self._collect(kw.value)
            if name == "command":
                for kw in node.keywords:
                    if kw.arg == "desc":
                        self._collect(kw.value)
            self.generic_visit(node)

    for path in (ROOT / "guardbot" / "handlers").glob("*.py"):
        try:
            Visitor().visit(ast.parse(path.read_text(encoding="utf-8")))
        except (OSError, SyntaxError):
            continue
    return {x for x in out if isinstance(x, str) and x.strip() and HAS_LETTER.search(x)}


def english_units() -> dict[str, list[str]]:
    ui: set[str] = set()
    for t in TEXTS.values():
        if t:
            ui.add(t)
    for m in MENUS.values():
        ui.add(m["t"])
    for pad in PADS.values():
        ui.add(pad["t"])

    def walk(rows):
        for row in rows:
            for it in row:
                k = it[0]
                if k == "if":
                    walk(it[2]); walk(it[3]); continue
                if k == "ifeq":
                    walk(it[3]); walk(it[4]); continue
                lab = {"sub": 2, "act": 2, "tog": 2, "togv": 2, "onoff1": 2, "on1": 2, "opt": 3, "opt1": 3, "pad": 2, "num": 2, "txt": 2,
                       "msgedit": 2, "lact": 2, "step": 2}.get(k)
                if lab is not None and len(it) > lab and isinstance(it[lab], str):
                    ui.add(it[lab])
                if k in ("lbl", "info"):
                    ui.add(it[1])
    for m in MENUS.values():
        walk(m["rows"])
    words = ["Back", "Close", "Turn off", "Turn on", "Off", "Warn", "Kick", "Mute", "Ban", "Delete Messages", "Text", "See", "Media",
             "Buttons", "Button", "Full preview", "Select a Topic", "Settings", "Time Zone", "Duration", "Information", "Everyone", "Nobody",
             "Staff", "Admins", "Private", "Founder", "Staff Group", "On ✅", "Off ❌", "Active ✔️", "Off ✖️", "Active ✅", "Active", "Yes ✔️", "No✖️",
             "Deletion", "Deactivated", "Deactivated ❌", "👥 Everyone", "👮🏼 Staff", "🤖 Private", "✖️ Nobody", "👑 Founder", "👥 Staff Group",
             "📌 Remove from pinned", "🗑 Delete messages", "delete instantly 💥", "Warned List", "Free all", "Confirm", "Cancel", "Custom",
             "Variables", "All Admins", "Only Change Group info", "Button", "Recaptcha", "Presentation", "Regulation", "Math", "Quiz",
             "Delete medias", "Global Silence", "Start&End advises", "Set time slot", "Duration:", "off", "min.",
             "🔒 in private chat", "👥 in the group", "🔴 off", "👑 admins only", "👥 everyone", "Check happens",
             "✋ by hand", "🧩 private check", "🚀 instant entry"]
    ui.update(words)
    from guardbot import core_ui  # the words of every screen (Back, Close, Main Menu, the Main menu keys ...)
    ui.update(r[0] for r in core_ui._ROWS)
    ui.update(core_ui._TEXTS)
    from guardbot import cards  # picture titles and descriptions
    for t, d in cards.SECTIONS.values():
        ui.add(t)
        ui.add(d)
    ui.add(cards.DEFAULT_DESC)
    from guardbot.handlers import helpmenu, menu
    ui.update(helpmenu.PAGES.values())
    ui.add(helpmenu.HELP_HOME)
    for d in (menu._WMODE, menu._CAPDESC, menu._LINKED, menu._WHO, menu._SENDTO, menu._PERM, menu._CAPMODE):
        ui.update(d.values())
    ui.update(_handler_literals())
    return {"strings": sorted(set(STRINGS.values())), "ui": sorted(u for u in ui if u and HAS_LETTER.search(u))}


def split(text: str):
    """-> list of (is_text, chunk).  Only chunks with letters are translated."""
    out, pos = [], 0
    for m in PROTECT.finditer(text):
        if m.start() > pos:
            out.append((True, text[pos:m.start()]))
        out.append((False, m.group(0)))
        pos = m.end()
    if pos < len(text):
        out.append((True, text[pos:]))
    return [(t and bool(HAS_LETTER.search(c)), c) for t, c in out]


_SR_LATIN = str.maketrans({
    "А": "A", "Б": "B", "В": "V", "Г": "G", "Д": "D", "Ђ": "Đ", "Е": "E", "Ж": "Ž", "З": "Z", "И": "I",
    "Ј": "J", "К": "K", "Л": "L", "Љ": "Lj", "М": "M", "Н": "N", "Њ": "Nj", "О": "O", "П": "P", "Р": "R",
    "С": "S", "Ћ": "Ć", "Т": "T", "У": "U", "Ф": "F", "Х": "H", "Ц": "C", "Ч": "Č", "Џ": "Dž", "Ш": "Š",
    "а": "a", "б": "b", "в": "v", "г": "g", "д": "d", "ђ": "đ", "е": "e", "ж": "ž", "з": "z", "и": "i",
    "ј": "j", "к": "k", "л": "l", "љ": "lj", "м": "m", "н": "n", "њ": "nj", "о": "o", "п": "p", "р": "r",
    "с": "s", "ћ": "ć", "т": "t", "у": "u", "ф": "f", "х": "h", "ц": "c", "ч": "č", "џ": "dž", "ш": "š",
})
_uz_transliterator = None


def _uz_latin_to_cyrillic(text: str) -> str:
    global _uz_transliterator
    try:
        if _uz_transliterator is None:
            from UzTransliterator import UzTransliterator
            _uz_transliterator = UzTransliterator()
        lead = text[:len(text) - len(text.lstrip())]
        trail = text[len(text.rstrip()):]
        return lead + _uz_transliterator.transliterate(text.strip(), from_="lat", to="cyr") + trail
    except ImportError:
        return text


def script_adjust(code: str, text: str) -> str:
    """Keep generated text in the script used by the hand-checked basics for languages Google writes differently."""
    if code not in ("sr", "uz-cyr"):
        return text
    out = []
    for is_text, chunk in split(text):
        if not is_text:
            out.append(chunk)
        elif code == "sr":
            out.append(chunk.translate(_SR_LATIN))
        else:
            out.append(_uz_latin_to_cyrillic(chunk))
    return "".join(out)


class _Gtx:
    """Google translation through public endpoints, with Google's keyless endpoint as a fallback."""
    URL = "https://translate.googleapis.com/translate_a/single"
    MOZHI = ("https://mozhi.ducks.party", "https://mozhi.pussthecat.org")

    def __init__(self, target):
        import requests
        self.r, self.target = requests, target

    def _mozhi(self, text):
        last = None
        for host in self.MOZHI:
            try:
                resp = self.r.post(host + "/api/translate", timeout=30,
                                   data={"engine": "google", "from": "en", "to": self.target,
                                         "text": text.replace("&", " and ")})
                if resp.status_code == 200:
                    out = (resp.json().get("translated-text") or "").strip("\n")
                    if out:
                        return out
                last = RuntimeError(f"Mozhi HTTP {resp.status_code}")
            except Exception as e:  # keep the next public frontend
                last = e
        if last:
            raise last
        raise RuntimeError("Mozhi returned an empty translation")

    def _google(self, text):
        resp = self.r.post(self.URL, data={"client": "gtx", "sl": "en", "tl": self.target, "dt": "t", "q": text}, timeout=30)
        if resp.status_code == 429:
            raise RuntimeError("TooManyRequests")
        resp.raise_for_status()
        return "".join(part[0] for part in resp.json()[0] if part and part[0])

    def translate(self, text, google=True):
        try:
            return self._mozhi(text)
        except Exception:
            if not google:
                raise
            return self._google(text)


class Translator:
    def __init__(self):
        self.cache = json.loads(CACHE_FILE.read_text(encoding="utf-8")) if CACHE_FILE.exists() else {}
        from deep_translator import GoogleTranslator
        self.G = GoogleTranslator

    def save(self):
        CACHE_FILE.parent.mkdir(exist_ok=True)
        CACHE_FILE.write_text(json.dumps(self.cache, ensure_ascii=False), encoding="utf-8")

    def segs(self, code: str, segments: list[str]) -> dict[str, str]:
        """translate unique text segments (batched, newline separated)."""
        todo = [s for s in segments if f"{code}\x00{s}" not in self.cache]
        g = GCODE.get(code, code)
        tr = _Gtx(g)
        i = 0
        while i < len(todo):
            batch, size = [], 0
            while i < len(todo) and len(batch) < 30 and size + len(todo[i]) < 3800:
                batch.append(todo[i]); size += len(todo[i]) + 1; i += 1
            res = None
            try:
                time.sleep(PACE)
                out = tr.translate("\n".join(b.strip() for b in batch), google=False)
                parts = (out or "").split("\n")
                if len(parts) == len(batch):
                    res = parts
            except Exception as e:  # noqa - fragmented batches can fail even when single fragments work
                print(f"    [{code}] batch unavailable ({repr(e)[:60]}), translating one by one", flush=True)
            if res is None:  # fall back to one by one (paced)
                res = []
                for b in batch:
                    t = b.strip()
                    for attempt in range(4):
                        try:
                            time.sleep(PACE)
                            res.append(tr.translate(t) or t)
                            break
                        except Exception as e:  # noqa
                            time.sleep(min(120, 15 * 2 ** attempt) if "TooMany" in repr(e) else 3)
                    else:
                        raise RuntimeError(f"translation service keeps refusing ({code}); run again later")
            for b, r in zip(batch, res):
                lead = b[:len(b) - len(b.lstrip())]
                trail = b[len(b.rstrip()):]
                self.cache[f"{code}\x00{b}"] = lead + (r or b.strip()) + trail
        return {s: self.cache[f"{code}\x00{s}"] for s in segments if f"{code}\x00{s}" in self.cache}

    def whole(self, code: str, texts: list[str]) -> dict[str, str]:
        segs = sorted({c for t in texts for is_t, c in split(t) if is_t})
        tmap = self.segs(code, segs)
        out = {}
        for t in texts:
            out[t] = script_adjust(code, "".join(tmap.get(c, c) if is_t else c for is_t, c in split(t))).replace("\u2014", "-")
        return out


def main():
    want = sys.argv[1:] or [c for c, _ in LANGS if c != "en"]
    units = english_units()
    print(f"{len(units['strings'])} messages + {len(units['ui'])} menu texts/labels to translate into {len(want)} languages")
    names = dict(LANGS)
    T = Translator()
    (ROOT / "locales").mkdir(exist_ok=True)
    strings_by_key = {k: v for k, v in STRINGS.items()}

    def do(code):
        t0 = time.time()
        f = ROOT / "locales" / f"{code}.json"
        cur = json.loads(f.read_text(encoding="utf-8")) if f.exists() else {}
        s_tr = T.whole(code, units["strings"])
        u_tr = T.whole(code, units["ui"])
        strings = {k: s_tr.get(v, v) for k, v in strings_by_key.items()}
        strings.update(cur.get("strings", {}) if cur.get("_hand") else {})
        ui = {k: v for k, v in u_tr.items() if v != k}
        data = {"_name": names.get(code, code), "_machine_translated": True, "strings": strings, "ui": ui}
        # keep hand-translated entries that were in an older file
        for k, v in (cur.get("strings") or {}).items():
            if cur.get("_hand"):
                data["strings"][k] = v
        ov_file = ROOT / "tools" / "locale_overrides" / f"{code}.json"  # hand-checked fixes that a rebuild must never lose
        if ov_file.exists():
            ov = json.loads(ov_file.read_text(encoding="utf-8"))
            data["strings"].update(ov.get("strings", {}))
            data["ui"].update(ov.get("ui", {}))
        f.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
        T.save()
        return code, round(time.time() - t0)

    failed = []
    for code in want:
        try:
            _, secs = do(code)
            print(f"  ✓ {code} ({secs}s)", flush=True)
        except Exception as e:  # noqa - keep what is cached, try the language again on the next run
            T.save()
            failed.append(code)
            print(f"  ✗ {code}: {e}", flush=True)
    print("done" + (f" - not finished: {' '.join(failed)}" if failed else ""))


if __name__ == "__main__":
    main()
