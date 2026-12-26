'use client';

import { Check, Flame, Gift, Loader2, Package, Trophy } from 'lucide-react';
import { formatCredits, creditLabel } from '@/lib/utils';

// Mirrors the server reward schedule in gamification.service.ts:
// credits = min(50 + (day-1)*10, 200), XP = 20 flat, loot-box milestones
// at days 5/7/14/30, 45h grace window, 24h cooldown.
export const STREAK_MILESTONES = [5, 7, 14, 30] as const;
export const streakCreditsFor = (day: number) => Math.min(50 + (day - 1) * 10, 200);
export const STREAK_XP = 20;

export interface DailyRewardResult {
  creditReward: number;
  xpReward: number;
  newStreak: number;
  bonusLootBox?: boolean;
}

interface GamStatsLike {
  currentStreak: number;
  longestStreak: number;
  dailyRewardAvailable: boolean;
  nextClaimAt: string | null;
}

interface DailyStreakCardProps {
  gamStats: GamStatsLike;
  rewardLog?: { streakDay: number; creditReward: number; bonusLootBox: boolean }[];
  rewardResult: DailyRewardResult | null;
  rewardError: string | null;
  isPending: boolean;
  onClaim: () => void;
}

const TRACK_DAYS = 30;

function formatNextClaim(iso: string | null): string {
  if (!iso) return '';
  return new Date(iso).toLocaleString(undefined, {
    month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
  });
}

export function DailyStreakCard({
  gamStats, rewardResult, rewardError, isPending, onClaim,
}: DailyStreakCardProps) {
  const { currentStreak, longestStreak, dailyRewardAvailable, nextClaimAt } = gamStats;
  const streakEnded = currentStreak === 0 && longestStreak > 0;
  const nextDay = currentStreak + 1;
  const todayReward = streakCreditsFor(nextDay);
  const nextMilestone = STREAK_MILESTONES.find((d) => d > currentStreak) ?? null;
  const daysToMilestone = nextMilestone ? nextMilestone - currentStreak : 0;

  const claimable = dailyRewardAvailable && !rewardResult && !isPending;

  return (
    <div className="card-glass rounded-xl p-4 sm:p-5 flex flex-col" data-tour="daily-reward">
      {/* Header: identity + today's status */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-lg bg-orange-500/10 border border-orange-500/20 flex items-center justify-center shrink-0">
            <Flame className="w-5 h-5 text-orange-400" />
          </div>
          <div className="min-w-0">
            <h2 className="font-semibold text-sc-text">Daily streak</h2>
            <p className="text-xs text-sc-dim">
              {streakEnded
                ? `Streak ended · best ${longestStreak} · claim to restart`
                : currentStreak > 0
                  ? `Day ${currentStreak} of ${TRACK_DAYS} · best ${longestStreak}`
                  : 'No streak yet · claim today to start'}
            </p>
          </div>
        </div>

        {/* Status chip - today's claim state at a glance */}
        <div className="shrink-0 text-right">
          {rewardResult ? (
            <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-1 rounded-full bg-green-500/15 text-green-400 border border-green-500/30">
              <Check className="w-3 h-3" /> Claimed
            </span>
          ) : claimable ? (
            <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-1 rounded-full bg-orange-500/15 text-orange-400 border border-orange-500/30">
              <Gift className="w-3 h-3" /> Ready
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-1 rounded-full bg-sc-soft/15 text-sc-muted border border-sc-border/30">
              <Check className="w-3 h-3" /> Done today
            </span>
          )}
        </div>
      </div>

      {/* Progress track - 30 equal cells, one per day. Claimed days fill
          orange; gift-box milestones glow amber (reached) or keep an amber
          edge (still ahead); today's cell pulses. Equal cells mean nothing
          can collide - no percentage positioning. */}
      <div className="mt-4 px-1">
        <div className="flex gap-[3px]" role="img" aria-label={`Day ${currentStreak} of ${TRACK_DAYS}`}>
          {Array.from({ length: TRACK_DAYS }, (_, i) => {
            const day = i + 1;
            const reached = day <= currentStreak;
            const isToday = day === currentStreak;
            const milestone = (STREAK_MILESTONES as readonly number[]).includes(day);
            return (
              <div
                key={day}
                title={milestone ? `Day ${day} - gift box` : `Day ${day}`}
                className={`h-4 flex-1 rounded-[3px] transition-colors ${
                  reached
                    ? milestone
                      ? 'bg-amber-400 shadow-[0_0_6px_rgba(251,191,36,0.6)]'
                      : isToday
                        ? 'bg-orange-400 shadow-[0_0_8px_rgba(251,146,60,0.7)]'
                        : 'bg-orange-500'
                    : milestone
                      ? 'bg-sc-soft border border-amber-500/50'
                      : 'bg-sc-soft border border-sc-border/40'
                }`}
              />
            );
          })}
        </div>
        {/* Milestone legend - the days that drop a gift box */}
        <div className="mt-2 flex items-center justify-between text-[10px] font-semibold">
          <span className={currentStreak >= 1 ? 'text-orange-300' : 'text-sc-dim'}>Day 1</span>
          {STREAK_MILESTONES.map((day) => (
            <span
              key={day}
              className={`inline-flex items-center gap-1 ${currentStreak >= day ? 'text-amber-300' : 'text-sc-dim'}`}
            >
              <Package className="w-3 h-3" />
              {day}
            </span>
          ))}
        </div>
      </div>

      {/* Next milestone callout */}
      {nextMilestone !== null && (
        <div className="mt-2.5 flex items-center gap-2 text-xs">
          <Trophy className="w-3.5 h-3.5 text-amber-400 shrink-0" />
          <p className="text-sc-muted">
            Gift box at <span className="text-sc-text font-medium">Day {nextMilestone}</span>
            {daysToMilestone > 0 && (
              <span className="text-sc-dim"> · {daysToMilestone} day{daysToMilestone === 1 ? '' : 's'} away</span>
            )}
            {nextMilestone === 30 ? ' (+50 VP)' : ''}
          </p>
        </div>
      )}
      {nextMilestone === null && currentStreak >= 30 && (
        <div className="mt-2.5 flex items-center gap-2 text-xs">
          <Trophy className="w-3.5 h-3.5 text-amber-400 shrink-0" />
          <p className="text-sc-muted">All gift boxes earned - max rewards daily.</p>
        </div>
      )}

      {/* Result / CTA */}
      {rewardResult ? (
        <div className="mt-4 sm:mt-auto rounded-lg bg-green-500/10 border border-green-500/20 px-3 py-2.5">
          <p className="text-sm font-semibold text-green-400">
            +{formatCredits(rewardResult.creditReward)} {creditLabel(rewardResult.creditReward)} · +{rewardResult.xpReward} XP · Day {rewardResult.newStreak}
          </p>
          {rewardResult.bonusLootBox && (
            <p className="text-xs text-brand-300 mt-0.5 flex items-center gap-1">
              <Package className="w-3 h-3" /> Gift box added to inventory
            </p>
          )}
          {nextClaimAt && (
            <p className="text-[11px] text-sc-dim mt-1">Next: {formatNextClaim(nextClaimAt)}</p>
          )}
        </div>
      ) : !claimable && !isPending ? (
        // Claimed state is a status, not an action - plain centered line, no boxed button
        <div className="mt-4 sm:mt-auto sm:pt-3 flex items-center justify-center gap-2 text-sm text-sc-dim">
          <Check className="w-4 h-4 text-green-400 shrink-0" />
          <span>{nextClaimAt ? <>Claimed · next <span className="whitespace-nowrap">{formatNextClaim(nextClaimAt)}</span></> : 'Claimed today'}</span>
        </div>
      ) : (
        <div className="mt-4 sm:mt-auto sm:flex sm:justify-center">
          <button
            onClick={onClaim}
            disabled={!claimable}
            className="w-full sm:w-auto flex items-center justify-center gap-2 py-2.5 px-5 sm:px-8 rounded-lg bg-orange-500/15 border border-orange-500/30 text-orange-300 hover:bg-orange-500/25 text-sm font-semibold whitespace-nowrap transition-all disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {isPending ? (
              <><Loader2 className="w-4 h-4 animate-spin" /> Claiming…</>
            ) : streakEnded ? (
              <><Gift className="w-4 h-4" /> Restart streak · +{formatCredits(todayReward)} {creditLabel(todayReward)}</>
            ) : currentStreak === 0 ? (
              <><Gift className="w-4 h-4" /> Start streak · +{formatCredits(todayReward)} {creditLabel(todayReward)}</>
            ) : (
              <><Gift className="w-4 h-4" /> Claim Day {nextDay} · +{formatCredits(todayReward)} {creditLabel(todayReward)}</>
            )}
          </button>
          {rewardError && (
            <p className="text-xs text-red-400 mt-2" role="alert">
              {rewardError} - your streak is safe; try again.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
