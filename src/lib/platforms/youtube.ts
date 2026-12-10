import { PlatformError, type CommentSample, type ParsedLink, type PlatformAdapter, type PostStats } from "./types";
import type { CreatorBaseline } from "@/lib/scoring/types";

const API = "https://www.googleapis.com/youtube/v3";
const BASELINE_POSTS = 20;

type Fetch = typeof fetch;

const num = (v: unknown): number | null => (v == null || v === "" ? null : Number.isFinite(Number(v)) ? Number(v) : null);

export function createYouTubeAdapter(opts: { apiKey?: string; fetchImpl?: Fetch } = {}): PlatformAdapter {
  const apiKey = () => opts.apiKey ?? process.env.YOUTUBE_API_KEY;
  const doFetch: Fetch = opts.fetchImpl ?? fetch;

  async function call(path: string, params: Record<string, string>): Promise<any> {
    const key = apiKey();
    if (!key) throw new PlatformError("not_configured", "YOUTUBE_API_KEY is not set");
    const qs = new URLSearchParams({ ...params, key });
    let res: Response;
    try {
      res = await doFetch(`${API}/${path}?${qs}`, { cache: "no-store" });
    } catch (e) {
      throw new PlatformError("provider", `YouTube request failed: ${(e as Error).message}`);
    }
    if (res.ok) return res.json();
    const body = await res.json().catch(() => ({}));
    const reason: string = body?.error?.errors?.[0]?.reason ?? "";
    if (res.status === 403 && /quota|rateLimit|dailyLimit/i.test(reason)) throw new PlatformError("quota", `YouTube quota: ${reason}`);
    if (res.status === 404) throw new PlatformError("not_found", `YouTube 404 on ${path}`);
    throw new PlatformError("provider", `YouTube ${res.status} ${reason}`);
  }

  async function baselineFor(uploadsPlaylistId: string | undefined, excludeId: string): Promise<CreatorBaseline | null> {
    if (!uploadsPlaylistId) return null;
    try {
      const list = await call("playlistItems", { part: "contentDetails", playlistId: uploadsPlaylistId, maxResults: String(BASELINE_POSTS + 1) });
      const ids: string[] = (list.items ?? []).map((it: any) => it.contentDetails?.videoId).filter((id: string) => id && id !== excludeId).slice(0, BASELINE_POSTS);
      if (ids.length === 0) return null;
      const vids = await call("videos", { part: "statistics", id: ids.join(",") });
      const stats = (vids.items ?? []).map((v: any) => ({ views: num(v.statistics?.viewCount) ?? 0, likes: num(v.statistics?.likeCount) }));
      const withViews = stats.filter((s: any) => s.views > 0);
      if (withViews.length === 0) return null;
      const avgViews = withViews.reduce((a: number, s: any) => a + s.views, 0) / withViews.length;
      const liked = withViews.filter((s: any) => s.likes != null);
      const avgLikeRate = liked.length ? liked.reduce((a: number, s: any) => a + s.likes / s.views, 0) / liked.length : 0;
      return { avgViews: Math.round(avgViews), avgLikeRate, sampleSize: withViews.length };
    } catch (e) {
      // The baseline is a nice-to-have; a playlist error shouldn't fail the whole check.
      if (e instanceof PlatformError && e.code === "quota") throw e;
      return null;
    }
  }

  return {
    platform: "youtube",
    isConfigured: () => !!apiKey(),
    async fetchPost(link: ParsedLink): Promise<PostStats> {
      const data = await call("videos", { part: "snippet,statistics,status", id: link.externalId });
      const v = data.items?.[0];
      if (!v) throw new PlatformError("not_found", "Video not found");
      if (v.status?.privacyStatus === "private") throw new PlatformError("private", "Video is private");
      if (!v.statistics || v.statistics.viewCount == null) throw new PlatformError("private", "Video stats are hidden");

      const channelId: string | undefined = v.snippet?.channelId;
      let channel: any = null;
      if (channelId) {
        const ch = await call("channels", { part: "snippet,statistics,contentDetails", id: channelId });
        channel = ch.items?.[0] ?? null;
      }
      const baseline = await baselineFor(channel?.contentDetails?.relatedPlaylists?.uploads, link.externalId);
      const thumbs = v.snippet?.thumbnails ?? {};

      return {
        views: num(v.statistics.viewCount) ?? 0,
        likes: num(v.statistics.likeCount),
        comments: num(v.statistics.commentCount),
        shares: null, // not exposed by the YouTube Data API
        saves: null,
        publishedAt: v.snippet?.publishedAt ?? null,
        title: v.snippet?.title ?? null,
        thumbnailUrl: (thumbs.high ?? thumbs.medium ?? thumbs.default)?.url ?? null,
        author: {
          id: channelId ?? null,
          name: channel?.snippet?.title ?? v.snippet?.channelTitle ?? null,
          handle: channel?.snippet?.customUrl ?? null,
          followers: channel?.statistics?.hiddenSubscriberCount ? null : num(channel?.statistics?.subscriberCount),
          createdAt: channel?.snippet?.publishedAt ?? null,
        },
        baseline,
      };
    },

    async fetchComments(link: ParsedLink, max: number): Promise<CommentSample[]> {
      try {
        const data = await call("commentThreads", {
          part: "snippet",
          videoId: link.externalId,
          maxResults: String(Math.min(100, max)),
          order: "relevance",
          textFormat: "plainText",
        });
        return (data.items ?? []).map((t: any) => {
          const c = t.snippet?.topLevelComment?.snippet ?? {};
          return {
            text: String(c.textDisplay ?? c.textOriginal ?? ""),
            author: c.authorDisplayName ?? null,
            authorHasAvatar: null, // YouTube always returns an image URL, even for default avatars
            likes: num(c.likeCount),
          };
        }).filter((c: CommentSample) => c.text.trim().length > 0);
      } catch (e) {
        // Comments turned off on the video come back as a 403; treat as "no comments to read".
        if (e instanceof PlatformError && e.code === "provider") return [];
        throw e;
      }
    },
  };
}
