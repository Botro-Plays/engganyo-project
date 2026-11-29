-- Attachments for web-composed Telegram announcements (admin upload, bot download).
CREATE TABLE "telegram_announcement_files" (
    "id" TEXT NOT NULL,
    "filename" TEXT NOT NULL,
    "mime_type" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "data" BYTEA NOT NULL,
    "created_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "telegram_announcement_files_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "telegram_announcement_files_created_at_idx" ON "telegram_announcement_files"("created_at");
