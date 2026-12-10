import { describe, expect, it } from "vitest";
import { createState, verifyState } from "@/lib/connect/state";
import { analyticsFromReports, authUrl, ConnectError, ownedChannelIds, videoAnalytics } from "@/lib/connect/youtube";

const KEY = "test-secret-0123456789";

describe("OAuth state", () => {
  it("round-trips with the matching cookie nonce", () => {
    const { state, nonce } = createState("abc", 1000, KEY);
    expect(verifyState(state, nonce, 2000, KEY)).toEqual({ checkId: "abc" });
  });
  it("rejects a wrong nonce, a tampered body, a bad key or an expired state", () => {
    const { state, nonce } = createState("abc", 1000, KEY);
    expect(verifyState(state, "other", 2000, KEY)).toBeNull();
    expect(verifyState(state, undefined, 2000, KEY)).toBeNull();
    const [body, mac] = state.split(".");
    const forged = Buffer.from(JSON.stringify({ c: "victim", n: nonce, e: 9e15 })).toString("base64url");
    expect(verifyState(`${forged}.${mac}`, nonce, 2000, KEY)).toBeNull();
    expect(verifyState(`${body}.${mac}`, nonce, 2000, "another-secret-xxxxxxxx")).toBeNull();
    expect(verifyState(state, nonce, 1000 + 16 * 60_000, KEY)).toBeNull();
  });
});

const report = (cols: string[], rows: (string | number)[][]) => ({ columnHeaders: cols.map((name) => ({ name })), rows });

describe("YouTube Analytics", () => {
  it("auth URL asks for read-only analytics, no offline access", () => {
    process.env.GOOGLE_CLIENT_ID = "cid";
    const u = new URL(authUrl("https://app.test/api/connect/youtube/callback", "st"));
    expect(u.searchParams.get("scope")).toContain("yt-analytics.readonly");
    expect(u.searchParams.get("access_type")).toBe("online");
    expect(u.searchParams.get("state")).toBe("st");
  });

  it("turns reports into the three signal inputs", () => {
    const out = analyticsFromReports(
      report(["averageViewPercentage", "views"], [[63.47, 10000]]),
      report(["country", "views"], [["US", 5000], ["IN", 3000], ["GB", 1000], ["BR", 1000]]),
      report(["insightTrafficSourceType", "views"], [["SHORTS", 7000], ["EXT_URL", 2500], ["YT_SEARCH", 500]]),
    );
    expect(out.analytics).toEqual({ avgPctViewed: 63.5, targetCountryPct: 60, feedTrafficPct: 70 });
    expect(out.detail.countries[0]).toEqual({ code: "US", views: 5000 });
    expect(out.empty).toBe(false);
  });

  it("empty reports → no_data", async () => {
    const f = (async () => Response.json({ columnHeaders: [], rows: [] })) as unknown as typeof fetch;
    await expect(videoAnalytics("tok", "vid", "2026-12-01T00:00:00Z", f)).rejects.toBeInstanceOf(ConnectError);
  });

  it("queries the video with the bearer token", async () => {
    const urls: string[] = [];
    const f = (async (url: string, init: RequestInit) => {
      urls.push(url);
      expect(new Headers(init.headers).get("authorization")).toBe("Bearer tok");
      if (url.includes("channels")) return Response.json({ items: [{ id: "UC1" }, { id: "UC2" }] });
      return Response.json(report(["averageViewPercentage", "views"], [[40, 10]]));
    }) as unknown as typeof fetch;
    expect(await ownedChannelIds("tok", f)).toEqual(["UC1", "UC2"]);
    await videoAnalytics("tok", "vid123", "2026-12-01T00:00:00Z", f);
    const q = new URL(urls[1]).searchParams;
    expect(q.get("ids")).toBe("channel==MINE");
    expect(q.get("filters")).toBe("video==vid123");
    expect(q.get("startDate")).toBe("2026-12-01");
  });
});
