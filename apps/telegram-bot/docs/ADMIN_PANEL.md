# Platform admin panel

Platform administration lives on the **engganyo.com web admin panel** (`SUPER_ADMIN` accounts only). There is no admin panel inside the bot itself - no `/panel`, `/dev`, `/gban`, `/ungban` or `/broadcast` commands.

The bot keeps only what the web panel needs at runtime:

* delivering announcements and `/mentionall` posts,
* recording each bot's users, groups and channels so the web directory stays current,
* executing the commands queued for it through the admin bridge (`admin_bridge.py`).

## Web admin sections
| Section | What you can do |
|---|---|
| 📊 **Overview** | counts for users, groups, channels, clones and audit activity |
| 🏘 **Groups** | paginated list ▸ group card, ban/unban chat, leave, invite link, reset settings, CSV export |
| 👤 **Audience** | search users and groups, per-bot directory tables |
| 📣 **Announcements** | compose (text, formatting toolbar, attachments), pick the main bot or clones, private chats and hand-picked users; live directory tables; send now or via `/mentionall` |
| 🚷 **Access Control** | global blocklist (add with reason and expiry, remove, import) and whitelist |
| 🤖 **Clone Bots** | list, start/stop, remove user-created clones |
| 🎨 **Start Studio** | design a clone's `/start` welcome message |
| ⚙️ **System** | reduced mode, clear caches, database backup |
| 📜 **Command Log** | audit of sensitive actions with time and admin |

## Security notes
* The database holds clone tokens - protect `data/guardbot.db` and `.env`.
* Banning a chat from the web panel makes the bot leave immediately and refuse future invitations.
* Announcements go to private chats and groups only, never channels.
