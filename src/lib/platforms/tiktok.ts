import type { CreatorBaseline } from "@/lib/scoring/types";
import { createApifyClient, type ApifyClient } from "./apify";
import { PlatformError, type CommentSample, type ParsedLink, type PlatformAdapter, type PostStats } from "./types";

/**
 * TikTok via Apify. Field names follow the Clockworks TikTok Scraper output
 * (playCount, diggCount, commentCount, shareCount, collectCount, createTimeISO, authorMeta.*).
 * Every read is defensive: an unexpected or missing field becomes null, never 0.
 */

const DEFAULT_POST_ACTOR = "clockworks~tiktok-scraper";
const DEFAULT_COMMENTS_ACTOR = "clockworks~tiktok-comments-scraper";
const BASELINE_POSTS = 20;

type Item = Record<string, any>;
type Fetch = typeof fetch;

const num = (...vals: unknown[]): number | null => {
  for (const v of vals) {
    if (v == null || v === "") continue;
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return null;
};

const NO_DOWNLOADS = {
  shouldDownloadVideos: false,
  shouldDownloadCovers: false,
  shouldDownloadSubtitles: false,
  shouldDownloadSlideshowImages: false,
  shouldDownloadAvatars: false,
};

function views(it: Item) {
  return num(it.playCount, it.stats?.playCount, it.videoMeta?.playCount);
}
function likes(it: Item) {
  return num(it.diggCount, it.stats?.diggCount, it.likeCount);
}
function itemId(it: Item): string | null {
  return it.id != null ? String(it.id) : null;
}
function publishedAt(it: Item): string | null {
  if (typeof it.createTimeISO === "string") return it.createTimeISO;
  const t = num(it.createTime);
  return t ? new Date(t * 1000).toISOString() : null;
}

/** An item that is really an error report (private, deleted, region-blocked…). */
function errorOf(it: Item): string | null {
  const e = it.error ?? it.errorDescription ?? it.errorCode;
  return e ? String(e) : null;
}

export function parseTikTokPost(items: Item[], link: ParsedLink): Omit<PostStats, "baseline"> {
  const it = items.find((i) => !errorOf(i) && views(i) != null) ?? null;
  if (!it) {
    const err = items.map(errorOf).find(Boolean) ?? "";
    if (/private/i.test(err)) throw new PlatformError("private", `TikTok: ${err}`);
    throw new PlatformError("not_found", `TikTok returned no data${err ? `: ${err}` : ""} for ${link.canonicalUrl}`);
  }
  const a: Item = it.authorMeta ?? it.author ?? {};
  return {
    views: views(it) ?? 0,
    likes: likes(it),
    comments: num(it.commentCount, it.stats?.commentCount),
    shares: num(it.shareCount, it.stats?.shareCount),
    saves: num(it.collectCount, it.stats?.collectCount),
    publishedAt: publishedAt(it),
    title: typeof it.text === "string" && it.text.trim() ? it.text.trim().slice(0, 200) : null,
    thumbnailUrl: it.videoMeta?.coverUrl ?? it.covers?.default ?? null,
    author: {
      id: a.id != null ? String(a.id) : null,
      name: a.nickName ?? a.nickname ?? a.name ?? null,
      handle: a.name ?? a.uniqueId ?? null,
      followers: num(a.fans, a.followerCount, it.authorStats?.followerCount),
      // TikTok doesn't expose account creation dates publicly; the actor only sometimes has it.
      createdAt: num(a.createTime) ? new Date(num(a.createTime)! * 1000).toISOString() : null,
    },
  };
}

export function baselineFromItems(items: Item[], excludeId: string): CreatorBaseline | null {
  const posts = items
    .filter((i) => !errorOf(i) && itemId(i) !== excludeId)
    .map((i) => ({ views: views(i) ?? 0, likes: likes(i) }))
    .filter((p) => p.views > 0)
    .slice(0, BASELINE_POSTS);
  if (posts.length === 0) return null;
  const avgViews = posts.reduce((a, p) => a + p.views, 0) / posts.length;
  const liked = posts.filter((p) => p.likes != null);
  const avgLikeRate = liked.length ? liked.reduce((a, p) => a + p.likes! / p.views, 0) / liked.length : 0;
  return { avgViews: Math.round(avgViews), avgLikeRate, sampleSize: posts.length };
}

export function parseTikTokComments(items: Item[]): CommentSample[] {
  return items
    .filter((c) => !errorOf(c) && typeof c.text === "string")
    .map((c) => ({
      text: c.text as string,
      author: c.uniqueId ?? c.user?.uniqueId ?? null,
      authorHasAvatar: typeof c.avatarThumbnail === "string" ? !/default|placeholder/i.test(c.avatarThumbnail) && c.avatarThumbnail.length > 0 : null,
      likes: num(c.diggCount),
    }));
}

function handleFromUrl(url: string): string | null {
  const m = url.match(/tiktok\.com\/@([^/]+)\//);
  return m ? m[1] : null;
}

export function createTikTokAdapter(opts: { apify?: ApifyClient; fetchImpl?: Fetch } = {}): PlatformAdapter {
  const apify = opts.apify ?? createApifyClient();
  const doFetch: Fetch = opts.fetchImpl ?? fetch;
  const postActor = () => process.env.APIFY_TIKTOK_ACTOR || DEFAULT_POST_ACTOR;
  const commentsActor = () => process.env.APIFY_TIKTOK_COMMENTS_ACTOR || DEFAULT_COMMENTS_ACTOR;

  return {
    platform: "tiktok",
    isConfigured: () => apify.isConfigured(),

    /** vm.tiktok.com/XXXX → https://www.tiktok.com/@user/video/123 (one redirect hop, no credits used). */
    async resolveLink(link) {
      if (!link.externalId.startsWith("short:")) return link;
      let location: string | null = null;
      try {
        const res = await doFetch(link.canonicalUrl, { method: "HEAD", redirect: "manual", signal: AbortSignal.timeout(8000) });
        location = res.headers.get("location");
      } catch {
        /* fall through */
      }
      const m = location?.match(/tiktok\.com\/@([^/?]+)\/(?:video|photo)\/(\d+)/);
      if (!m) throw new PlatformError("not_found", `Couldn't expand TikTok short link ${link.canonicalUrl}`);
      return { platform: "tiktok", externalId: m[2], canonicalUrl: `https://www.tiktok.com/@${m[1]}/video/${m[2]}` };
    },

    async fetchPost(link) {
      const items = await apify.run<Item>(postActor(), { postURLs: [link.canonicalUrl], resultsPerPage: 1, ...NO_DOWNLOADS });
      const post = parseTikTokPost(items, link);

      // The creator's recent videos, for "vs their usual posts". Optional: failures don't fail the check.
      let baseline: CreatorBaseline | null = null;
      const handle = post.author.handle ?? handleFromUrl(link.canonicalUrl);
      if (handle) {
        try {
          const recent = await apify.run<Item>(postActor(), { profiles: [handle], resultsPerPage: BASELINE_POSTS + 1, ...NO_DOWNLOADS });
          baseline = baselineFromItems(recent, link.externalId);
          // Profile items carry fresher follower counts when the post item lacks them.
          if (post.author.followers == null) {
            const f = recent.map((r) => num(r.authorMeta?.fans)).find((v) => v != null);
            if (f != null) post.author.followers = f;
          }
        } catch (e) {
          if (e instanceof PlatformError && e.code === "quota") throw e;
          console.warn("tiktok baseline failed", (e as Error).message);
        }
      }
      return { ...post, baseline };
    },

    async fetchComments(link, max) {
      const items = await apify.run<Item>(commentsActor(), { postURLs: [link.canonicalUrl], commentsPerPost: max, maxRepliesPerComment: 0 });
      return parseTikTokComments(items).slice(0, max);
    },
  };
}
