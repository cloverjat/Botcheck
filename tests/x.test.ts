import { describe, expect, it } from "vitest";
import { parseLink } from "@/lib/platforms/detect";
import { baselineFromTweets, createXAdapter, parseXPost, parseXReplies } from "@/lib/platforms/x";
import { PlatformError } from "@/lib/platforms/types";

const link = parseLink("https://twitter.com/clipper/status/1866000000000000001?s=20");

const TWEET = {
  type: "tweet",
  id: "1866000000000000001",
  text: "watch till the end 😂\nhttps://t.co/x",
  createdAt: "Mon Dec 08 14:05:00 +0000 2026",
  viewCount: 820000,
  likeCount: 12000,
  replyCount: 640,
  retweetCount: 2100,
  quoteCount: 300,
  bookmarkCount: 4500,
  isReply: false,
  author: { id: "77", userName: "clipper", name: "Clip Guy", followers: 91000, createdAt: "Tue Mar 03 10:00:00 +0000 2015", profilePicture: "https://pbs.twimg.com/profile_images/1/a_normal.jpg" },
};

function fakeApify(fn: (input: any) => unknown[] | Error) {
  const calls: any[] = [];
  return {
    calls,
    client: {
      isConfigured: () => true,
      async run(_actor: string, input: any) {
        calls.push(input);
        const r = fn(input);
        if (r instanceof Error) throw r;
        return r as any[];
      },
    },
  };
}

describe("X parsing", () => {
  it("canonical link", () => {
    expect(link).toEqual({ platform: "x", externalId: "1866000000000000001", canonicalUrl: "https://x.com/i/status/1866000000000000001" });
  });

  it("maps a tweet: retweets + quotes are shares, bookmarks are saves, account age is known", () => {
    expect(parseXPost([TWEET], link)).toMatchObject({
      views: 820000, likes: 12000, comments: 640, shares: 2400, saves: 4500,
      publishedAt: "2026-12-08T14:05:00.000Z", title: "watch till the end 😂",
      author: { id: "77", name: "Clip Guy", handle: "clipper", followers: 91000, createdAt: "2015-03-03T10:00:00.000Z" },
    });
  });

  it("old tweets without views → no_views; nothing → not_found; protected → private", () => {
    expect(() => parseXPost([{ ...TWEET, viewCount: undefined }], link)).toThrow(expect.objectContaining({ code: "no_views" }));
    expect(() => parseXPost([{ noResults: true }], link)).toThrow(expect.objectContaining({ code: "not_found" }));
    expect(() => parseXPost([{ error: "This account is protected" }], link)).toThrow(expect.objectContaining({ code: "private" }));
  });

  it("baseline skips the post itself, replies and retweets", () => {
    const b = baselineFromTweets(
      [
        TWEET,
        { type: "tweet", id: "1", viewCount: 10000, likeCount: 200 },
        { type: "tweet", id: "2", viewCount: 30000, likeCount: 300 },
        { type: "tweet", id: "3", viewCount: 99999, likeCount: 1, isReply: true },
        { type: "tweet", id: "4", viewCount: 99999, likeCount: 1, isRetweet: true },
      ],
      TWEET.id,
    );
    expect(b).toEqual({ avgViews: 20000, avgLikeRate: (0.02 + 0.01) / 2, sampleSize: 2 });
  });

  it("replies: strips leading @mentions, flags default avatars, drops the root post", () => {
    const r = parseXReplies(
      [
        TWEET,
        { type: "tweet", id: "9", text: "@clipper @friend the dog at 0:12 😭", likeCount: 5, author: { userName: "amy", profilePicture: "https://pbs.twimg.com/profile_images/9/x.jpg" } },
        { type: "tweet", id: "10", text: "@clipper 🔥", author: { userName: "bot123", profilePicture: "https://abs.twimg.com/sticky/default_profile_images/default_profile_normal.png" } },
        { type: "tweet", id: "11", text: "@clipper", author: { userName: "empty" } },
      ],
      TWEET.id,
    );
    expect(r).toEqual([
      { text: "the dog at 0:12 😭", author: "amy", authorHasAvatar: true, likes: 5 },
      { text: "🔥", author: "bot123", authorHasAvatar: false, likes: null },
    ]);
  });
});

describe("X adapter", () => {
  it("fetches the post by URL, the creator's recent posts, and replies by conversation", async () => {
    const f = fakeApify((input) => (input.startUrls ? [TWEET] : [{ type: "tweet", id: "1", viewCount: 5000, likeCount: 100 }]));
    const a = createXAdapter({ apify: f.client });
    const stats = await a.fetchPost(link);
    expect(f.calls[0]).toMatchObject({ startUrls: [link.canonicalUrl], maxItems: 1 });
    expect(f.calls[1].searchTerms[0]).toBe("from:clipper -filter:replies");
    expect(stats.baseline?.avgViews).toBe(5000);
    await a.fetchComments!(link, 100);
    expect(f.calls[2]).toMatchObject({ searchTerms: [`conversation_id:${TWEET.id}`], maxItems: 101 });
  });

  it("quota on the baseline still fails the check", async () => {
    const f = fakeApify((input) => (input.startUrls ? [TWEET] : new PlatformError("quota", "402")));
    await expect(createXAdapter({ apify: f.client }).fetchPost(link)).rejects.toMatchObject({ code: "quota" });
  });
});
