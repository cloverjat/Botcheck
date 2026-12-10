import { COMMENT_QUALITY, TRACKING } from "@/lib/config";

const HOUR = 3600_000;
const DAY = 24 * HOUR;

export function trackingUntil(firstSeen: Date): Date {
  return new Date(firstSeen.getTime() + TRACKING.totalDays * DAY);
}

/**
 * Every 3 hours for the first 3 days after we first saw the link, then daily up to 30 days.
 * Returns null once tracking has finished.
 */
export function nextCheckAt(firstSeen: Date, now: Date): Date | null {
  const end = trackingUntil(firstSeen).getTime();
  if (now.getTime() >= end) return null;
  const early = now.getTime() < firstSeen.getTime() + TRACKING.earlyPhaseDays * DAY;
  const next = now.getTime() + (early ? TRACKING.earlyIntervalHours : TRACKING.lateIntervalHours) * HOUR;
  return new Date(Math.min(next, end));
}

export function isFresh(lastFetchedAt: string | null, now: Date): boolean {
  if (!lastFetchedAt) return false;
  return now.getTime() - Date.parse(lastFetchedAt) < TRACKING.cacheMinutes * 60_000;
}

/**
 * Read comments on the first check, then again only when the comment count has grown
 * a lot and the last read is over a day old. Keeps LLM and scraper spend per post small.
 */
export function shouldReadComments(
  post: { comment_quality_at: string | null; comment_quality_comments: number | null },
  currentComments: number | null,
  now: Date,
): boolean {
  if (currentComments != null && currentComments < COMMENT_QUALITY.minComments) return false;
  if (!post.comment_quality_at) return true;
  const ageH = (now.getTime() - Date.parse(post.comment_quality_at)) / 3600_000;
  if (ageH < COMMENT_QUALITY.recheckAfterHours) return false;
  const before = post.comment_quality_comments ?? 0;
  return currentComments != null && currentComments >= Math.max(COMMENT_QUALITY.minComments, before * COMMENT_QUALITY.recheckGrowthFactor);
}
