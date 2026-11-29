-- DropForeignKey
ALTER TABLE "task_completions" DROP CONSTRAINT "task_completions_campaign_id_fkey";

-- DropForeignKey
ALTER TABLE "task_completions" DROP CONSTRAINT "task_completions_challenge_id_fkey";

-- DropIndex
DROP INDEX "challenges_claimed_by_id_idx";

-- DropIndex
DROP INDEX "task_completions_challenge_id_idx";

-- DropIndex
DROP INDEX "wallet_challenges_user_id_idx";

-- AlterTable
ALTER TABLE "task_completion_outcomes" ALTER COLUMN "updated_at" DROP DEFAULT;

-- AlterTable
ALTER TABLE "telegram_directory_bots" ADD COLUMN     "owner_label" TEXT;

-- CreateTable
CREATE TABLE "telegram_directory_blocklist" (
    "user_id" TEXT NOT NULL,
    "reason" TEXT,
    "until" BIGINT NOT NULL DEFAULT 0,
    "first_name" TEXT,
    "username" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL,
    "sweep" TEXT NOT NULL DEFAULT '',
    "synced_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "telegram_directory_blocklist_pkey" PRIMARY KEY ("user_id")
);

-- CreateTable
CREATE TABLE "telegram_bot_state" (
    "id" TEXT NOT NULL DEFAULT 'main',
    "reduced" BOOLEAN NOT NULL DEFAULT false,
    "whitelist" JSONB NOT NULL DEFAULT '[]',
    "synced_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "telegram_bot_state_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "telegram_directory_announcements" (
    "id" INTEGER NOT NULL,
    "snippet" TEXT NOT NULL DEFAULT '',
    "has_media" BOOLEAN NOT NULL DEFAULT false,
    "has_buttons" BOOLEAN NOT NULL DEFAULT false,
    "audience" JSONB NOT NULL DEFAULT '{}',
    "sent" INTEGER NOT NULL DEFAULT 0,
    "failed" INTEGER NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL,
    "last_at" TIMESTAMP(3),
    "sweep" TEXT NOT NULL DEFAULT '',
    "synced_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "telegram_directory_announcements_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "telegram_directory_blocklist_sweep_idx" ON "telegram_directory_blocklist"("sweep");

-- CreateIndex
CREATE INDEX "telegram_directory_announcements_sweep_idx" ON "telegram_directory_announcements"("sweep");

-- CreateIndex
CREATE INDEX "telegram_directory_announcements_created_at_idx" ON "telegram_directory_announcements"("created_at");

-- AddForeignKey
ALTER TABLE "task_completions" ADD CONSTRAINT "task_completions_campaign_id_fkey" FOREIGN KEY ("campaign_id") REFERENCES "campaigns"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_completions" ADD CONSTRAINT "task_completions_challenge_id_fkey" FOREIGN KEY ("challenge_id") REFERENCES "challenges"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- RenameIndex
ALTER INDEX "social_identity_reservations_platform_identity_key" RENAME TO "social_identity_reservations_platform_identity_key_key";
