import type { Platform, SignalId } from "@/lib/config";

export interface SnapshotPoint {
  fetchedAt: string; // ISO
  views: number;
}

export interface CreatorBaseline {
  avgViews: number;
  avgLikeRate: number; // likes / views, 0..1
  sampleSize: number;
}

export interface ManualAnalytics {
  /** % of views from the countries the campaign targets (0–100). */
  targetCountryPct?: number | null;
  /** Average % of the video watched (0–100). */
  avgPctViewed?: number | null;
  /** % of views from the For You / Shorts / Reels feed (0–100). */
  feedTrafficPct?: number | null;
}

export type CommentQuality = "mostly_real" | "mixed" | "mostly_generic";

export interface CommentQualityDetail {
  real: number;
  generic: number;
  suspicious: number;
  sample: number;
}

export interface ScoringInput {
  platform: Platform;
  views: number;
  likes?: number | null;
  comments?: number | null;
  shares?: number | null;
  saves?: number | null;
  publishedAt?: string | null;
  followers?: number | null;
  accountCreatedAt?: string | null;
  baseline?: CreatorBaseline | null;
  /** Oldest first. Includes the latest snapshot. */
  snapshots?: SnapshotPoint[];
  analytics?: ManualAnalytics | null;
  commentQuality?: CommentQuality | null;
  commentQualityDetail?: CommentQualityDetail | null;
  /** Defaults to now. Passed in so tests are deterministic. */
  now?: Date;
}

export interface SignalResult {
  id: SignalId;
  label: string;
  weight: number;
  /** 0..1, or null when there is no data for this signal. */
  risk: number | null;
  reason: string;
}

export type Confidence = "High" | "Medium" | "Low";

export interface ScoreResult {
  score: number | null; // 0..100, null if no signal had data
  band: string;
  tone: "good" | "warning" | "serious" | "critical" | "unknown";
  confidence: Confidence;
  signalsUsed: number;
  signals: SignalResult[]; // sorted by risk, highest first; no-data signals last
}
