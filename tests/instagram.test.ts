import { describe, expect, it } from "vitest";
import { parseLink } from "@/lib/platforms/detect";
import { createInstagramAdapter, parseInstagramComments, parseInstagramPost, parseInstagramProfile } from "@/lib/platforms/instagram";
import { PlatformError } from "@/lib/platforms/types";

const link = { platform: "instagram" as const, externalId: "C1a2B3c4D5e", canonicalUrl: "https://www.instagram.com/reel/C1a2B3c4D5e/" };

const REEL = {
  id: "321",
  shortCode: "C1a2B3c4D5e",
  type: "Video",
  productType: "clips",
  caption: "Morning routine in 15 seconds\n#routine #morning",
  timestamp: "2026-12-08T09:00:00.000Z",
  videoPlayCount: 240000,
  videoViewCount: 90000,
  likesCount: 6100,
  commentsCount: 310,
  displayUrl: "thumb.jpg",
  ownerId: "55",
  ownerUsername: "dailyjo",
  ownerFullName: "Jo Daily",
};

function fakeApify(fn: (actor: string, input: any) => unknown[] | Error) {
  const calls: { actor: string; input: any }[] = [];
  return {
    calls,
    client: {
      isConfigured: () => true,
      async run(actor: string, input: any) {
        calls.push({ actor, input });
        const r = fn(actor, input);
        if (r instanceof Error) throw r;
        return r as any[];
      },
    },
  };
}

describe("Instagram parsing", () => {
  it("maps a reel, preferring plays over the older view count", () => {
    expect(parseInstagramPost([REEL], link)).toMatchObject({
      views: 240000, likes: 6100, comments: 310, shares: null, saves: null,
      publishedAt: "2026-12-08T09:00:00.000Z", title: "Morning routine in 15 seconds", thumbnailUrl: "thumb.jpg",
      author: { id: "55", name: "Jo Daily", handle: "dailyjo", followers: null, createdAt: null },
    });
  });

  it("hidden likes (-1) become null", () => {
    expect(parseInstagramPost([{ ...REEL, likesCount: -1 }], link).likes).toBeNull();
  });

  it("falls back to videoViewCount, and treats 0 plays as missing", () => {
    expect(parseInstagramPost([{ ...REEL, videoPlayCount: 0 }], link).views).toBe(90000);
  });

  it("photos and carousels → no_views", () => {
    const photo = { ...REEL, type: "Image", productType: undefined, videoPlayCount: undefined, videoViewCount: undefined };
    expect(() => parseInstagramPost([photo], link)).toThrow(expect.objectContaining({ code: "no_views" }));
  });

  it("error items → private / not_found", () => {
    expect(() => parseInstagramPost([{ error: "restricted_page", errorDescription: "Page is private" }], link)).toThrow(expect.objectContaining({ code: "private" }));
    expect(() => parseInstagramPost([{ error: "not_found", errorDescription: "Post does not exist" }], link)).toThrow(expect.objectContaining({ code: "not_found" }));
    expect(() => parseInstagramPost([], link)).toThrow(PlatformError);
  });

  it("profile: followers and a baseline from recent videos only, excluding this reel", () => {
    const r = parseInstagramProfile(
      [{
        followersCount: 18000,
        latestPosts: [
          { shortCode: "C1a2B3c4D5e", type: "Video", videoPlayCount: 240000, likesCount: 6100 },
          { shortCode: "a", type: "Video", videoPlayCount: 10000, likesCount: 500 },
          { shortCode: "b", type: "Video", videoPlayCount: 30000, likesCount: 900 },
          { shortCode: "c", type: "Image", likesCount: 800 },
          { shortCode: "d", type: "Sidecar", likesCount: 700 },
        ],
      }],
      "C1a2B3c4D5e",
    );
    expect(r).toEqual({ followers: 18000, baseline: { avgViews: 20000, avgLikeRate: (0.05 + 0.03) / 2, sampleSize: 2 } });
  });

  it("comments, spotting the default avatar", () => {
    const c = parseInstagramComments([
      { text: "the coffee bit made me laugh", ownerUsername: "sam", ownerProfilePicUrl: "https://scontent.cdninstagram.com/v/t51/123_n.jpg", likesCount: 3 },
      { text: "🔥🔥", ownerUsername: "user8812", ownerProfilePicUrl: "https://scontent.cdninstagram.com/v/t51.2885-19/44884218_345707102882519_2446069589734326272_n.jpg" },
      { id: "no-text" },
    ]);
    expect(c).toEqual([
      { text: "the coffee bit made me laugh", author: "sam", authorHasAvatar: true, likes: 3 },
      { text: "🔥🔥", author: "user8812", authorHasAvatar: false, likes: null },
    ]);
  });
});

describe("Instagram adapter", () => {
  it("fetches the post, then the profile", async () => {
    const f = fakeApify((actor) =>
      actor.includes("profile") ? [{ followersCount: 18000, latestPosts: [] }] : [REEL],
    );
    const stats = await createInstagramAdapter({ apify: f.client }).fetchPost(link);
    expect(f.calls[0]).toMatchObject({ actor: "apify~instagram-scraper", input: { directUrls: [link.canonicalUrl], resultsLimit: 1 } });
    expect(f.calls[1]).toMatchObject({ actor: "apify~instagram-profile-scraper", input: { usernames: ["dailyjo"] } });
    expect(stats.author.followers).toBe(18000);
    expect(stats.baseline).toBeNull();
  });

  it("a failed profile doesn't fail the check, but quota does", async () => {
    const soft = fakeApify((actor) => (actor.includes("profile") ? new PlatformError("provider", "x") : [REEL]));
    expect((await createInstagramAdapter({ apify: soft.client }).fetchPost(link)).views).toBe(240000);
    const quota = fakeApify((actor) => (actor.includes("profile") ? new PlatformError("quota", "402") : [REEL]));
    await expect(createInstagramAdapter({ apify: quota.client }).fetchPost(link)).rejects.toMatchObject({ code: "quota" });
  });

  it("uses the comments actor", async () => {
    const f = fakeApify(() => [{ text: "nice", ownerUsername: "a" }]);
    await createInstagramAdapter({ apify: f.client }).fetchComments!(link, 100);
    expect(f.calls[0]).toMatchObject({ actor: "apify~instagram-comment-scraper", input: { directUrls: [link.canonicalUrl], resultsLimit: 100 } });
  });

  it("expands /share/ links from the redirect", async () => {
    const share = parseLink("https://www.instagram.com/share/reel/BAbc123xyz?igsh=1");
    expect(share).toEqual({ platform: "instagram", externalId: "share:BAbc123xyz", canonicalUrl: "https://www.instagram.com/share/reel/BAbc123xyz/" });
    const fetchImpl = (async () => new Response(null, { status: 302, headers: { location: "https://www.instagram.com/reel/C1a2B3c4D5e/?igsh=1" } })) as unknown as typeof fetch;
    const a = createInstagramAdapter({ apify: fakeApify(() => []).client, fetchImpl });
    expect(await a.resolveLink!(share)).toEqual(link);
  });
});
