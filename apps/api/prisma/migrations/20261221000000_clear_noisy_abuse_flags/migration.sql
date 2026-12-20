-- Clear open flags produced by noisy heuristics before they were deduped and
-- thresholded: repeated retries stacked identical flags and the collusion /
-- rapid-fire rules fired on normal community behaviour.
UPDATE "abuse_flags"
SET "is_resolved" = true,
    "resolved_at" = NOW(),
    "resolution" = 'Auto-cleared: heuristic deduped and thresholded in anti-abuse tuning'
WHERE "is_resolved" = false
  AND "flagType" IN ('bidirectional_farm', 'bot_pattern', 'creator_concentration');
