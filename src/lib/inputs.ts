import type { PostRow, SnapshotRow } from "@/lib/db";
import type { ScoringInput } from "@/lib/scoring/types";

/** Turn stored rows into the scoring input. Snapshots must be oldest first. */
export function buildScoringInput(post: PostRow, snapshots: SnapshotRow[], now = new Date()): ScoringInput {
  const latest = snapshots[snapshots.length - 1];
  return {
    platform: post.platform,
    views: latest?.views ?? post.latest_views ?? 0,
    likes: latest?.likes ?? null,
    comments: latest?.comments ?? null,
    shares: latest?.shares ?? null,
    saves: latest?.saves ?? null,
    publishedAt: post.published_at,
    followers: latest?.followers ?? post.author_followers,
    accountCreatedAt: post.author_created_at,
    baseline: post.baseline,
    snapshots: snapshots.map((s) => ({ fetchedAt: s.fetched_at, views: s.views })),
    analytics: post.analytics,
    commentQuality: post.comment_quality,
    commentQualityDetail: post.comment_quality_detail,
    now,
  };
}
