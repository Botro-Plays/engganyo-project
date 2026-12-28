/**
 * Leaderboard exclusion list parsing for the `leaderboard_exclude_user_ids`
 * platform config. The value may arrive as a JSON array (set programmatically)
 * or a comma/space-separated string (typed into the admin server-config text
 * field) - both normalize to a clean string[] of user ids.
 */
export function parseExcludedIds(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.map(String).filter(Boolean);
  }
  if (typeof value === 'string') {
    return value.split(/[\s,]+/).filter(Boolean);
  }
  return [];
}
