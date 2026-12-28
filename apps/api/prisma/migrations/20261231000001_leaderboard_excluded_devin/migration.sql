-- Hide Devin test accounts from public leaderboards: seed their immutable ids
-- into the leaderboard_exclude_user_ids platform config that the XP board and
-- the P2P board both honor. Merges into any existing list (array or the
-- comma-separated string the admin text field writes) without dropping ids.
INSERT INTO platform_configs (id, key, value, description, is_public, created_at, updated_at)
SELECT 'cfg_lb_excl_seed', 'leaderboard_exclude_user_ids', to_jsonb(array_agg(u.id)),
       'User IDs hidden from public leaderboards (test/system accounts), comma-separated in admin UI',
       false, now(), now()
FROM users u
WHERE u.username LIKE 'devin\_%' ESCAPE '\'
HAVING COUNT(*) > 0
ON CONFLICT (key) DO UPDATE SET
  value = (
    SELECT to_jsonb(array_agg(DISTINCT merged.v)) FROM (
      SELECT jsonb_array_elements_text(platform_configs.value) AS v
        WHERE jsonb_typeof(platform_configs.value) = 'array'
      UNION
      SELECT unnest(regexp_split_to_array(platform_configs.value #>> '{}', '[\s,]+')) AS v
        WHERE jsonb_typeof(platform_configs.value) = 'string'
      UNION
      SELECT excl.v FROM jsonb_array_elements_text(EXCLUDED.value) AS excl(v)
    ) merged WHERE merged.v <> ''
  ),
  updated_at = now();

-- Suspend the Devin test accounts themselves so they cannot appear in any
-- user-facing surface or act again. Reversible via admin unban.
UPDATE users SET status = 'SUSPENDED', updated_at = now()
WHERE username LIKE 'devin\_%' ESCAPE '\' AND status <> 'SUSPENDED';
