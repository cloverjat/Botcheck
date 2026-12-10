import { describe, expect, it } from "vitest";
import { LinkError, parseLink } from "@/lib/platforms/detect";

const ID = "dQw4w9WgXcQ";

describe("parseLink", () => {
  it.each([
    `https://www.youtube.com/shorts/${ID}`,
    `https://youtube.com/shorts/${ID}?si=abc123&feature=share`,
    `https://m.youtube.com/shorts/${ID}`,
    `https://youtu.be/${ID}?si=tracking`,
    `https://www.youtube.com/watch?v=${ID}&t=10s`,
    `youtube.com/shorts/${ID}`,
    `  https://www.youtube.com/embed/${ID}  `,
  ])("normalises YouTube link %s", (url) => {
    expect(parseLink(url)).toEqual({ platform: "youtube", externalId: ID, canonicalUrl: `https://www.youtube.com/shorts/${ID}` });
  });

  it("normalises TikTok links", () => {
    expect(parseLink("https://www.tiktok.com/@some.user/video/7301234567890123456?is_from_webapp=1&sender_device=pc")).toEqual({
      platform: "tiktok", externalId: "7301234567890123456", canonicalUrl: "https://www.tiktok.com/@some.user/video/7301234567890123456",
    });
    expect(parseLink("https://vm.tiktok.com/ZMabc123/").externalId).toBe("short:ZMabc123");
  });

  it("treats Instagram /p/ and /reel/ the same", () => {
    const a = parseLink("https://www.instagram.com/p/C1a2B3c4D5e/?igsh=xyz");
    const b = parseLink("https://instagram.com/reel/C1a2B3c4D5e/");
    const c = parseLink("https://www.instagram.com/someone/reel/C1a2B3c4D5e/?utm_source=ig_web_copy_link");
    expect(a).toEqual(b);
    expect(b).toEqual(c);
    expect(a.canonicalUrl).toBe("https://www.instagram.com/reel/C1a2B3c4D5e/");
  });

  it("normalises X and Twitter links", () => {
    expect(parseLink("https://twitter.com/user/status/1234567890?s=20").canonicalUrl).toBe("https://x.com/i/status/1234567890");
    expect(parseLink("https://x.com/user/status/1234567890/photo/1").externalId).toBe("1234567890");
  });

  it.each(["", "not a url at all", "https://example.com/video/1", "https://www.youtube.com/@channel", "https://youtu.be/short"])(
    "rejects %s",
    (url) => {
      expect(() => parseLink(url)).toThrow(LinkError);
    },
  );
});
