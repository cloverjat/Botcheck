/**
 * Every tunable number lives here so it is easy to change without touching logic.
 */

export type Platform = "youtube" | "tiktok" | "instagram" | "x";

export const PLATFORM_LABELS: Record<Platform, string> = {
  youtube: "YouTube Shorts",
  tiktok: "TikTok",
  instagram: "Instagram Reels",
  x: "X",
};

/** Typical engagement per view: (likes + comments + shares) / views. */
export const ENGAGEMENT_BENCHMARKS: Record<Platform, number> = {
  tiktok: 0.0385,
  instagram: 0.027,
  youtube: 0.03,
  x: 0.01,
};

export type SignalId =
  | "engagement"
  | "comments"
  | "sharesSaves"
  | "spike"
  | "viewDrop"
  | "creatorBaseline"
  | "audienceCountry"
  | "watchTime"
  | "feedTraffic"
  | "commentQuality"
  | "account";

export const SIGNAL_WEIGHTS: Record<SignalId, number> = {
  engagement: 3,
  comments: 2,
  sharesSaves: 2,
  spike: 1.5,
  viewDrop: 2.5,
  creatorBaseline: 2,
  audienceCountry: 2,
  watchTime: 2,
  feedTraffic: 1.5,
  commentQuality: 1.5,
  account: 1.5,
};

export const SIGNAL_LABELS: Record<SignalId, string> = {
  engagement: "Engagement vs views",
  comments: "Comments",
  sharesSaves: "Shares + saves",
  spike: "Spike shape",
  viewDrop: "Views dropped later",
  creatorBaseline: "Vs the creator's usual posts",
  audienceCountry: "Audience country",
  watchTime: "Watch time",
  feedTraffic: "Feed traffic",
  commentQuality: "Comment quality",
  account: "Account",
};

export const THRESHOLDS = {
  engagement: { riskAtOrBelow: 0.1, safeAtOrAbove: 0.5, suspiciouslyHighAbove: 4, suspiciouslyHighRisk: 0.5 },
  comments: { per1kRiskAtOrBelow: 0.05, per1kSafeAtOrAbove: 0.25, zeroCommentViews: 5000, bigAccountFactor: 0.4 },
  sharesSaves: { pctRiskAtOrBelow: 0.02, pctSafeAtOrAbove: 0.2 },
  spike: { minPostAgeHours: 24, steps: [ { hours: 3, risk: 1 }, { hours: 12, risk: 0.6 }, { hours: 24, risk: 0.3 } ] },
  viewDrop: { high: 0.3, medium: 0.1 },
  creatorBaseline: { minSample: 5, aboveAverageFactor: 5, likeRateHigh: 0.4, likeRateMedium: 0.7 },
  account: { veryNewDays: 7, newDays: 30, tinyFollowers: 100, tinyFollowersViews: 20000, tinyFollowersRisk: 0.8 },
  // Manually entered analytics (and later, connected-account analytics).
  // These three are our own picks: tune them as real data comes in.
  audienceCountry: { targetPctRiskAtOrBelow: 20, targetPctSafeAtOrAbove: 60 },
  watchTime: { avgPctViewedRiskAtOrBelow: 15, avgPctViewedSafeAtOrAbove: 50 },
  feedTraffic: { feedPctRiskAtOrBelow: 15, feedPctSafeAtOrAbove: 50 },
} as const;

export const BANDS = [
  { min: 75, label: "Very likely botted", tone: "critical" },
  { min: 50, label: "Likely botted", tone: "serious" },
  { min: 25, label: "Some flags", tone: "warning" },
  { min: 0, label: "Looks real", tone: "good" },
] as const;

export const CONFIDENCE = { highAtLeast: 7, mediumAtLeast: 4 } as const;

export const TRACKING = {
  /** Re-fetch every N hours during the first phase. */
  earlyIntervalHours: 3,
  earlyPhaseDays: 3,
  lateIntervalHours: 24,
  totalDays: 30,
  /** Don't re-fetch the same link more often than this. */
  cacheMinutes: 30,
  /** Max posts refreshed per cron run (keeps the function inside its time limit). */
  cronBatchSize: 40,
  /** Posts refreshed in parallel per cron run. */
  cronConcurrency: 4,
  /** Stop starting new refreshes after this long (the route's maxDuration is 300s). */
  cronBudgetSeconds: 200,
} as const;

export const COMMENT_QUALITY = {
  /** Claude model used to label comments. */
  model: "claude-opus-5-5",
  maxComments: 100,
  /** Below this many comments the signal has no data. */
  minComments: 5,
  /** Share of comments labelled "real". */
  mostlyRealAtOrAbove: 0.6,
  mostlyGenericAtOrBelow: 0.3,
  /** Re-read comments when the count has grown this much and the last read is this old. */
  recheckGrowthFactor: 1.5,
  recheckAfterHours: 24,
} as const;

export const CONNECTED_ANALYTICS = {
  /**
   * Countries counted as "target" for the audience-country signal (ISO 3166-1 alpha-2).
   * Override per deployment with TARGET_COUNTRIES="US,GB,CA".
   */
  targetCountries: (process.env.TARGET_COUNTRIES || "US,GB,CA,AU,IE,NZ").split(",").map((c) => c.trim().toUpperCase()).filter(Boolean),
  /** YouTube Analytics traffic source types that count as "feed" views. */
  youtubeFeedTrafficTypes: ["SHORTS"],
} as const;

export const RATE_LIMIT = { checksPerWindow: 10, windowSeconds: 3600 } as const;

export const DISCLAIMER =
  "This is an estimate from public signals, not proof of botting. Platforms and campaign sites use their own models.";
