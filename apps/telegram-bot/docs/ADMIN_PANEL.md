# Platform admin panel

Platform administration lives on the **engganyo.com web admin panel** (`SUPER_ADMIN` accounts only). There is no admin panel inside the bot itself - no `/panel`, `/dev`, `/gban`, `/ungban` or `/broadcast` commands, and no bot-side admin list or audit log.

The bot keeps only what the web panel needs at runtime:

* delivering announcements and `/mentionall` posts,
* recording each bot's users, groups and channels so the web directory stays current,
* mirroring its blocklist, runtime state and announcement inventory into the platform database so the panel reads fast without calling the bot,
* executing the commands queued for it through the admin bridge (`admin_bridge.py`).

## Web admin sections
| Section | What you can do |
|---|---|
| 📣 **Announcements** | friendly composer (text, formatting toolbar, attachments), audience pick: everyone, clone owners only, or specific people/bots/groups; send now or via `/mentionall`; live directory tables; the saved inventory is mirrored in the platform database |
| 🚷 **Access Control** | global blocklist (add with reason and expiry, remove, import) and whitelist, shown as tables mirrored from the bot |
| ⚙️ **System** | reduced mode, clear caches, database backup to owners; current values read from the platform database |
| 📜 **Command Log** | table of every command this panel queues for the bot, with status and errors |

## Security notes
* The database holds clone tokens - protect `data/guardbot.db` and `.env`.
* Announcements go to private chats and groups only, never channels.
* Only the configured platform owners keep elevated powers inside the bot itself; every other admin action is done on the website.
