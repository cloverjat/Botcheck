import type { ScoringInput } from "@/lib/scoring/types";

export const NOW = new Date("2026-12-10T12:00:00Z");
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3600_000).toISOString();

/**
 * Reference example: a clearly botted clip.
 * 250K views in 2 hours from a 5-day-old, 300-follower account, almost no engagement,
 * then 40% of the views removed by the platform.
 */
export const BOTTED: ScoringInput = {
  platform: "tiktok",
  views: 150_000,
  likes: 900,
  comments: 3,
  shares: 10,
  saves: 5,
  publishedAt: hoursAgo(72),
  followers: 300,
  accountCreatedAt: hoursAgo(5 * 24),
  baseline: { avgViews: 2_000, avgLikeRate: 0.05, sampleSize: 18 },
  snapshots: [
    { fetchedAt: hoursAgo(71), views: 120_000 },
    { fetchedAt: hoursAgo(70), views: 250_000 },
    { fetchedAt: hoursAgo(48), views: 251_000 },
    { fetchedAt: hoursAgo(24), views: 180_000 },
    { fetchedAt: hoursAgo(0), views: 150_000 },
  ],
  analytics: { targetCountryPct: 8, avgPctViewed: 6, feedTrafficPct: 4 },
  commentQuality: "mostly_generic",
  now: NOW,
};

/**
 * Reference example: a real clip.
 * Gradual growth over two days, healthy likes/comments/shares, an established
 * account with a normal audience.
 */
export const REAL: ScoringInput = {
  platform: "tiktok",
  views: 48_000,
  likes: 2_600,
  comments: 140,
  shares: 300,
  saves: 250,
  publishedAt: hoursAgo(96),
  followers: 21_000,
  accountCreatedAt: hoursAgo(2 * 365 * 24),
  baseline: { avgViews: 30_000, avgLikeRate: 0.055, sampleSize: 20 },
  snapshots: [
    { fetchedAt: hoursAgo(93), views: 4_000 },
    { fetchedAt: hoursAgo(80), views: 15_000 },
    { fetchedAt: hoursAgo(60), views: 32_000 },
    { fetchedAt: hoursAgo(40), views: 41_000 },
    { fetchedAt: hoursAgo(0), views: 48_000 },
  ],
  analytics: { targetCountryPct: 78, avgPctViewed: 62, feedTrafficPct: 81 },
  commentQuality: "mostly_real",
  now: NOW,
};
