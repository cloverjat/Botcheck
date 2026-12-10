import type { Platform } from "@/lib/config";
import type { CreatorBaseline } from "@/lib/scoring/types";

export interface ParsedLink {
  platform: Platform;
  /** The platform's id for the post (video id, shortcode…). */
  externalId: string;
  /** Normalised URL with tracking params removed. Used as the cache key. */
  canonicalUrl: string;
}

/** Everything an adapter returns. Missing numbers are null, never 0. */
export interface PostStats {
  views: number;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  saves: number | null;
  publishedAt: string | null;
  title: string | null;
  thumbnailUrl: string | null;
  author: {
    id: string | null;
    name: string | null;
    handle: string | null;
    followers: number | null;
    createdAt: string | null;
  };
  /** The creator's usual numbers over their recent posts, excluding this one. */
  baseline: CreatorBaseline | null;
}

/** One public comment, as much as the provider exposes. */
export interface CommentSample {
  text: string;
  author: string | null;
  /** null when the provider can't tell (e.g. YouTube always returns an image). */
  authorHasAvatar: boolean | null;
  likes: number | null;
}

export interface PlatformAdapter {
  platform: Platform;
  /** False when the server is missing the API key / provider token. */
  isConfigured(): boolean;
  /** Optional: turn a short link (e.g. vm.tiktok.com/XXXX) into the full canonical link before caching. */
  resolveLink?(link: ParsedLink): Promise<ParsedLink>;
  fetchPost(link: ParsedLink): Promise<PostStats>;
  /** Optional: up to `max` public comments, for the comment-quality check. */
  fetchComments?(link: ParsedLink, max: number): Promise<CommentSample[]>;
}

export type PlatformErrorCode = "not_found" | "private" | "no_views" | "unsupported" | "not_configured" | "quota" | "provider";

export class PlatformError extends Error {
  constructor(public code: PlatformErrorCode, message: string) {
    super(message);
    this.name = "PlatformError";
  }
}

export const FRIENDLY_ERRORS: Record<PlatformErrorCode, string> = {
  not_found: "We couldn't find that post. It may have been deleted, or the link is wrong.",
  private: "That post is private or age-restricted, so its stats aren't public.",
  no_views: "That post has no public view count (Instagram photos and carousels, and X posts from before late 2022, don't). Paste a video link instead.",
  unsupported: "That platform isn't supported yet. We support YouTube Shorts, TikTok, Instagram Reels and X.",
  not_configured: "This platform isn't set up on the server yet.",
  quota: "We've hit the data provider's limit for now. Please try again in a little while.",
  provider: "The data provider had a problem. Please try again in a minute.",
};
