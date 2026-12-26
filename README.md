# Engganyo | Collaborative Creator Growth Platform

Production SaaS platform where creators grow their social presence through genuine, human-driven engagement. Users complete tasks for credits, creators fund campaigns, and a multi-bot Telegram system guards groups, plays music, and lets anyone run a branded clone bot.

Live at https://engganyo.com · Bot: [@EngganyoBot](https://t.me/EngganyoBot) · Group: [t.me/Engganyo](https://t.me/Engganyo)

## Tech Stack

| Layer | Technology |
|-------|-----------|
| Frontend | Next.js 14 (App Router), TypeScript, TailwindCSS, Zustand, React Query, Recharts, Framer Motion |
| Backend | NestJS 10, Node.js, TypeScript |
| Telegram bot | Python 3.10+, python-telegram-bot 22, Pillow, pytgcalls (music), Telethon helper accounts |
| Database | PostgreSQL 16, Prisma ORM |
| Cache / Queue | Redis 7, BullMQ |
| Auth | JWT (access + refresh), Argon2, HttpOnly cookies, remember-me (30d), TOTP 2FA, admin PIN |
| Validation | class-validator, class-transformer, Zod (frontend) |
| Logging | Winston (coloured console in dev, rotating JSON files in prod) |
| API Docs | Swagger / OpenAPI (`/api/docs`) |
| Testing | Jest + ts-jest (API), Playwright E2E (web), pytest-free harness `tests/test_*.py` (bot) |
| CI/CD | GitHub Actions: lint/test/build, Playwright E2E, Docker images to GHCR, deploy to VPS, Lighthouse check |
| Infrastructure | Docker, Docker Compose, Nginx reverse proxy, HSTS + CSP + XFO headers |

## Monorepo Structure

```
engganyo-project/
├── apps/
│   ├── api/                  # NestJS backend (REST API, WebSocket gateway)
│   │   ├── src/modules/      # admin · analytics · anti-abuse · auth · blog
│   │   │                     # campaigns · challenges · channels · chat · email
│   │   │                     # events · forum · friends · gamification · health
│   │   │                     # marketplace · notifications · paymongo · paypal
│   │   │                     # referrals · rooms · search · social-auth · store
│   │   │                     # tasks · telegram · uploads · users · wallet
│   │   ├── prisma/           # Schema, migrations, seed
│   │   └── scripts/          # make-admin.mjs and utilities
│   ├── web/                  # Next.js 14 frontend
│   │   └── src/app/
│   │       ├── (auth)/       # /login /register /forgotpassword /verifyemail ...
│   │       ├── (dashboard)/  # /dashboard /tasks /campaigns /wallet ...
│   │       └── (admin)/      # /admin/* (PIN-gated)
│   ├── telegram-bot/         # Python guard/music bot (NOT an npm workspace)
│   │   ├── guardbot/         # Bot package: handlers, core, cards, admin_bridge
│   │   ├── tests/            # test_flow · test_core · test_style ·
│   │   │                     # test_platform_recovery · test_admin_bridge
│   │   ├── docs/             # PROJECT_CONTEXT, FEATURES, COMMANDS, SETTINGS
│   │   └── Dockerfile        # Own image; deploys alongside web/api
│   └── packages/shared/      # Shared constants & types
├── infra/nginx/              # Reverse proxy, gzip, rate-limit zones
├── .github/workflows/        # deploy.yml: CI → E2E → images → VPS deploy
├── docker-compose.yml        # Production: postgres + redis + api + web + bot + nginx
└── docker-compose.dev.yml    # Dev: postgres + redis + mailhog + adminer + redis-commander
```

## Getting Started

### Prerequisites

- Node.js 20+ and npm 10+
- Docker + Docker Compose
- Python 3.10+ (bot only)

### Installation

```bash
npm install
cp .env.example .env   # fill in your values
```

### Development

```bash
# 1. Infra (PostgreSQL, Redis, MailHog, Adminer)
docker-compose -f docker-compose.dev.yml up -d

# 2. Migrate + seed
npm run db:migrate --workspace=apps/api
npm run db:seed --workspace=apps/api

# 3. Dev servers (API + Web via Turborepo)
npm run dev

# 4. Telegram bot (optional, separate venv)
cd apps/telegram-bot && ./run.sh   # or run.bat on Windows
```

| Service | URL |
|---------|-----|
| Web app | http://localhost:3000 |
| API | http://localhost:3001/api/v1 |
| Health check | http://localhost:3001/api/health |
| Swagger docs | http://localhost:3001/api/docs |
| Adminer (DB GUI) | http://localhost:8080 |
| MailHog (email) | http://localhost:8025 |
| Redis Commander | http://localhost:8081 |

### Running Tests

```bash
# API unit tests
npm test --workspace=apps/api

# Bot test suite (Windows venv)
apps/telegram-bot/.venv/Scripts/python.exe apps/telegram-bot/tests/test_flow.py
apps/telegram-bot/.venv/Scripts/python.exe apps/telegram-bot/tests/test_core.py
apps/telegram-bot/.venv/Scripts/python.exe apps/telegram-bot/tests/test_style.py
apps/telegram-bot/.venv/Scripts/python.exe apps/telegram-bot/tests/test_platform_recovery.py
apps/telegram-bot/.venv/Scripts/python.exe apps/telegram-bot/tests/test_admin_bridge.py
```

## Route Structure

### Public pages

`/` (landing) · `/about` · `/how-it-works` · `/pricing` · `/faq` · `/contact` · `/safety` · `/terms` · `/privacy` · `/blog` (+ `/blog/rss.xml`) · `/challenge/[id]` · `/payment/*` · `/bot` (redirect to Telegram)

### Dashboard (auth required)

| Path | Description |
|------|-------------|
| `/dashboard` | Stats, daily streak card, wheel, sparkline |
| `/tasks` | Browse & complete tasks (proof upload when manual review) |
| `/campaigns` | Create/manage campaigns (auto-verify vs manual review) |
| `/campaigns/[id]/analytics` | Per-campaign funnel & daily trend |
| `/wallet` | Balance, deposits, transaction history |
| `/leaderboard` · `/achievements` · `/missions` | Gamification |
| `/marketplace` · `/store` · `/store/inventory` | Credit shop & boosts |
| `/rooms` · `/rooms/[id]` | 1v1 challenge rooms |
| `/chat` | AI + human support chat |
| `/forum` | Community forum |
| `/referrals` · `/friends` · `/discover` · `/search` | Social |
| `/notifications` · `/profile` · `/settings` · `/users` | Account |

### Admin panel (`/admin/*`, role-gated + PIN)

| Path | Purpose |
|------|---------|
| `/admin` | Overview stats |
| `/admin/users` · `/admin/abuse` · `/admin/reports` | User mgmt, reports, trust |
| `/admin/campaigns` | Platform tasks + user-campaign moderation + proof review |
| `/admin/finances` · `/admin/revenue` · `/admin/queues` | Deposits, earnings, queues |
| `/admin/telegrambot` | Announcements, access control, helper accounts, system, command log |
| `/admin/webhooks` · `/admin/integrations` | Webhook URLs + secrets status |
| `/admin/serverconfig` | Integrations, email, general, finances, data export |
| `/admin/analytics` · `/admin/traffic` | Platform analytics |
| `/admin/blog` · `/admin/communications` · `/admin/notifications` | Content & email |
| `/admin/store` · `/admin/gamification` · `/admin/rooms` · `/admin/forum` | Feature admin |
| `/admin/aisupport` · `/admin/chatmoderation` · `/admin/auditlog` | Support & moderation |

### API (versioned under `/api/v1`)

| Prefix | Module |
|--------|--------|
| `/auth` | Register, login (+ remember-me), refresh, logout, email verify, reset, 2FA |
| `/users` `/friends` `/search` `/social-auth` | Profiles, friends, social verification |
| `/wallet` | Balance, transactions, deposits (`/paymongo`, `/paypal`, crypto) |
| `/campaigns` `/tasks` `/challenges` `/rooms` `/marketplace` | Task economy |
| `/gamification` `/referrals` `/store` `/achievements` | XP, streaks, shop, referrals |
| `/forum` `/chat` `/notifications` `/channels` | Community |
| `/blog` `/analytics` `/email` | Content & metrics |
| `/admin` | All admin endpoints incl. `/admin/telegram-bot/*` bot bridge, `/admin/system/*` |
| `/telegram` | Account linking status |
| `/uploads` | Avatar + proof uploads (multer, JWT-protected) |
| `/events` | Socket.IO real-time gateway (Redis adapter) |
| `/health` | Liveness probe (no auth) |

Full endpoint reference: **http://localhost:3001/api/docs**

## Auth & Session Behaviour

- Access token 15 min (JWT); refresh token rotates on every `/auth/refresh` with a 30-second grace window so parallel tabs do not log each other out.
- **Remember Me** (checked by default on `/login`): 30-day refresh JWT + persistent cookie. Unchecked: session cookie. The `rem` flag rides inside the signed JWT, so it cannot be forged and survives refreshes. Configure via `JWT_REMEMBER_EXPIRES_IN`.
- Optional TOTP 2FA on login.
- **Admin PIN**: `/admin/*` requires an extra PIN once per browser; the PIN is sent as a header on every admin API call and persists across logouts (`ADMIN_PIN_INVALID` re-prompts).

## Role System

| Role | Capabilities |
|------|-------------|
| `USER` | Complete tasks, manage profile |
| `CREATOR` | Everything USER + create campaigns |
| `MODERATOR` | Manage users, resolve reports, moderate campaigns |
| `ADMIN` | Everything MODERATOR + grant credits, analytics, admin panel |
| `SUPER_ADMIN` | Everything ADMIN + roles, server config, bot admin |

> SUPER_ADMIN cannot be assigned via the UI: `node apps/api/scripts/make-admin.mjs <email-or-username>`. The seed re-ensures the owner account stays SUPER_ADMIN.

## Verification Model (campaigns)

| Mode | Flags | Behaviour |
|------|-------|-----------|
| Auto verify | `autoVerify: true`, `requiresProof: false` | Worker claims, gets paid instantly. Proof is never required; the server normalizes the flags on create and update. |
| Manual review | `autoVerify: false`, `requiresProof: true` | Worker attaches a screenshot; creator/admin approves within the review window. |

## Telegram Bot (`apps/telegram-bot`)

Independent Python app (own venv, own Docker image, not an npm workspace). Highlights: spam/flood/media filters, captcha + join approval, Tag Everyone, invite contests, Portal verified entrance, group **music player** (queue, seek, repeat, resume-after-restart), channel tools, Start Studio, clone bots via `/newbot` tokens, 34 languages, and the `admin_bridge` module exposing announcements, blocklist, directory and system commands to the `/admin/telegrambot` panel. See `apps/telegram-bot/README.md` and `docs/PROJECT_CONTEXT.md` inside it.

## Environment Variables

Copy `.env.example` → `.env` for development, `.env.production.example` → `.env` for production.

| Variable | Description |
|----------|-------------|
| `DATABASE_URL` | PostgreSQL connection string (`?connection_limit=10` in prod) |
| `REDIS_URL` | Redis connection string |
| `JWT_ACCESS_SECRET` / `JWT_REFRESH_SECRET` | Min 64-char secrets (must differ) |
| `JWT_ACCESS_EXPIRES_IN` | Access token TTL (default `15m`) |
| `JWT_REFRESH_EXPIRES_IN` | Refresh token TTL (default `7d`) |
| `JWT_REMEMBER_EXPIRES_IN` | Remember-me refresh TTL (default `30d`) |
| `COOKIE_SECRET` / `ENCRYPTION_KEY` | Cookie signing, 32-byte hex field encryption |
| `SMTP_*` | Email provider credentials + sender |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` | Seed admin credentials |
| `SENTRY_DSN` | (Production) error tracking |
| `PAYMONGO_*` / `PAYPAL_*` | Payment credentials + webhook secrets |
| `GROQ_API_KEY` | AI chat support |
| `NEXT_PUBLIC_RECAPTCHA_SITE_KEY` / `RECAPTCHA_SECRET` / `ENABLE_RECAPTCHA` | reCAPTCHA v3 |
| `ENABLE_EMAIL_VERIFICATION` | Require verified email on login |

Bot-side env (`apps/telegram-bot/.env.example`): `BOT_TOKEN`, `OWNER_IDS`, plus optional platform-bridge and helper-account settings.

Generate secrets with: `openssl rand -hex 64`

## CI/CD

`.github/workflows/deploy.yml` on every push to `main`:

1. Lint + unit tests (live Postgres/Redis services)
2. Playwright E2E suite
3. Docker images to GHCR
4. Deploy to VPS (bot ~8 min, web/api ~25 min)
5. Post-deploy Lighthouse check

## Development Phases

- [x] Phases 1-9: architecture, auth, profiles, wallet, tasks/campaigns, gamification, anti-abuse, admin dashboard, analytics
- [x] Phase 10: production hardening (health, tests, CI/CD, Winston, rate limits, VPS, https://engganyo.com)
- [x] Phase 10.5: forum, AI chat support (Groq), Socket.IO real-time events
- [x] Phase 11: social verification for 11 platforms, progressive trust gates
- [x] Phase 12d: deposits (PayMongo GCash/card, PayPal, USDT BEP-20/Base, manual)
- [x] Phase 14+: weekly digest, announcement emailer, disposable-email detection
- [x] Phase 15-16: platform fees + revenue dashboard, BullMQ queues, Redis caching
- [x] Telegram bot platform: guard features, clone bots, helper accounts (Telethon), channel tools
- [x] Bot music player: YouTube streaming, queue/seek/repeat, stall watchdog, resume-after-restart
- [x] Admin bot bridge: announcements, access control, directory, system controls from `/admin/telegrambot`
- [x] Auth polish: remember-me sessions, refresh-race fix, persistent admin PIN, 2FA

## License

Private - All rights reserved.
