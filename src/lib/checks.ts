import "server-only";
import { classifyComments, isConfigured as llmConfigured } from "@/lib/commentQuality";
import { COMMENT_QUALITY, RATE_LIMIT, TRACKING } from "@/lib/config";
import { db, type PostRow, type ScoreRow, type SnapshotRow } from "@/lib/db";
import { buildScoringInput } from "@/lib/inputs";
import { getAdapter, parseLink, PlatformError, type PostStats } from "@/lib/platforms";
import { allow } from "@/lib/ratelimit";
import { scorePost } from "@/lib/scoring";
import type { ManualAnalytics } from "@/lib/scoring/types";
import { isFresh, nextCheckAt, shouldReadComments, trackingUntil } from "@/lib/tracking";

export class RateLimitedError extends Error {
  constructor() {
    super("You've run a lot of checks in the last hour. Please wait a bit and try again.");
    this.name = "RateLimitedError";
  }
}

function must<T>(res: { data: T | null; error: { message: string } | null }, what: string): T {
  if (res.error) throw new Error(`${what}: ${res.error.message}`);
  return res.data as T;
}

async function loadSnapshots(postId: string): Promise<SnapshotRow[]> {
  return must(await db().from("snapshots").select("*").eq("post_id", postId).order("fetched_at", { ascending: true }), "load snapshots");
}

/** Recompute and store the score for a post from everything we know about it. */
export async function rescore(postId: string, trigger: "check" | "cron" | "analytics" | "comments") {
  const post = must<PostRow>(await db().from("posts").select("*").eq("id", postId).single(), "load post");
  const snaps = await loadSnapshots(postId);
  const result = scorePost(buildScoringInput(post, snaps));
  must(
    await db().from("scores").insert({
      post_id: postId,
      score: result.score,
      band: result.band,
      confidence: result.confidence,
      signals_used: result.signalsUsed,
      signals: result.signals,
      trigger,
    }),
    "insert score",
  );
  must(
    await db().from("posts").update({ latest_score: result.score, latest_band: result.band, latest_confidence: result.confidence }).eq("id", postId),
    "update post score",
  );
  return result;
}

function postFields(stats: PostStats) {
  return {
    title: stats.title,
    thumbnail_url: stats.thumbnailUrl,
    author_id: stats.author.id,
    author_name: stats.author.name,
    author_handle: stats.author.handle,
    author_followers: stats.author.followers,
    author_created_at: stats.author.createdAt,
    published_at: stats.publishedAt,
    baseline: stats.baseline,
    latest_views: stats.views,
  };
}

async function insertSnapshot(postId: string, stats: PostStats, at: Date) {
  must(
    await db().from("snapshots").insert({
      post_id: postId,
      fetched_at: at.toISOString(),
      views: stats.views,
      likes: stats.likes,
      comments: stats.comments,
      shares: stats.shares,
      saves: stats.saves,
      followers: stats.author.followers,
    }),
    "insert snapshot",
  );
}

/** Re-fetch a tracked post, store a snapshot and rescore. Used by the cron and repeat checks. */
export async function refreshPost(post: PostRow, trigger: "check" | "cron"): Promise<void> {
  const now = new Date();
  const next = nextCheckAt(new Date(post.created_at), now);
  try {
    const stats = await getAdapter(post.platform).fetchPost({ platform: post.platform, externalId: post.external_id, canonicalUrl: post.canonical_url });
    await insertSnapshot(post.id, stats, now);
    must(
      await db().from("posts").update({ ...postFields(stats), status: "ok", last_error: null, last_fetched_at: now.toISOString(), next_check_at: next?.toISOString() ?? null }).eq("id", post.id),
      "update post",
    );
    await rescore(post.id, trigger);
  } catch (e) {
    const gone = e instanceof PlatformError && (e.code === "not_found" || e.code === "private" || e.code === "no_views");
    const transient = e instanceof PlatformError && (e.code === "quota" || e.code === "provider" || e.code === "not_configured");
    await db()
      .from("posts")
      .update({
        status: gone ? "unavailable" : transient ? "ok" : "error",
        last_error: (e as Error).message.slice(0, 500),
        last_fetched_at: now.toISOString(),
        // Gone posts stop being tracked; transient errors retry at the next slot.
        next_check_at: gone ? null : next?.toISOString() ?? null,
      })
      .eq("id", post.id);
    throw e;
  }
}

/**
 * Handle a pasted link: return the id of the post to show.
 * Re-uses a recent fetch (≤30 min old) without spending API credits.
 */
export async function runCheck(rawUrl: string, ip: string): Promise<{ id: string; cached: boolean }> {
  let link = parseLink(rawUrl);
  const now = new Date();
  // Short and share links (vm.tiktok.com/…, instagram.com/share/…) are expanded first
  // so they share a cache entry with the full link.
  if (link.externalId.startsWith("short:") || link.externalId.startsWith("share:")) {
    const a = getAdapter(link.platform);
    if (a.resolveLink) link = await a.resolveLink(link);
  }

  const existing = must<PostRow | null>(await db().from("posts").select("*").eq("canonical_url", link.canonicalUrl).maybeSingle(), "find post");
  if (existing && (isFresh(existing.last_fetched_at, now) || existing.status === "unavailable")) {
    return { id: existing.id, cached: true };
  }

  if (existing) {
    // We already have history for this post: show it even if a fresh fetch isn't possible right now.
    if (!(await allow("check", ip, RATE_LIMIT.checksPerWindow, RATE_LIMIT.windowSeconds))) return { id: existing.id, cached: true };
    try {
      await refreshPost(existing, "check");
    } catch (e) {
      if (!(e instanceof PlatformError)) throw e;
      return { id: existing.id, cached: true };
    }
    return { id: existing.id, cached: false };
  }

  const adapter = getAdapter(link.platform); // fails fast for unsupported platforms, before spending a rate-limit hit
  if (!(await allow("check", ip, RATE_LIMIT.checksPerWindow, RATE_LIMIT.windowSeconds))) throw new RateLimitedError();

  const stats = await adapter.fetchPost(link);
  const next = nextCheckAt(now, now);
  const inserted = await db()
    .from("posts")
    .insert({
      platform: link.platform,
      external_id: link.externalId,
      canonical_url: link.canonicalUrl,
      ...postFields(stats),
      created_at: now.toISOString(),
      last_fetched_at: now.toISOString(),
      next_check_at: next?.toISOString() ?? null,
      tracking_until: trackingUntil(now).toISOString(),
    })
    .select("id")
    .single();

  if (inserted.error) {
    // Two people pasted the same new link at once: use the row the other request created.
    if (inserted.error.code === "23505") {
      const row = must<{ id: string }>(await db().from("posts").select("id").eq("canonical_url", link.canonicalUrl).single(), "find post");
      return { id: row.id, cached: true };
    }
    throw new Error(`insert post: ${inserted.error.message}`);
  }
  const id = (inserted.data as { id: string }).id;
  await insertSnapshot(id, stats, now);
  await rescore(id, "check");
  return { id, cached: false };
}

/**
 * Read the post's comments and label them with Claude, then rescore.
 * Runs after the response for fresh checks and inline in the cron. Never throws.
 */
export async function updateCommentQuality(postId: string): Promise<void> {
  try {
    if (!llmConfigured()) return;
    const post = must<PostRow>(await db().from("posts").select("*").eq("id", postId).single(), "load post");
    if (post.status !== "ok") return;
    const latest = must<SnapshotRow | null>(
      await db().from("snapshots").select("*").eq("post_id", postId).order("fetched_at", { ascending: false }).limit(1).maybeSingle(),
      "latest snapshot",
    );
    if (!shouldReadComments(post, latest?.comments ?? null, new Date())) return;
    const adapter = getAdapter(post.platform);
    if (!adapter.fetchComments) return;

    const comments = await adapter.fetchComments({ platform: post.platform, externalId: post.external_id, canonicalUrl: post.canonical_url }, COMMENT_QUALITY.maxComments);
    const result = await classifyComments(comments);
    must(
      await db()
        .from("posts")
        .update({
          comment_quality: result?.quality ?? null,
          comment_quality_detail: result ? { real: result.real, generic: result.generic, suspicious: result.suspicious, sample: result.sample } : null,
          comment_quality_at: new Date().toISOString(),
          comment_quality_comments: latest?.comments ?? null,
        })
        .eq("id", postId),
      "save comment quality",
    );
    if (result) await rescore(postId, "comments");
  } catch (e) {
    console.error(`comment quality for ${postId} failed`, (e as Error).message);
  }
}

/** Analytics pulled from the creator's own account. They replace (and lock) any hand-entered numbers. */
export async function saveVerifiedAnalytics(postId: string, source: "youtube", analytics: ManualAnalytics, detail: PostRow["analytics_detail"]) {
  must(
    await db()
      .from("posts")
      .update({ analytics, analytics_source: source, analytics_verified_at: new Date().toISOString(), analytics_detail: detail })
      .eq("id", postId),
    "save verified analytics",
  );
  return rescore(postId, "analytics");
}

function cleanPct(v: unknown): number | null {
  if (v === "" || v == null) return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0 || n > 100) throw new Error("Percentages must be between 0 and 100.");
  return Math.round(n * 10) / 10;
}

export async function saveAnalytics(postId: string, input: Record<string, unknown>) {
  const current = must<{ analytics_source: string } | null>(await db().from("posts").select("analytics_source").eq("id", postId).maybeSingle(), "load post");
  if (!current) throw new Error("Check not found.");
  if (current.analytics_source !== "manual") throw new Error("These analytics were verified from the creator's account and can't be edited here.");
  const analytics: ManualAnalytics = {
    targetCountryPct: cleanPct(input.targetCountryPct),
    avgPctViewed: cleanPct(input.avgPctViewed),
    feedTrafficPct: cleanPct(input.feedTrafficPct),
  };
  const res = await db().from("posts").update({ analytics }).eq("id", postId).select("id");
  if (res.error) throw new Error(res.error.message);
  if (!res.data?.length) throw new Error("Check not found.");
  return rescore(postId, "analytics");
}

export interface CheckView {
  post: PostRow;
  snapshots: SnapshotRow[];
  score: ScoreRow | null;
}

export async function getCheck(id: string): Promise<CheckView | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const post = must<PostRow | null>(await db().from("posts").select("*").eq("id", id).maybeSingle(), "load post");
  if (!post) return null;
  const [snapshots, score] = await Promise.all([
    loadSnapshots(id),
    db().from("scores").select("*").eq("post_id", id).order("computed_at", { ascending: false }).limit(1).maybeSingle(),
  ]);
  return { post, snapshots, score: must<ScoreRow | null>(score, "load score") };
}

export async function recentChecks(limit = 8): Promise<PostRow[]> {
  return must(
    await db().from("posts").select("*").eq("is_public", true).not("latest_score", "is", null).order("last_fetched_at", { ascending: false }).limit(limit),
    "recent checks",
  );
}

/**
 * Refresh everything that is due. Called by the cron route.
 * Runs a few posts at a time and stops starting new ones near the time budget;
 * anything left over is still due and is picked up by the next run.
 */
/** Ids of tracked posts whose next re-check is due, oldest first. */
export async function dueIds(limit: number): Promise<string[]> {
  const rows = must<{ id: string }[]>(
    await db().from("posts").select("id").eq("status", "ok").lte("next_check_at", new Date().toISOString()).order("next_check_at", { ascending: true }).limit(limit),
    "load due posts",
  );
  return rows.map((r) => r.id);
}

/**
 * One scheduled re-check. Stats and comments are separate steps so each fits in one
 * short serverless request (Netlify caps synchronous functions at 60 seconds).
 */
export async function refreshOne(postId: string, task: "stats" | "comments" | "all"): Promise<"done" | "skipped"> {
  if (task === "all") {
    // Used by the Supabase scheduler (pg_cron + pg_net), where each post gets its own request.
    const result = await refreshOne(postId, "stats");
    if (result === "done") await updateCommentQuality(postId);
    return result;
  }
  if (task === "comments") {
    await updateCommentQuality(postId);
    return "done";
  }
  const post = must<PostRow | null>(await db().from("posts").select("*").eq("id", postId).maybeSingle(), "load post");
  if (!post || post.status !== "ok" || !post.next_check_at || new Date(post.next_check_at) > new Date()) return "skipped";
  await refreshPost(post, "cron");
  return "done";
}
