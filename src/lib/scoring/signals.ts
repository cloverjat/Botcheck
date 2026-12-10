import { ENGAGEMENT_BENCHMARKS, PLATFORM_LABELS, SIGNAL_LABELS, SIGNAL_WEIGHTS, THRESHOLDS, type SignalId } from "@/lib/config";
import { fmtHours, fmtNum, fmtPct } from "@/lib/format";
import type { ScoringInput, SignalResult } from "./types";

const HOUR = 3600_000;
const DAY = 24 * HOUR;

const isNum = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);

/** 1 at or below `riskAt`, 0 at or above `safeAt`, linear in between. */
export function linearRisk(value: number, riskAt: number, safeAt: number): number {
  if (value <= riskAt) return 1;
  if (value >= safeAt) return 0;
  return (safeAt - value) / (safeAt - riskAt);
}

const round2 = (n: number) => Math.round(n * 100) / 100;

function result(id: SignalId, risk: number | null, reason: string): SignalResult {
  return { id, label: SIGNAL_LABELS[id], weight: SIGNAL_WEIGHTS[id], risk: risk == null ? null : round2(risk), reason };
}

const noData = (id: SignalId, reason: string) => result(id, null, reason);

// 1. Engagement vs views
export function engagementSignal(i: ScoringInput): SignalResult {
  const id = "engagement";
  if (!isNum(i.likes) || i.views <= 0) return noData(id, "Like count isn't public, so engagement can't be measured.");
  const engagements = i.likes + (i.comments ?? 0) + (i.shares ?? 0);
  const rate = engagements / i.views;
  const bench = ENGAGEMENT_BENCHMARKS[i.platform];
  const ratio = rate / bench;
  const t = THRESHOLDS.engagement;
  const base = `${fmtPct(rate)} of viewers engaged, vs about ${fmtPct(bench)} typical on ${PLATFORM_LABELS[i.platform]} (${ratio.toFixed(2)}×).`;
  if (ratio > t.suspiciouslyHighAbove) {
    return result(id, t.suspiciouslyHighRisk, `${base} That's unusually high, which can mean bought likes.`);
  }
  const risk = linearRisk(ratio, t.riskAtOrBelow, t.safeAtOrAbove);
  const tail = risk >= 0.99 ? " Far too few people engaged for this many views." : risk > 0 ? " Lower than normal." : " Healthy.";
  return result(id, risk, base + tail);
}

// 2. Comments
export function commentsSignal(i: ScoringInput): SignalResult {
  const id = "comments";
  if (!isNum(i.comments) || i.views <= 0) return noData(id, "Comment count isn't available (comments may be turned off).");
  const t = THRESHOLDS.comments;
  const per1k = (i.comments / i.views) * 1000;
  let risk: number;
  let reason: string;
  if (i.comments === 0 && i.views >= t.zeroCommentViews) {
    risk = 1;
    reason = `No comments at all on ${fmtNum(i.views)} views.`;
  } else {
    risk = linearRisk(per1k, t.per1kRiskAtOrBelow, t.per1kSafeAtOrAbove);
    reason = `${per1k.toFixed(2)} comments per 1,000 views${risk >= 0.99 ? " — very few people are talking about it." : risk > 0 ? " — on the low side." : " — normal."}`;
  }
  if (risk > 0 && isNum(i.followers) && i.followers > i.views) {
    risk *= t.bigAccountFactor;
    reason += ` Discounted: the account has more followers (${fmtNum(i.followers)}) than the post has views, so quiet comment sections are more common.`;
  }
  return result(id, risk, reason);
}

// 3. Shares + saves
export function sharesSavesSignal(i: ScoringInput): SignalResult {
  const id = "sharesSaves";
  if (!isNum(i.shares) && !isNum(i.saves)) return noData(id, "This platform doesn't show shares or saves publicly.");
  if (i.views <= 0) return noData(id, "No views yet.");
  const t = THRESHOLDS.sharesSaves;
  const pct = (((i.shares ?? 0) + (i.saves ?? 0)) / i.views) * 100;
  const risk = linearRisk(pct, t.pctRiskAtOrBelow, t.pctSafeAtOrAbove);
  return result(id, risk, `Shares + saves are ${pct.toFixed(3).replace(/\.?0+$/, "")}% of views${risk >= 0.99 ? " — almost nobody passed it on." : risk > 0 ? " — lower than normal." : " — normal."}`);
}

/** Hours from publish until views first reached 80% of the latest peak. Returns null if it can't be known. */
export function hoursTo80Pct(i: ScoringInput): number | null {
  const snaps = i.snapshots ?? [];
  if (!i.publishedAt || snaps.length === 0) return null;
  const published = Date.parse(i.publishedAt);
  const peak = Math.max(...snaps.map((s) => s.views));
  if (peak <= 0) return null;
  const idx = snaps.findIndex((s) => s.views >= 0.8 * peak);
  const hours = (Date.parse(snaps[idx].fetchedAt) - published) / HOUR;
  // If the very first snapshot was already past 80%, we only know an upper bound.
  // An upper bound under 24h still tells us it was fast; beyond that we can't say.
  if (idx === 0 && hours > 24) return null;
  return Math.max(0, hours);
}

// 4. Spike shape
export function spikeSignal(i: ScoringInput): SignalResult {
  const id = "spike";
  const now = i.now ?? new Date();
  if (!i.publishedAt) return noData(id, "Post time unknown.");
  const ageH = (now.getTime() - Date.parse(i.publishedAt)) / HOUR;
  if (ageH < THRESHOLDS.spike.minPostAgeHours) return noData(id, "Judged once the post is 24 hours old.");
  const h = hoursTo80Pct(i);
  if (h == null) return noData(id, "We started tracking too late to see how fast the views arrived.");
  const step = THRESHOLDS.spike.steps.find((s) => h <= s.hours);
  const risk = step ? step.risk : 0;
  const text = `Reached 80% of its views within ${fmtHours(h)} of posting`;
  return result(id, risk, risk >= 1 ? `${text} — a sudden burst, typical of bought views.` : risk > 0 ? `${text} — faster than organic growth usually is.` : `${text} — gradual, organic-looking growth.`);
}

// 5. Views dropped later
export function viewDropSignal(i: ScoringInput): SignalResult {
  const id = "viewDrop";
  const snaps = i.snapshots ?? [];
  if (snaps.length < 2) return noData(id, "Needs at least two checks over time.");
  const peak = Math.max(...snaps.map((s) => s.views));
  const latest = snaps[snaps.length - 1].views;
  if (peak <= 0) return noData(id, "No views recorded yet.");
  const drop = (peak - latest) / peak;
  const t = THRESHOLDS.viewDrop;
  if (drop > t.high) return result(id, 1, `Views fell ${fmtPct(drop, 0)} from their peak (${fmtNum(peak)} → ${fmtNum(latest)}). Platforms remove fake views when they catch them.`);
  if (drop >= t.medium) return result(id, 0.5, `Views fell ${fmtPct(drop, 0)} from their peak (${fmtNum(peak)} → ${fmtNum(latest)}), a sign some views were removed.`);
  return result(id, 0, "Views haven't dropped since we started tracking.");
}

// 6. Vs the creator's usual posts
export function creatorBaselineSignal(i: ScoringInput): SignalResult {
  const id = "creatorBaseline";
  const b = i.baseline;
  const t = THRESHOLDS.creatorBaseline;
  if (!b || b.sampleSize < t.minSample || b.avgViews <= 0) return noData(id, "Not enough recent posts from this creator to compare.");
  const multiple = i.views / b.avgViews;
  if (multiple < t.aboveAverageFactor) {
    return result(id, 0, `${multiple.toFixed(1)}× this creator's average of ${fmtNum(b.avgViews)} views over ${b.sampleSize} recent posts — in their normal range.`);
  }
  if (!isNum(i.likes) || b.avgLikeRate <= 0) return noData(id, `${multiple.toFixed(1)}× their usual views, but likes aren't public so we can't compare.`);
  const likeRate = i.likes / i.views;
  const rel = likeRate / b.avgLikeRate;
  const risk = rel < t.likeRateHigh ? 1 : rel < t.likeRateMedium ? 0.5 : 0;
  const base = `${multiple.toFixed(1)}× their usual views, with a like rate of ${fmtPct(likeRate)} vs their usual ${fmtPct(b.avgLikeRate)} (${rel.toFixed(2)}×).`;
  return result(id, risk, risk > 0 ? `${base} A real breakout usually keeps the like rate; this one doesn't.` : `${base} The like rate held up, so it looks like a genuine breakout.`);
}

// 7–9. Analytics (entered by hand, later from connected accounts)
export function audienceCountrySignal(i: ScoringInput): SignalResult {
  const id = "audienceCountry";
  const v = i.analytics?.targetCountryPct;
  if (!isNum(v)) return noData(id, "Add the creator's analytics to check where viewers are.");
  const t = THRESHOLDS.audienceCountry;
  const risk = linearRisk(v, t.targetPctRiskAtOrBelow, t.targetPctSafeAtOrAbove);
  return result(id, risk, `${v}% of views come from the target countries${risk > 0.5 ? " — most viewers are from elsewhere, common with view farms." : risk > 0 ? " — lower than expected." : "."}`);
}

export function watchTimeSignal(i: ScoringInput): SignalResult {
  const id = "watchTime";
  const v = i.analytics?.avgPctViewed;
  if (!isNum(v)) return noData(id, "Add the creator's analytics to check watch time.");
  const t = THRESHOLDS.watchTime;
  const risk = linearRisk(v, t.avgPctViewedRiskAtOrBelow, t.avgPctViewedSafeAtOrAbove);
  return result(id, risk, `Viewers watched ${v}% of the video on average${risk > 0.5 ? " — bot views often drop off almost immediately." : risk > 0 ? " — on the low side." : "."}`);
}

export function feedTrafficSignal(i: ScoringInput): SignalResult {
  const id = "feedTraffic";
  const v = i.analytics?.feedTrafficPct;
  if (!isNum(v)) return noData(id, "Add the creator's analytics to check where views came from.");
  const t = THRESHOLDS.feedTraffic;
  const risk = linearRisk(v, t.feedPctRiskAtOrBelow, t.feedPctSafeAtOrAbove);
  return result(id, risk, `${v}% of views came from the main feed${risk > 0.5 ? " — real short-form views mostly come from the feed, not direct links." : risk > 0 ? " — lower than usual." : "."}`);
}

// 10. Comment quality (labelled by Claude, see src/lib/commentQuality.ts)
export function commentQualitySignal(i: ScoringInput): SignalResult {
  const id = "commentQuality";
  const d = i.commentQualityDetail;
  const counts = d && d.sample > 0 ? ` (${d.real} of ${d.sample} read look real, ${d.generic} generic, ${d.suspicious} spam or bot-like)` : "";
  switch (i.commentQuality) {
    case "mostly_real":
      return result(id, 0, `Comments are mostly specific and from real-looking accounts${counts}.`);
    case "mixed":
      return result(id, 0.4, `Comments are a mix of real ones and generic or emoji-only ones${counts}.`);
    case "mostly_generic":
      return result(id, 1, `Comments are mostly generic, emoji-only or bot-like${counts}.`);
    default:
      return noData(id, "Not enough comments to read yet.");
  }
}

// 11. Account
export function accountSignal(i: ScoringInput): SignalResult {
  const id = "account";
  const now = i.now ?? new Date();
  const t = THRESHOLDS.account;
  const hasAge = !!i.accountCreatedAt;
  const hasFollowers = isNum(i.followers);
  if (!hasAge && !hasFollowers) return noData(id, "Account details aren't public.");
  const reasons: string[] = [];
  let risk = 0;
  if (hasAge) {
    const days = (now.getTime() - Date.parse(i.accountCreatedAt!)) / DAY;
    if (days < t.veryNewDays) {
      risk = Math.max(risk, 1);
      reasons.push(`The account is only ${Math.max(0, Math.floor(days))} days old.`);
    } else if (days < t.newDays) {
      risk = Math.max(risk, 0.5);
      reasons.push(`The account is ${Math.floor(days)} days old.`);
    }
  }
  if (hasFollowers && i.followers! < t.tinyFollowers && i.views >= t.tinyFollowersViews) {
    risk = Math.max(risk, t.tinyFollowersRisk);
    reasons.push(`Only ${fmtNum(i.followers)} followers but ${fmtNum(i.views)} views.`);
  }
  if (reasons.length === 0) reasons.push("Established account; nothing unusual.");
  return result(id, risk, reasons.join(" "));
}

export const ALL_SIGNALS = [
  engagementSignal,
  commentsSignal,
  sharesSavesSignal,
  spikeSignal,
  viewDropSignal,
  creatorBaselineSignal,
  audienceCountrySignal,
  watchTimeSignal,
  feedTrafficSignal,
  commentQualitySignal,
  accountSignal,
];
