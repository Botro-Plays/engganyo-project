# Engganyo: full history of the build conversation 💬

This file is the hand-over of the long conversation between the owner (**Jomstaid**) and the AI assistant that built the bot. Give it to a new developer or AI together with `AGENTS.md` and `docs/PROJECT_CONTEXT.md`. It records **what was asked, what was decided, what broke and how it was fixed**, in order, so nothing has to be re-discovered.

> The raw transcript lives on the owner's computer only (it contains private data such as ids and test chats), so it is summarised here instead of copied. Tokens and passwords were never written to this repo.

---

## 1. Who, what, why

| | |
|---|---|
| Owner | Jomstaid (jomaralcantara0828@gmail.com), GitHub `Jomstaid` |
| Product | **Engganyo**, @EngganyoBot, brand Engganyo.com, community t.me/Engganyo |
| Goal | A Telegram bot for groups **and** channels that looks and reads as its **own product** (own names, emoji, layout, wording), every feature free, no "Pro" wording |
| Origin | Started as a feature copy of a group-moderation bot plus a channel-tools bot, then rebranded and extended |
| Style | Friendly, spoon-fed, no dead ends, one message at a time, Title Case short buttons, pixel-font brand look |

## 2. Test setup used for every live check

- **Account A**: the owner / developer (id 1978829072), owner of the test group.
- **Account B**: a plain member and clone owner (id 5307124919).
- Test group **test** (@teststsghjj), channels **testvjan** and **Test222**. A big group named **None** exists: never mass-post there.
- Telegram Web in two Chrome profiles, driven by browser automation. Hash links do not open chats; use the search box. Replies on Telegram Web can lag by several seconds, so automation must wait for the screen to change.
- A clone bot, @SecretTestRobot, is started by the main process and shares the database.

## 3. Timeline

### Phase 1: the base bot
- Group moderation bot in Python (`python-telegram-bot` 22, SQLite): protections (spam, flood, media, alphabets, words, night mode), joins (captcha, approval, welcome/goodbye), moderation commands, roles and custom roles, customisation, schedulers, backups, stats, developer panel (`/panel`), channel mode.
- Declarative settings: `settings_schema.py` (menus, defaults) → `menu_texts.py` → `style.py` (names/emoji/layout) → `handlers/menu.py` renders them.
- Own branding everywhere. Old names and "Pro" wording removed; Title Case labels; red ❌ Close.

### Phase 2: keyboard layer and tidy private chat (`handlers/rk.py`)
- Every inline keyboard sent in a private chat is converted into **bottom (reply) buttons**: 3 per row, short labels (`SHORT`/`SHORT3` tables, `fit`), Back / More / Close in the last row, a 🏠 Main Menu added when a screen has no Back.
- In groups, admin screens are *selective* keyboards visible only to the admin who opened them.
- **One message at a time**: the bot's answer replaces its previous ones, typed commands and taps delete themselves, `purge()` clears history on the Main menu.
- Taps on a bottom button arrive as text; `on_press` looks the label up in the stored map and replays the callback (`RKQuery`). Stale navigation labels lead to the Main menu.
- Owner repeatedly stressed: **the bottom keyboard must never be gone and there must be no dead ends** (Support, Your info, Guide screens were reported as dead ends and fixed).

### Phase 3: business features requested by the owner
- **Support** = links only (website, email, Telegram). Support tickets removed. Config: `SUPPORT_URL`, `SUPPORT_EMAIL`, `SUPPORT_TELEGRAM`.
- **Clones ("My Bots")**: user pastes a BotFather token → confirmation → clone runs in the same process with its own audience tables. `/prostart` was removed; replaced by **Start Studio** (`/setstart`, or the 🎨 button in a clone) with message, picture, buttons dashboard, preview and reset confirmation.
- **Announcements**: developer panel; targets private chats of any bot (clones included), groups, never channels; per-announcement frequency; `/mentionall` can show an announcement every N-th use.
- **Invite Contest**: counts invites per person, ranking, hand-added credit, reset with confirmation.
- **Tag Everyone**: `/mentionall` / `@all`, one big emoji with invisible mentions, packed into few messages.
- **Join Check** (Settings → Join Check): a picture message *before* people join (title, description, optional own picture, preview) plus welcome before/after.
- **Portal** (Safeguard-style, for channels): `/setup` (pick group with the native chooser, pick channel, customise, Create Portal) → "Tap to verify" post in the channel → check in private chat (button or maths) → single-use expiring link; 30-day fast pass. Native pickers need the requested user rights to be a superset of the bot's rights (plus `can_promote_members`) or Telegram answers `User_rights_missing`.
- **Channel tools**: composer, planner, library, add-ons, greeting, gatekeeper, mirror, locked posts, Fans DM (now asks for confirmation before sending), goodbye, log, own bot, tips, portal.
- Audience tracking: tables `bot_users` and `bot_chats` per bot; clone owner and developers always counted.

### Phase 4: pictures
- `guardbot/cards.py` (Pillow) draws brand cards: navy/gold palette, logo `assets/logo.png`, brand pixel font **VT323**, brand icons for the website and Telegram (from the owner's Linktree files), footer `engganyo.com` / `t.me/Engganyo`, gold bar.
- 31 named section cards plus automatic cards for every other screen title; pre-rendered into `assets/cards` and into the owner's `Files/Bot Portal Cards` folder (outside this repo).
- Owner feedback loop: text too small → bigger pixel font; spacing too tight → more air; layout not adaptive → centred layout; telegram icon wrong → use the Linktree icon.
- Final design: titles auto-size (2 lines, shrink instead of cutting, **no ellipsis**), curly apostrophes kept ("I'm Engganyo"), emoji stripped, fallback fonts and RTL shaping for non-Latin scripts.
- Pictures are small JPEGs (800×450, ~25 KB). The "download arrow" some phones show is Telegram's own auto-download setting, not a bot problem.
- Cache keys to bump when the design changes: `v10` in `cards.card_for`, `cardfid11` in `rk.py`.

### Phase 5: languages
- Started with partial es/it/pt message translations and English menus. Owner reported that choosing a language did not change pictures, buttons or text.
- Now: `VIEW_LANG` (the person's language while in a private chat), `lang.ui()` / `ui_label()` translate menu texts and labels by their English text, `core_ui.py` holds hand-written words (Back, Close, Main Menu, the Main menu keys, Support, prompts) for it/es/pt and learns the rest from the locale files, navigation words are recognised in every language, `home.on_button` reverses translated labels.
- Locale files are built by `tools/build_locales.py` (machine translation, resumes from `data/translation_cache.json`). Google's free service answered HTTP 429 after de, fr, ro, it, es, pt; `build_locales_loop.ps1` keeps retrying slowly. The bot reloads locales every 10 minutes.

### Phase 6: robustness
- Updates run in parallel (`concurrent_updates(64)`), but **per chat/person in order** (`ChatSerialApplication` in `app.py`); `AIORateLimiter` keeps within Telegram's limits; HTTP timeouts 40 s so slow links do not drop pictures. A load test sends 150 `/start` at once.
- Prompts in private chat keep Back / Cancel / Main Menu (`menu.prompt`, `do_cancel`).
- Security: restore-backup whitelist, token messages deleted after reading, confirmations before destructive actions.

### Phase 7: final QA passes and GitHub
- Live crawl of group settings, admin panel, channel panel and Main menu with both accounts; offline test checks every menu in en/it/es/pt for a way back.
- Repo initialised in `Bot/`, `.gitignore` for `.venv`, `__pycache__`, `.env`, `data/`, `logs/`, `*.db`. Pushed to the private repo `https://github.com/Jomstaid/EngganyoBot.git`. Commits carry only the owner's name (no co-author trailers).

## 4. Everything the owner asked for, in their own spirit

1. Make it its own product, free, no Pro wording; announcement system for every bot, groups, `/mentionall` every N uses, respect channels (no announcements there).
2. Join Check: custom message before and after joining, with picture and short description, centred text, logo, brand resources.
3. Pictures on every section, readable, with web icon and Telegram link, pixel theme font, centred layout, adaptive to long names (2 lines, no clipping).
4. No dead ends, back button always, bottom keyboard never gone, one message at a time, auto-delete history, friendly and spoon-fed.
5. Remove `/prostart`; Start Studio dashboard so clone owners customise their own bot.
6. Portal for channels like Safeguard (`/setup`), tested end to end.
7. Support = website / email / Telegram buttons, no tickets.
8. Clone bots know their users and groups, announcements and mentionall work there.
9. All languages must work (buttons, pictures, text); many users at once; better emoji for Add Me to a Group (now 🚀).
10. Test everything one by one with both accounts, fix every bug, document everything, push to GitHub, make the chat transferable to another AI.

## 5. Bugs found and how they were fixed (highlights)

| Symptom | Cause | Fix |
|---|---|---|
| Announcement tracking never ran | Two TypeHandlers in the same handler group; only one runs per group | Own groups (-10 lang, -9 recognise, -8 tidy/invites, -7 audience, -6 channel posts, -5 keyboard taps, -4 home buttons, -3 portal setup) |
| Clone had an empty audience | Only people who wrote to it were stored | Clone owner and developers always included |
| Muted/unverified users not seen | Updates arrive as `restricted → restricted` | Handle `is_member`, leaving handled for RESTRICTED |
| `/setup` pickers failed | `User_rights_missing` | Requested rights ⊇ bot rights (+ `can_promote_members`) |
| Pictures lost their caption | sendMessage → sendPhoto switch dropped named params | Pass `caption` / `parse_mode` as kwargs; never turn keyboard/ForceReply messages into pictures |
| Title off-centre / "I M" | Flag emoji left a blank glyph; regex stripped ’ | Strip emoji only, normalise quotes |
| Title clipped on long names | Hard cut at 2 lines | Shrink until it fits; extra lines only below minimum size |
| Download arrow on pictures | Big PNGs, then phone setting | Small JPEGs; tell the owner to enable photo auto-download |
| Language did nothing | UI tables disabled, menus English | `VIEW_LANG`, `core_ui`, rebuilt locales, translated pictures |
| Prompts hid the keyboard | ForceReply | Reply keyboard Back / Cancel / Main Menu |
| Back from a prompt went to Main menu | Stored screen had no rows | `_save(... rows)` in `show` and edit paths |
| Mirror showed raw channel ids | Label used the number | Use the stored channel title |
| Shell edits broke regexes | Heredocs collapse backslashes | Use the editor tools for text with `\n` or regex escapes, then re-run tests |

### Phase 8: last round before hosting
- Owner asked: clear toggle colours (green on, red off), a Join Check where before/after welcome works without verification, all languages fixed, no limits (meant for translation, not for the bot's own caps: an earlier misreading removed the caps on clones, timed posts and tag-all, then it was reverted).
- Done: 🟢/🔴 everywhere; Join Check split into three independent parts (before-join message, letting people in, after-join welcome) with new settings and tests; Google translation was blocked (HTTP 429) so an offline translator (Argos) builds 24 languages without limits; one-word labels are hand-checked in `core_ui.py` / `core_hand.py`; 8 languages without a model have hand-written basics (`core_extra.py`, marked `·Basic`); a bug where the Language key did not open the picker in some languages was fixed (reverse lookup of translated Main menu keys) and covered by a test in every language.

## 5b. Every issue the owner reported (and its status)

| # | Issue reported | Status |
|---|---|---|
| 1 | Dead ends (Support, Your info, Guide): keyboard gone, must type /start | Fixed: Back or Main Menu on every screen, prompts keep Back / Cancel / Main Menu |
| 2 | Too many leftover messages, clutter | Fixed: one message at a time, history purged on Main menu |
| 3 | Picture text too small, tight spacing, not centred, not the pixel brand font | Fixed: VT323 font, centred layout, logo, brand icons |
| 4 | Long names clipped or wrapped badly on cards | Fixed: auto-fit, 2 lines, never cut |
| 5 | Apostrophe lost ("I M ENGGANYO") | Fixed |
| 6 | Language change did not translate pictures, buttons, text | Fixed for en, it, es, pt, de, fr, ro; the other 26 are pending (see TODO.md) |
| 7 | Download arrow on pictures | Pictures are tiny JPEGs; remaining cause is the phone's Telegram auto-download setting |
| 8 | No message on the clone bot | Fixed: clone audience and announcements work |
| 9 | Portal not like Safeguard | Fixed: `/setup` with native pickers |
| 10 | Support tickets | Removed: links only |
| 11 | `/prostart` | Removed: Start Studio |
| 12 | Bot must handle many users | Done: parallel updates, per-chat order, rate limiter, load test |
| 13 | Better emoji for Add Me to a Group | Done: 🚀 |
| 14 | Test everything one by one with both accounts | Done in several passes; open parts are in docs/TODO.md |
| 15 | Push to GitHub, include full history, no co-author | Done |

## 6. Rules for whoever continues

1. Read `AGENTS.md`, `docs/PROJECT_CONTEXT.md`, this file, `docs/QA_LOG.md`.
2. Run all four test files after every change; restart the bot after code changes (no hot reload; locales reload by themselves).
3. Keep Title Case short buttons, one message at a time, Back / Main Menu everywhere.
4. Never commit `.env`, tokens or `data/`.
5. Do not add co-author trailers to commits; commits are by the owner.
6. Never mass-post in the group "None".

## 7. Open items (as of the last commit)

- Full translations for the 8 `·Basic` languages (no offline model yet).
- Re-run flood and anti-spam rules live.
- Set a profile photo for the bot in @BotFather.
- Optional: a paid translation key (Google Cloud Translate or DeepL) to avoid rate limits.

## 8. Machine-readable summary (for an AI importer)

```yaml
project: Engganyo
repo: https://github.com/Jomstaid/EngganyoBot (private)
owner: Jomstaid
language: python>=3.10
framework: python-telegram-bot 22
storage: sqlite (data/guardbot.db)
entrypoints: [main.py, run_forever.ps1, run.bat, run.sh]
tests: [tests/test_flow.py, tests/test_core.py, tests/test_style.py, tests/check_strings.py]
handler_groups: {-10: lang/begin, -9: recognize, -8: tidy+invites, -7: audience, -6: channel_posts, -5: keyboard_taps, -4: home_buttons, -3: portal_setup}
invariants:
  - one message at a time in private chats
  - bottom keyboard never removed; Back or Main Menu on every screen
  - Title Case short button labels
  - announcements never go to channels
  - no secrets in git; no co-author trailers
languages_full: [en, it, es, pt, de, fr, ro, nl, tr, zh, zh-tw, uk, ru, id, az, ms, sq, el, ar, ko, fa, hi, bn, ur, he]
languages_basic: [kk, uz, uz-cyr, so, sr, am, ku, si]
```
