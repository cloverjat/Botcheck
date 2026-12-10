import { describe, expect, it } from "vitest";
import { createApifyClient } from "@/lib/platforms/apify";
import { baselineFromItems, createTikTokAdapter, parseTikTokComments, parseTikTokPost } from "@/lib/platforms/tiktok";
import { PlatformError } from "@/lib/platforms/types";

const link = { platform: "tiktok" as const, externalId: "7301", canonicalUrl: "https://www.tiktok.com/@chef/video/7301" };

const POST = {
  id: "7301",
  text: "  30 second pasta  ",
  createTimeISO: "2026-12-08T10:00:00.000Z",
  playCount: 150000,
  diggCount: 9000,
  commentCount: 420,
  shareCount: 800,
  collectCount: 1200,
  videoMeta: { coverUrl: "cover.jpg" },
  authorMeta: { id: "99", name: "chef", nickName: "Chef Bo", fans: 52000 },
};

function fakeApify(byActorAndKey: (actor: string, input: any) => unknown[] | Error) {
  const calls: { actor: string; input: any }[] = [];
  return {
    calls,
    client: {
      isConfigured: () => true,
      async run(actor: string, input: any) {
        calls.push({ actor, input });
        const r = byActorAndKey(actor, input);
        if (r instanceof Error) throw r;
        return r as any[];
      },
    },
  };
}

describe("TikTok parsing", () => {
  it("maps a Clockworks post item", () => {
    const p = parseTikTokPost([POST], link);
    expect(p).toMatchObject({
      views: 150000, likes: 9000, comments: 420, shares: 800, saves: 1200,
      publishedAt: "2026-12-08T10:00:00.000Z", title: "30 second pasta", thumbnailUrl: "cover.jpg",
      author: { id: "99", name: "Chef Bo", handle: "chef", followers: 52000, createdAt: null },
    });
  });

  it("missing numbers are null, not 0", () => {
    const p = parseTikTokPost([{ id: "1", playCount: 10 }], link);
    expect(p.likes).toBeNull();
    expect(p.shares).toBeNull();
    expect(p.author.followers).toBeNull();
  });

  it("error items → private / not_found", () => {
    expect(() => parseTikTokPost([{ error: "This account is private" }], link)).toThrow(expect.objectContaining({ code: "private" }));
    expect(() => parseTikTokPost([], link)).toThrow(expect.objectContaining({ code: "not_found" }));
    expect(() => parseTikTokPost([{ url: "x", error: "Post not found" }], link)).toThrow(expect.objectContaining({ code: "not_found" }));
  });

  it("baseline excludes the post itself and averages like rate", () => {
    const b = baselineFromItems(
      [
        { id: "7301", playCount: 999999, diggCount: 1 },
        { id: "a", playCount: 1000, diggCount: 50 },
        { id: "b", playCount: 3000, diggCount: 90 },
        { id: "c", error: "nope" },
      ],
      "7301",
    );
    expect(b).toEqual({ avgViews: 2000, avgLikeRate: (0.05 + 0.03) / 2, sampleSize: 2 });
  });

  it("comments", () => {
    const c = parseTikTokComments([
      { text: "the garlic part 😭", uniqueId: "amy", avatarThumbnail: "https://p16/a.jpeg", diggCount: 4 },
      { text: "🔥", uniqueId: "user123", avatarThumbnail: "" },
      { cid: "x" },
    ]);
    expect(c).toEqual([
      { text: "the garlic part 😭", author: "amy", authorHasAvatar: true, likes: 4 },
      { text: "🔥", author: "user123", authorHasAvatar: false, likes: null },
    ]);
  });
});

describe("TikTok adapter", () => {
  it("fetches the post, then the creator's recent videos", async () => {
    const f = fakeApify((_a, input) => (input.postURLs ? [POST] : [{ id: "a", playCount: 2000, diggCount: 100 }, { id: "b", playCount: 4000, diggCount: 200 }]));
    const stats = await createTikTokAdapter({ apify: f.client }).fetchPost(link);
    expect(f.calls[0].input).toMatchObject({ postURLs: [link.canonicalUrl], shouldDownloadVideos: false });
    expect(f.calls[1].input).toMatchObject({ profiles: ["chef"] });
    expect(stats.views).toBe(150000);
    expect(stats.baseline).toEqual({ avgViews: 3000, avgLikeRate: 0.05, sampleSize: 2 });
  });

  it("a failed baseline doesn't fail the check, but quota does", async () => {
    const soft = fakeApify((_a, input) => (input.postURLs ? [POST] : new PlatformError("provider", "boom")));
    expect((await createTikTokAdapter({ apify: soft.client }).fetchPost(link)).baseline).toBeNull();
    const quota = fakeApify((_a, input) => (input.postURLs ? [POST] : new PlatformError("quota", "402")));
    await expect(createTikTokAdapter({ apify: quota.client }).fetchPost(link)).rejects.toMatchObject({ code: "quota" });
  });

  it("uses the comments actor", async () => {
    const f = fakeApify(() => [{ text: "hi", uniqueId: "a" }]);
    const c = await createTikTokAdapter({ apify: f.client }).fetchComments!(link, 100);
    expect(f.calls[0].actor).toBe("clockworks~tiktok-comments-scraper");
    expect(f.calls[0].input).toMatchObject({ postURLs: [link.canonicalUrl], commentsPerPost: 100 });
    expect(c).toHaveLength(1);
  });

  it("expands vm.tiktok.com short links from the redirect", async () => {
    const fetchImpl = (async () => new Response(null, { status: 301, headers: { location: "https://www.tiktok.com/@chef/video/7301?_r=1&u_code=x" } })) as unknown as typeof fetch;
    const a = createTikTokAdapter({ apify: fakeApify(() => []).client, fetchImpl });
    expect(await a.resolveLink!({ platform: "tiktok", externalId: "short:ZMabc", canonicalUrl: "https://vm.tiktok.com/ZMabc/" })).toEqual(link);
  });
});

describe("Apify client", () => {
  const respond = (status: number, body: unknown) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

  it("runs the actor with a bearer token", async () => {
    let seen: { url: string; auth: string | null } | null = null;
    const fetchImpl = (async (url: string, init: RequestInit) => {
      seen = { url, auth: new Headers(init.headers).get("authorization") };
      return new Response("[]", { status: 201 });
    }) as unknown as typeof fetch;
    await createApifyClient({ token: "tok", fetchImpl }).run("clockworks/tiktok-scraper", {});
    expect(seen!.url).toContain("/v2/acts/clockworks~tiktok-scraper/run-sync-get-dataset-items");
    expect(seen!.auth).toBe("Bearer tok");
  });

  it("maps HTTP errors", async () => {
    await expect(createApifyClient({ token: "t", fetchImpl: respond(402, {}) }).run("a~b", {})).rejects.toMatchObject({ code: "quota" });
    await expect(createApifyClient({ token: "t", fetchImpl: respond(401, {}) }).run("a~b", {})).rejects.toMatchObject({ code: "not_configured" });
    await expect(createApifyClient({ token: "t", fetchImpl: respond(500, {}) }).run("a~b", {})).rejects.toMatchObject({ code: "provider" });
    await expect(createApifyClient({ token: "", fetchImpl: respond(200, []) }).run("a~b", {})).rejects.toMatchObject({ code: "not_configured" });
  });
});
