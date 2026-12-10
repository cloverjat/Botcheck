import type { CreatorBaseline } from "@/lib/scoring/types";
import { createApifyClient, type ApifyClient, APIFY_BASELINE_TIMEOUT_SECS } from "./apify";
import { PlatformError, type CommentSample, type ParsedLink, type PlatformAdapter, type PostStats } from "./types";
import { itemError, num } from "./util";

/**
 * Instagram Reels via Apify. Field names follow Apify's own Instagram actors
 * (instagram-scraper, instagram-profile-scraper, instagram-comment-scraper):
 * videoPlayCount / videoViewCount, likesCount, commentsCount, timestamp, ownerUsername,
 * followersCount, latestPosts. Instagram doesn't expose shares, saves or account age publicly.
 */

const DEFAULT_POST_ACTOR = "apify~instagram-scraper";
const DEFAULT_PROFILE_ACTOR = "apify~instagram-profile-scraper";
const DEFAULT_COMMENTS_ACTOR = "apify~instagram-comment-scraper";

type Item = Record<string, any>;

/** Instagram's shared placeholder avatar (anonymous silhouette). */
const DEFAULT_AVATAR = /44884218_345707102882519_2446069589734326272|instagram\.com\/static\/images\/anonymousUser/i;

/** Reels show "plays" publicly; older videos only have videoViewCount. 0 is treated as missing (a known scraper glitch). */
function views(it: Item): number | null {
  for (const c of [it.videoPlayCount, it.igPlayCount, it.playCount, it.videoViewCount]) {
    const v = num(c);
    if (v != null && v > 0) return v;
  }
  return null;
}

/** Hidden like counts come back as -1 or null. */
function likes(it: Item): number | null {
  const v = num(it.likesCount, it.likeCount);
  return v != null && v >= 0 ? v : null;
}

function isVideo(it: Item): boolean {
  return it.type === "Video" || it.productType === "clips" || it.isVideo === true || views(it) != null;
}

export function parseInstagramPost(items: Item[], link: ParsedLink): Omit<PostStats, "baseline"> {
  const it = items.find((i) => !itemError(i)) ?? null;
  if (!it) {
    const err = items.map(itemError).find(Boolean) ?? "";
    if (/private|restricted|login|age/i.test(err)) throw new PlatformError("private", `Instagram: ${err}`);
    throw new PlatformError("not_found", `Instagram returned no data${err ? `: ${err}` : ""} for ${link.canonicalUrl}`);
  }
  const v = views(it);
  if (v == null) {
    throw new PlatformError("no_views", `Instagram post ${link.externalId} has no view count (type ${it.type ?? "unknown"})`);
  }
  const caption = typeof it.caption === "string" ? it.caption.trim() : "";
  return {
    views: v,
    likes: likes(it),
    comments: num(it.commentsCount, it.commentCount),
    shares: null,
    saves: null,
    publishedAt: typeof it.timestamp === "string" ? it.timestamp : num(it.takenAtTimestamp) ? new Date(num(it.takenAtTimestamp)! * 1000).toISOString() : null,
    title: caption ? caption.split("\n")[0].slice(0, 200) : null,
    thumbnailUrl: it.displayUrl ?? null,
    author: {
      id: it.ownerId != null ? String(it.ownerId) : null,
      name: it.ownerFullName || it.ownerUsername || null,
      handle: it.ownerUsername ?? null,
      followers: null, // filled from the profile scraper
      createdAt: null, // not public on Instagram
    },
  };
}

export function parseInstagramProfile(items: Item[], excludeShortCode: string): { followers: number | null; baseline: CreatorBaseline | null } {
  const p = items.find((i) => !itemError(i));
  if (!p) return { followers: null, baseline: null };
  const posts: Item[] = Array.isArray(p.latestPosts) ? p.latestPosts : [];
  const videos = posts
    .filter((i) => i.shortCode !== excludeShortCode && isVideo(i))
    .map((i) => ({ views: views(i) ?? 0, likes: likes(i) }))
    .filter((x) => x.views > 0);
  let baseline: CreatorBaseline | null = null;
  if (videos.length) {
    const avgViews = videos.reduce((a, x) => a + x.views, 0) / videos.length;
    const liked = videos.filter((x) => x.likes != null);
    const avgLikeRate = liked.length ? liked.reduce((a, x) => a + x.likes! / x.views, 0) / liked.length : 0;
    baseline = { avgViews: Math.round(avgViews), avgLikeRate, sampleSize: videos.length };
  }
  return { followers: num(p.followersCount, p.edge_followed_by?.count), baseline };
}

export function parseInstagramComments(items: Item[]): CommentSample[] {
  return items
    .filter((c) => !itemError(c) && typeof c.text === "string")
    .map((c) => {
      const pic: unknown = c.ownerProfilePicUrl ?? c.owner?.profile_pic_url;
      return {
        text: c.text as string,
        author: c.ownerUsername ?? c.owner?.username ?? null,
        authorHasAvatar: typeof pic === "string" ? pic.length > 0 && !DEFAULT_AVATAR.test(pic) : null,
        likes: num(c.likesCount),
      };
    });
}

export function createInstagramAdapter(opts: { apify?: ApifyClient; fetchImpl?: typeof fetch } = {}): PlatformAdapter {
  const apify = opts.apify ?? createApifyClient();
  const doFetch = opts.fetchImpl ?? fetch;
  const postActor = () => process.env.APIFY_INSTAGRAM_ACTOR || DEFAULT_POST_ACTOR;
  const profileActor = () => process.env.APIFY_INSTAGRAM_PROFILE_ACTOR || DEFAULT_PROFILE_ACTOR;
  const commentsActor = () => process.env.APIFY_INSTAGRAM_COMMENTS_ACTOR || DEFAULT_COMMENTS_ACTOR;

  return {
    platform: "instagram",
    isConfigured: () => apify.isConfigured(),

    /** instagram.com/share/reel/<token>/ → https://www.instagram.com/reel/<code>/ (one redirect hop). */
    async resolveLink(link) {
      if (!link.externalId.startsWith("share:")) return link;
      let location: string | null = null;
      try {
        const res = await doFetch(link.canonicalUrl, { method: "HEAD", redirect: "manual", signal: AbortSignal.timeout(8000) });
        location = res.headers.get("location");
      } catch {
        /* fall through */
      }
      const m = location?.match(/instagram\.com\/(?:[^/]+\/)?(?:p|reel|reels|tv)\/([A-Za-z0-9_-]+)/);
      if (!m) throw new PlatformError("not_found", `Couldn't expand Instagram share link ${link.canonicalUrl}`);
      return { platform: "instagram", externalId: m[1], canonicalUrl: `https://www.instagram.com/reel/${m[1]}/` };
    },

    async fetchPost(link) {
      const items = await apify.run<Item>(postActor(), { directUrls: [link.canonicalUrl], resultsType: "posts", resultsLimit: 1, addParentData: false });
      const post = parseInstagramPost(items, link);

      // Followers and the creator's recent videos. Optional: failures don't fail the check.
      let baseline: CreatorBaseline | null = null;
      if (post.author.handle) {
        try {
          const profile = parseInstagramProfile(await apify.run<Item>(profileActor(), { usernames: [post.author.handle] }, APIFY_BASELINE_TIMEOUT_SECS), link.externalId);
          post.author.followers = profile.followers;
          baseline = profile.baseline;
        } catch (e) {
          if (e instanceof PlatformError && e.code === "quota") throw e;
          console.warn("instagram profile failed", (e as Error).message);
        }
      }
      return { ...post, baseline };
    },

    async fetchComments(link, max) {
      const items = await apify.run<Item>(commentsActor(), { directUrls: [link.canonicalUrl], resultsLimit: max });
      return parseInstagramComments(items).slice(0, max);
    },
  };
}
