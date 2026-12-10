import type { CreatorBaseline } from "@/lib/scoring/types";
import { createApifyClient, type ApifyClient, APIFY_BASELINE_TIMEOUT_SECS } from "./apify";
import { PlatformError, type CommentSample, type ParsedLink, type PlatformAdapter, type PostStats } from "./types";
import { itemError, num } from "./util";

/**
 * X (Twitter) via Apify's Tweet Scraper V2 (apidojo~tweet-scraper), which costs a
 * fraction of the official pay-per-use API. Field names follow that actor's output:
 * viewCount, likeCount, replyCount, retweetCount, quoteCount, bookmarkCount, createdAt,
 * author.{userName, name, id, followers, createdAt, profilePicture}.
 */

const DEFAULT_ACTOR = "apidojo~tweet-scraper";
const BASELINE_POSTS = 20;

type Item = Record<string, any>;

const DEFAULT_AVATAR = /default_profile_images|default_profile_normal/i;

function isTweet(it: Item): boolean {
  return !itemError(it) && !it.noResults && it.id != null && (it.type == null || it.type === "tweet");
}

function iso(v: unknown): string | null {
  if (typeof v !== "string" && typeof v !== "number") return null;
  const t = typeof v === "number" ? v : Date.parse(v);
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}

export function parseXPost(items: Item[], link: ParsedLink): Omit<PostStats, "baseline"> {
  const it = items.find((i) => isTweet(i) && String(i.id) === link.externalId) ?? items.find(isTweet) ?? null;
  if (!it) {
    const err = items.map(itemError).find(Boolean) ?? "";
    if (/protected|private|suspended/i.test(err)) throw new PlatformError("private", `X: ${err}`);
    throw new PlatformError("not_found", `X returned no data${err ? `: ${err}` : ""} for ${link.canonicalUrl}`);
  }
  const views = num(it.viewCount, it.views);
  // Posts from before X started counting views (late 2022) have none.
  if (views == null || views <= 0) throw new PlatformError("no_views", `X post ${link.externalId} has no view count`);
  const retweets = num(it.retweetCount);
  const quotes = num(it.quoteCount);
  const a: Item = it.author ?? {};
  const text = typeof (it.fullText ?? it.text) === "string" ? String(it.fullText ?? it.text).trim() : "";
  return {
    views,
    likes: num(it.likeCount, it.favoriteCount),
    comments: num(it.replyCount),
    shares: retweets == null && quotes == null ? null : (retweets ?? 0) + (quotes ?? 0),
    saves: num(it.bookmarkCount),
    publishedAt: iso(it.createdAt),
    title: text ? text.split("\n")[0].slice(0, 200) : null,
    thumbnailUrl: it.extendedEntities?.media?.[0]?.media_url_https ?? it.media?.[0]?.media_url_https ?? null,
    author: {
      id: a.id != null ? String(a.id) : null,
      name: a.name ?? a.userName ?? null,
      handle: a.userName ?? a.screen_name ?? null,
      followers: num(a.followers, a.followersCount),
      createdAt: iso(a.createdAt),
    },
  };
}

export function baselineFromTweets(items: Item[], excludeId: string): CreatorBaseline | null {
  const posts = items
    .filter((i) => isTweet(i) && String(i.id) !== excludeId && !i.isReply && !i.isRetweet && !i.retweetedTweet)
    .map((i) => ({ views: num(i.viewCount) ?? 0, likes: num(i.likeCount) }))
    .filter((p) => p.views > 0)
    .slice(0, BASELINE_POSTS);
  if (!posts.length) return null;
  const avgViews = posts.reduce((s, p) => s + p.views, 0) / posts.length;
  const liked = posts.filter((p) => p.likes != null);
  const avgLikeRate = liked.length ? liked.reduce((s, p) => s + p.likes! / p.views, 0) / liked.length : 0;
  return { avgViews: Math.round(avgViews), avgLikeRate, sampleSize: posts.length };
}

export function parseXReplies(items: Item[], postId: string): CommentSample[] {
  return items
    .filter((i) => isTweet(i) && String(i.id) !== postId)
    .map((i) => {
      const pic: unknown = i.author?.profilePicture;
      // Replies start with "@handle"; drop the leading mentions so the classifier reads the words.
      const text = String(i.fullText ?? i.text ?? "").replace(/^(@\w+\s*)+/, "").trim();
      return {
        text,
        author: i.author?.userName ?? null,
        authorHasAvatar: typeof pic === "string" ? pic.length > 0 && !DEFAULT_AVATAR.test(pic) : null,
        likes: num(i.likeCount),
      };
    })
    .filter((c) => c.text.length > 0);
}

export function createXAdapter(opts: { apify?: ApifyClient } = {}): PlatformAdapter {
  const apify = opts.apify ?? createApifyClient();
  const actor = () => process.env.APIFY_X_ACTOR || DEFAULT_ACTOR;

  return {
    platform: "x",
    isConfigured: () => apify.isConfigured(),

    async fetchPost(link) {
      const items = await apify.run<Item>(actor(), { startUrls: [link.canonicalUrl], maxItems: 1 });
      const post = parseXPost(items, link);

      let baseline: CreatorBaseline | null = null;
      if (post.author.handle) {
        try {
          const recent = await apify.run<Item>(actor(), { searchTerms: [`from:${post.author.handle} -filter:replies`], sort: "Latest", maxItems: BASELINE_POSTS + 1 }, APIFY_BASELINE_TIMEOUT_SECS);
          baseline = baselineFromTweets(recent, link.externalId);
        } catch (e) {
          if (e instanceof PlatformError && e.code === "quota") throw e;
          console.warn("x baseline failed", (e as Error).message);
        }
      }
      return { ...post, baseline };
    },

    async fetchComments(link, max) {
      const items = await apify.run<Item>(actor(), { searchTerms: [`conversation_id:${link.externalId}`], sort: "Latest", maxItems: max + 1 });
      return parseXReplies(items, link.externalId).slice(0, max);
    },
  };
}
