import { describe, expect, it } from "vitest";
import { createYouTubeAdapter } from "@/lib/platforms/youtube";
import { PlatformError } from "@/lib/platforms/types";

const link = { platform: "youtube" as const, externalId: "dQw4w9WgXcQ", canonicalUrl: "https://www.youtube.com/shorts/dQw4w9WgXcQ" };

function mockFetch(routes: Record<string, unknown | ((u: URL) => Response)>) {
  const calls: string[] = [];
  const impl = (async (input: RequestInfo | URL) => {
    const u = new URL(String(input));
    const name = u.pathname.split("/").pop()!;
    calls.push(name);
    const r = routes[name];
    if (typeof r === "function") return (r as (u: URL) => Response)(u);
    return new Response(JSON.stringify(r ?? { items: [] }), { status: 200 });
  }) as typeof fetch;
  return { impl, calls };
}

describe("YouTube adapter", () => {
  it("maps video, channel and baseline", async () => {
    let videosCall = 0;
    const { impl } = mockFetch({
      videos: (u: URL) => {
        videosCall++;
        if (videosCall === 1) {
          expect(u.searchParams.get("key")).toBe("k");
          return Response.json({ items: [{ snippet: { channelId: "UC1", publishedAt: "2026-12-01T00:00:00Z", title: "Clip", channelTitle: "Chan", thumbnails: { high: { url: "t.jpg" } } }, statistics: { viewCount: "10000", likeCount: "400", commentCount: "20" }, status: { privacyStatus: "public" } }] });
        }
        return Response.json({ items: [
          { statistics: { viewCount: "1000", likeCount: "50" } },
          { statistics: { viewCount: "3000", likeCount: "90" } },
        ] });
      },
      channels: { items: [{ snippet: { title: "Chan", customUrl: "@chan", publishedAt: "2020-01-01T00:00:00Z" }, statistics: { subscriberCount: "5000" }, contentDetails: { relatedPlaylists: { uploads: "UU1" } } }] },
      playlistItems: { items: [{ contentDetails: { videoId: "dQw4w9WgXcQ" } }, { contentDetails: { videoId: "a" } }, { contentDetails: { videoId: "b" } }] },
    });
    const stats = await createYouTubeAdapter({ apiKey: "k", fetchImpl: impl }).fetchPost(link);
    expect(stats.views).toBe(10000);
    expect(stats.likes).toBe(400);
    expect(stats.comments).toBe(20);
    expect(stats.shares).toBeNull();
    expect(stats.author).toEqual({ id: "UC1", name: "Chan", handle: "@chan", followers: 5000, createdAt: "2020-01-01T00:00:00Z" });
    expect(stats.baseline).toEqual({ avgViews: 2000, avgLikeRate: (0.05 + 0.03) / 2, sampleSize: 2 });
  });

  it("hidden likes and subscribers become null, not 0", async () => {
    const { impl } = mockFetch({
      videos: { items: [{ snippet: { channelId: "UC1" }, statistics: { viewCount: "500" }, status: {} }] },
      channels: { items: [{ snippet: {}, statistics: { hiddenSubscriberCount: true, subscriberCount: "0" }, contentDetails: {} }] },
    });
    const stats = await createYouTubeAdapter({ apiKey: "k", fetchImpl: impl }).fetchPost(link);
    expect(stats.likes).toBeNull();
    expect(stats.author.followers).toBeNull();
    expect(stats.baseline).toBeNull();
  });

  it("missing video → not_found; quota → quota", async () => {
    const empty = mockFetch({ videos: { items: [] } });
    await expect(createYouTubeAdapter({ apiKey: "k", fetchImpl: empty.impl }).fetchPost(link)).rejects.toMatchObject({ code: "not_found" });

    const quota = mockFetch({ videos: () => new Response(JSON.stringify({ error: { errors: [{ reason: "quotaExceeded" }] } }), { status: 403 }) });
    const err = await createYouTubeAdapter({ apiKey: "k", fetchImpl: quota.impl }).fetchPost(link).catch((e) => e);
    expect(err).toBeInstanceOf(PlatformError);
    expect(err.code).toBe("quota");
  });

  it("reports not configured without a key", () => {
    const prev = process.env.YOUTUBE_API_KEY;
    delete process.env.YOUTUBE_API_KEY;
    expect(createYouTubeAdapter().isConfigured()).toBe(false);
    if (prev) process.env.YOUTUBE_API_KEY = prev;
  });
});
