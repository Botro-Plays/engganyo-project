-- Social Studio: Publer-style social media manager inside Engganyo admin.
-- Workspaces hold connected accounts, scheduled posts and metrics.

CREATE TYPE "SocialWorkspaceRole" AS ENUM ('OWNER', 'EDITOR', 'VIEWER');
CREATE TYPE "SocialStudioAccountStatus" AS ENUM ('ACTIVE', 'NEEDS_SETUP', 'NEEDS_REAUTH', 'ERROR');
CREATE TYPE "SocialPostStatus" AS ENUM ('IDEA', 'DRAFT', 'SCHEDULED', 'PUBLISHED', 'FAILED');
CREATE TYPE "SocialTargetStatus" AS ENUM ('PENDING', 'PUBLISHED', 'FAILED', 'SKIPPED');

CREATE TABLE "social_workspaces" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "color" TEXT NOT NULL DEFAULT '#4f7cff',
    "owner_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "social_workspaces_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "social_workspace_members" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "role" "SocialWorkspaceRole" NOT NULL DEFAULT 'EDITOR',
    "added_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "social_workspace_members_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "social_studio_accounts" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "platform" "SocialPlatform" NOT NULL,
    "account_type" TEXT NOT NULL DEFAULT 'profile',
    "external_id" TEXT NOT NULL,
    "display_name" TEXT NOT NULL,
    "username" TEXT,
    "avatar_url" TEXT,
    "status" "SocialStudioAccountStatus" NOT NULL DEFAULT 'ACTIVE',
    "status_detail" TEXT,
    "credentials" TEXT,
    "added_by_id" TEXT,
    "last_sync_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "social_studio_accounts_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "social_posts" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "created_by_id" TEXT,
    "text" TEXT NOT NULL,
    "media_urls" JSONB NOT NULL DEFAULT '[]',
    "labels" JSONB NOT NULL DEFAULT '[]',
    "status" "SocialPostStatus" NOT NULL DEFAULT 'DRAFT',
    "scheduled_at" TIMESTAMP(3),
    "published_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "social_posts_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "social_post_targets" (
    "id" TEXT NOT NULL,
    "post_id" TEXT NOT NULL,
    "account_id" TEXT NOT NULL,
    "status" "SocialTargetStatus" NOT NULL DEFAULT 'PENDING',
    "publish_ref" TEXT,
    "platform_post_id" TEXT,
    "error" TEXT,
    "published_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "social_post_targets_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "social_post_metrics" (
    "id" TEXT NOT NULL,
    "target_id" TEXT NOT NULL,
    "views" INTEGER NOT NULL DEFAULT 0,
    "reactions" INTEGER NOT NULL DEFAULT 0,
    "comments" INTEGER NOT NULL DEFAULT 0,
    "shares" INTEGER NOT NULL DEFAULT 0,
    "captured_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "social_post_metrics_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "social_studio_account_metrics" (
    "id" TEXT NOT NULL,
    "account_id" TEXT NOT NULL,
    "followers" INTEGER NOT NULL DEFAULT 0,
    "following" INTEGER NOT NULL DEFAULT 0,
    "posts" INTEGER NOT NULL DEFAULT 0,
    "captured_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "social_studio_account_metrics_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "social_workspace_members_workspace_id_user_id_key" ON "social_workspace_members"("workspace_id", "user_id");
CREATE INDEX "social_studio_accounts_workspace_id_platform_idx" ON "social_studio_accounts"("workspace_id", "platform");
CREATE INDEX "social_posts_workspace_id_status_idx" ON "social_posts"("workspace_id", "status");
CREATE INDEX "social_posts_status_scheduled_at_idx" ON "social_posts"("status", "scheduled_at");
CREATE INDEX "social_post_targets_account_id_status_idx" ON "social_post_targets"("account_id", "status");
CREATE INDEX "social_post_metrics_target_id_captured_at_idx" ON "social_post_metrics"("target_id", "captured_at");
CREATE INDEX "social_studio_account_metrics_account_id_captured_at_idx" ON "social_studio_account_metrics"("account_id", "captured_at");

ALTER TABLE "social_workspaces"
    ADD CONSTRAINT "social_workspaces_owner_id_fkey"
    FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "social_workspace_members"
    ADD CONSTRAINT "social_workspace_members_workspace_id_fkey"
    FOREIGN KEY ("workspace_id") REFERENCES "social_workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "social_workspace_members"
    ADD CONSTRAINT "social_workspace_members_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "social_studio_accounts"
    ADD CONSTRAINT "social_studio_accounts_workspace_id_fkey"
    FOREIGN KEY ("workspace_id") REFERENCES "social_workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "social_posts"
    ADD CONSTRAINT "social_posts_workspace_id_fkey"
    FOREIGN KEY ("workspace_id") REFERENCES "social_workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "social_post_targets"
    ADD CONSTRAINT "social_post_targets_post_id_fkey"
    FOREIGN KEY ("post_id") REFERENCES "social_posts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "social_post_targets"
    ADD CONSTRAINT "social_post_targets_account_id_fkey"
    FOREIGN KEY ("account_id") REFERENCES "social_studio_accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "social_post_metrics"
    ADD CONSTRAINT "social_post_metrics_target_id_fkey"
    FOREIGN KEY ("target_id") REFERENCES "social_post_targets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "social_studio_account_metrics"
    ADD CONSTRAINT "social_studio_account_metrics_account_id_fkey"
    FOREIGN KEY ("account_id") REFERENCES "social_studio_accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- SocialStudioAppKey: per-workspace bring-your-own OAuth app credentials
CREATE TABLE "social_studio_app_keys" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "platform" "SocialPlatform" NOT NULL,
    "client_id" TEXT NOT NULL,
    "client_secret" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "social_studio_app_keys_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "social_studio_app_keys_workspace_id_platform_key" ON "social_studio_app_keys"("workspace_id", "platform");

ALTER TABLE "social_studio_app_keys" ADD CONSTRAINT "social_studio_app_keys_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "social_workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
