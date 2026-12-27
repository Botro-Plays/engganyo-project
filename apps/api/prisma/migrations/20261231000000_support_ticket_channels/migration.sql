ALTER TABLE "chat_conversations" ADD COLUMN "source" TEXT NOT NULL DEFAULT 'CHAT';
ALTER TABLE "chat_conversations" ADD COLUMN "guest_email" TEXT;
ALTER TABLE "chat_conversations" ADD COLUMN "guest_name" TEXT;
ALTER TABLE "chat_conversations" ADD COLUMN "subject" TEXT;
ALTER TABLE "chat_messages" ADD COLUMN "via_email" BOOLEAN NOT NULL DEFAULT false;
