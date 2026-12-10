import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

let client: SupabaseClient | null = null;

/** Server-side Supabase client using the service-role key. Never import from client components. */
export function db(): SupabaseClient {
  if (client) return client;
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set");
  client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  return client;
}

export interface PostRow {
  id: string;
  platform: "youtube" | "tiktok" | "instagram" | "x";
  external_id: string;
  canonical_url: string;
  title: string | null;
  thumbnail_url: string | null;
  author_id: string | null;
  author_name: string | null;
  author_handle: string | null;
  author_followers: number | null;
  author_created_at: string | null;
  published_at: string | null;
  baseline: { avgViews: number; avgLikeRate: number; sampleSize: number } | null;
  analytics: { targetCountryPct?: number | null; avgPctViewed?: number | null; feedTrafficPct?: number | null } | null;
  analytics_source: "manual" | "youtube";
  analytics_verified_at: string | null;
  analytics_detail: { countries: { code: string; views: number }[]; traffic: { type: string; views: number }[] } | null;
  comment_quality: "mostly_real" | "mixed" | "mostly_generic" | null;
  comment_quality_detail: import("@/lib/scoring/types").CommentQualityDetail | null;
  comment_quality_at: string | null;
  comment_quality_comments: number | null;
  status: "ok" | "unavailable" | "error";
  last_error: string | null;
  is_public: boolean;
  created_at: string;
  last_fetched_at: string | null;
  next_check_at: string | null;
  tracking_until: string | null;
  latest_views: number | null;
  latest_score: number | null;
  latest_band: string | null;
  latest_confidence: string | null;
}

export interface SnapshotRow {
  id: number;
  post_id: string;
  fetched_at: string;
  views: number;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  saves: number | null;
  followers: number | null;
}

export interface ScoreRow {
  id: number;
  post_id: string;
  computed_at: string;
  score: number | null;
  band: string;
  confidence: string;
  signals_used: number;
  signals: import("@/lib/scoring/types").SignalResult[];
  trigger: string;
}
