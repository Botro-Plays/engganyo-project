-- Remove the Social Studio feature: workspaces, connected accounts, BYO app
-- keys, posts, targets and metrics. SocialPlatform stays: other models use it.
DROP TABLE IF EXISTS "social_post_metrics";
DROP TABLE IF EXISTS "social_post_targets";
DROP TABLE IF EXISTS "social_posts";
DROP TABLE IF EXISTS "social_studio_account_metrics";
DROP TABLE IF EXISTS "social_studio_accounts";
DROP TABLE IF EXISTS "social_studio_app_keys";
DROP TABLE IF EXISTS "social_workspace_members";
DROP TABLE IF EXISTS "social_workspaces";

DROP TYPE IF EXISTS "SocialWorkspaceRole";
DROP TYPE IF EXISTS "SocialStudioAccountStatus";
DROP TYPE IF EXISTS "SocialPostStatus";
DROP TYPE IF EXISTS "SocialTargetStatus";
