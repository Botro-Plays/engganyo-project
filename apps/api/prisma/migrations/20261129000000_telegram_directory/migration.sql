-- Live mirror of the Telegram bot audience (main bot + clones) for the admin
-- directory table. Public Telegram profile fields only; no tokens or secrets.
CREATE TABLE "telegram_directory_bots" (
    "bot_id" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "is_main" BOOLEAN NOT NULL DEFAULT false,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "owner_id" TEXT,
    "user_count" INTEGER NOT NULL DEFAULT 0,
    "group_count" INTEGER NOT NULL DEFAULT 0,
    "channel_count" INTEGER NOT NULL DEFAULT 0,
    "sweep" TEXT NOT NULL DEFAULT '',
    "synced_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "telegram_directory_bots_pkey" PRIMARY KEY ("bot_id")
);

CREATE TABLE "telegram_directory_users" (
    "bot_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "bot_label" TEXT NOT NULL,
    "is_main" BOOLEAN NOT NULL DEFAULT false,
    "first_name" TEXT,
    "last_name" TEXT,
    "username" TEXT,
    "lang" TEXT,
    "started" BOOLEAN NOT NULL DEFAULT false,
    "seen_at" TIMESTAMP(3) NOT NULL,
    "sweep" TEXT NOT NULL DEFAULT '',
    "synced_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "telegram_directory_users_pkey" PRIMARY KEY ("bot_id", "user_id")
);

CREATE INDEX "telegram_directory_users_sweep_idx" ON "telegram_directory_users"("sweep");
CREATE INDEX "telegram_directory_users_seen_at_idx" ON "telegram_directory_users"("seen_at");

CREATE TABLE "telegram_directory_chats" (
    "bot_id" TEXT NOT NULL,
    "chat_id" TEXT NOT NULL,
    "bot_label" TEXT NOT NULL,
    "is_main" BOOLEAN NOT NULL DEFAULT false,
    "title" TEXT,
    "type" TEXT NOT NULL,
    "member_count" INTEGER NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "banned" BOOLEAN NOT NULL DEFAULT false,
    "seen_at" TIMESTAMP(3) NOT NULL,
    "sweep" TEXT NOT NULL DEFAULT '',
    "synced_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "telegram_directory_chats_pkey" PRIMARY KEY ("bot_id", "chat_id")
);

CREATE INDEX "telegram_directory_chats_sweep_idx" ON "telegram_directory_chats"("sweep");
CREATE INDEX "telegram_directory_chats_type_idx" ON "telegram_directory_chats"("type");
