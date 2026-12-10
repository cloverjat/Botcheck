import { describe, expect, it } from "vitest";
import { scorePost, bandFor, confidenceFor } from "@/lib/scoring";
import {
  accountSignal, commentsSignal, creatorBaselineSignal, engagementSignal, linearRisk,
  sharesSavesSignal, spikeSignal, viewDropSignal,
} from "@/lib/scoring/signals";
import type { ScoringInput } from "@/lib/scoring/types";
import { BOTTED, NOW, REAL } from "./fixtures";

const base: ScoringInput = { platform: "youtube", views: 10_000, now: NOW };
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3600_000).toISOString();

describe("reference examples", () => {
  it("botted example scores 90+", () => {
    const r = scorePost(BOTTED);
    expect(r.score).toBeGreaterThanOrEqual(90);
    expect(r.band).toBe("Very likely botted");
    expect(r.confidence).toBe("High");
  });

  it("real example scores under 10", () => {
    const r = scorePost(REAL);
    expect(r.score).toBeLessThan(10);
    expect(r.band).toBe("Looks real");
    expect(r.confidence).toBe("High");
  });

  it("uses every signal when all data is present", () => {
    expect(scorePost(BOTTED).signalsUsed).toBe(11);
    expect(scorePost(REAL).signalsUsed).toBe(11);
  });
});

describe("score maths", () => {
  it("is the weighted average of signals with data, ×100", () => {
    // engagement (w3): 30/10,000 = 0.3% = 0.1× benchmark → risk 1
    // comments (w2): 3 per 1,000 views → risk 0. Score = 3/5 = 60
    const r = scorePost({ ...base, views: 10_000, likes: 0, comments: 30 });
    const used = r.signals.filter((s) => s.risk != null).map((s) => s.id).sort();
    expect(used).toEqual(["comments", "engagement"]);
    expect(r.score).toBe(60);
  });

  it("returns null score with no data", () => {
    const r = scorePost({ platform: "youtube", views: 0, now: NOW });
    expect(r.score).toBeNull();
    expect(r.confidence).toBe("Low");
  });

  it("sorts signals by risk, no-data last", () => {
    const r = scorePost(BOTTED);
    const risks = r.signals.map((s) => s.risk ?? -1);
    expect([...risks].sort((a, b) => b - a)).toEqual(risks);
  });

  it("bands and confidence", () => {
    expect(bandFor(0).label).toBe("Looks real");
    expect(bandFor(24).label).toBe("Looks real");
    expect(bandFor(25).label).toBe("Some flags");
    expect(bandFor(50).label).toBe("Likely botted");
    expect(bandFor(75).label).toBe("Very likely botted");
    expect(confidenceFor(7)).toBe("High");
    expect(confidenceFor(4)).toBe("Medium");
    expect(confidenceFor(3)).toBe("Low");
  });

  it("linearRisk", () => {
    expect(linearRisk(0.1, 0.1, 0.5)).toBe(1);
    expect(linearRisk(0.3, 0.1, 0.5)).toBeCloseTo(0.5);
    expect(linearRisk(0.5, 0.1, 0.5)).toBe(0);
  });
});

describe("signals", () => {
  it("engagement: low, healthy, suspiciously high", () => {
    // youtube benchmark 3%: 0.3% engagement = 0.1× → risk 1
    expect(engagementSignal({ ...base, likes: 30 }).risk).toBe(1);
    // 0.9% = 0.3× → 0.5
    expect(engagementSignal({ ...base, likes: 90 }).risk).toBe(0.5);
    expect(engagementSignal({ ...base, likes: 300 }).risk).toBe(0);
    // 15% = 5× → 0.5 (bought likes)
    expect(engagementSignal({ ...base, likes: 1500 }).risk).toBe(0.5);
    expect(engagementSignal({ ...base, likes: null }).risk).toBeNull();
  });

  it("comments: zero on 5K+ views, big-account discount", () => {
    expect(commentsSignal({ ...base, views: 6000, comments: 0 }).risk).toBe(1);
    expect(commentsSignal({ ...base, views: 4000, comments: 0 }).risk).toBe(1); // still ≤0.05/1k
  });

  it("comments per 1k thresholds", () => {
    expect(commentsSignal({ ...base, views: 100_000, comments: 5 }).risk).toBe(1); // 0.05/1k
    expect(commentsSignal({ ...base, views: 100_000, comments: 15 }).risk).toBe(0.5); // 0.15/1k
    expect(commentsSignal({ ...base, views: 100_000, comments: 25 }).risk).toBe(0); // 0.25/1k
    expect(commentsSignal({ ...base, views: 100_000, comments: 5, followers: 500_000 }).risk).toBe(0.4);
  });

  it("shares + saves", () => {
    expect(sharesSavesSignal({ ...base, views: 100_000, shares: 10, saves: 10 }).risk).toBe(1); // 0.02%
    expect(sharesSavesSignal({ ...base, views: 100_000, shares: 100, saves: 100 }).risk).toBe(0); // 0.2%
    expect(sharesSavesSignal(base).risk).toBeNull();
  });

  it("spike: waits for 24h, then grades hours to 80%", () => {
    const young = { ...base, publishedAt: hoursAgo(10), snapshots: [{ fetchedAt: hoursAgo(9), views: 100 }] };
    expect(spikeSignal(young).risk).toBeNull();
    const fast = { ...base, publishedAt: hoursAgo(30), snapshots: [{ fetchedAt: hoursAgo(28), views: 9000 }, { fetchedAt: hoursAgo(1), views: 10_000 }] };
    expect(spikeSignal(fast).risk).toBe(1);
    const mid = { ...base, publishedAt: hoursAgo(40), snapshots: [{ fetchedAt: hoursAgo(39), views: 1000 }, { fetchedAt: hoursAgo(30), views: 9000 }, { fetchedAt: hoursAgo(1), views: 10_000 }] };
    expect(spikeSignal(mid).risk).toBe(0.6);
    // First seen a week after posting: can't know the shape.
    const late = { ...base, publishedAt: hoursAgo(200), snapshots: [{ fetchedAt: hoursAgo(30), views: 9900 }, { fetchedAt: hoursAgo(1), views: 10_000 }] };
    expect(spikeSignal(late).risk).toBeNull();
  });

  it("view drop", () => {
    const s = (vals: number[]) => vals.map((views, i) => ({ fetchedAt: hoursAgo(10 - i), views }));
    expect(viewDropSignal({ ...base, snapshots: s([100, 200, 120]) }).risk).toBe(1);
    expect(viewDropSignal({ ...base, snapshots: s([100, 200, 170]) }).risk).toBe(0.5);
    expect(viewDropSignal({ ...base, snapshots: s([100, 200, 195]) }).risk).toBe(0);
    expect(viewDropSignal({ ...base, snapshots: s([100]) }).risk).toBeNull();
  });

  it("creator baseline", () => {
    const b = { avgViews: 1000, avgLikeRate: 0.05, sampleSize: 15 };
    expect(creatorBaselineSignal({ ...base, views: 3000, likes: 10, baseline: b }).risk).toBe(0);
    expect(creatorBaselineSignal({ ...base, views: 10_000, likes: 100, baseline: b }).risk).toBe(1); // 1% vs 5% = 0.2×
    expect(creatorBaselineSignal({ ...base, views: 10_000, likes: 300, baseline: b }).risk).toBe(0.5); // 0.6×
    expect(creatorBaselineSignal({ ...base, views: 10_000, likes: 450, baseline: b }).risk).toBe(0); // 0.9×
    expect(creatorBaselineSignal({ ...base, baseline: { ...b, sampleSize: 2 } }).risk).toBeNull();
  });

  it("account", () => {
    expect(accountSignal({ ...base, accountCreatedAt: hoursAgo(24 * 3) }).risk).toBe(1);
    expect(accountSignal({ ...base, accountCreatedAt: hoursAgo(24 * 20) }).risk).toBe(0.5);
    expect(accountSignal({ ...base, views: 25_000, followers: 50, accountCreatedAt: hoursAgo(24 * 400) }).risk).toBe(0.8);
    expect(accountSignal({ ...base, followers: 5000, accountCreatedAt: hoursAgo(24 * 400) }).risk).toBe(0);
    expect(accountSignal(base).risk).toBeNull();
  });
});
