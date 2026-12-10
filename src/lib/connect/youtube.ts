import { CONNECTED_ANALYTICS } from "@/lib/config";
import type { ManualAnalytics } from "@/lib/scoring/types";

/**
 * "Connect YouTube": the creator signs in with Google, we confirm they own the channel,
 * read this video's analytics once, then revoke the token. Nothing is stored but the numbers.
 */

type Fetch = typeof fetch;

export const NONCE_COOKIE = "bc_oauth_nonce";

/** Where Google sends the creator back. Set PUBLIC_SITE_URL if the app sits behind a proxy that rewrites hosts. */
export function callbackUrl(req: Request) {
  const base = process.env.PUBLIC_SITE_URL || new URL(req.url).origin;
  return `${base.replace(/\/$/, "")}/api/connect/youtube/callback`;
}

export const YT_SCOPES = ["https://www.googleapis.com/auth/yt-analytics.readonly", "https://www.googleapis.com/auth/youtube.readonly"];

export class ConnectError extends Error {
  constructor(public code: "denied" | "not_owner" | "no_data" | "google" | "config", message: string) {
    super(message);
    this.name = "ConnectError";
  }
}

export const CONNECT_ERROR_MESSAGES: Record<ConnectError["code"], string> = {
  denied: "YouTube access wasn't granted, so nothing was imported.",
  not_owner: "That Google account doesn't own the channel that posted this video. Sign in with the channel's account.",
  no_data: "YouTube Analytics has no data for this video yet. New videos can take 2–3 days to appear.",
  google: "Google returned an error. Please try again.",
  config: "Connecting YouTube isn't set up on this server.",
};

export function isConfigured() {
  return !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET && process.env.OAUTH_STATE_SECRET);
}

export function authUrl(redirectUri: string, state: string): string {
  const q = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID ?? "",
    redirect_uri: redirectUri,
    response_type: "code",
    scope: YT_SCOPES.join(" "),
    access_type: "online",
    include_granted_scopes: "false",
    prompt: "select_account",
    state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${q}`;
}

export async function exchangeCode(code: string, redirectUri: string, f: Fetch = fetch): Promise<string> {
  const res = await f("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: process.env.GOOGLE_CLIENT_ID ?? "",
      client_secret: process.env.GOOGLE_CLIENT_SECRET ?? "",
      redirect_uri: redirectUri,
      grant_type: "authorization_code",
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || typeof data.access_token !== "string") throw new ConnectError("google", `token exchange failed (${res.status})`);
  return data.access_token;
}

export async function revoke(token: string, f: Fetch = fetch): Promise<void> {
  await f(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(token)}`, { method: "POST" }).catch(() => undefined);
}

async function getJson(url: string, token: string, f: Fetch) {
  const res = await f(url, { headers: { authorization: `Bearer ${token}` }, cache: "no-store" });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ConnectError("google", `${new URL(url).pathname} ${res.status} ${data?.error?.message ?? ""}`.trim());
  return data;
}

/** Channel ids the signed-in Google account owns (brand accounts included). */
export async function ownedChannelIds(token: string, f: Fetch = fetch): Promise<string[]> {
  const data = await getJson("https://www.googleapis.com/youtube/v3/channels?part=id&mine=true", token, f);
  return (data.items ?? []).map((c: { id: string }) => c.id);
}

interface Report {
  columnHeaders?: { name: string }[];
  rows?: (string | number)[][];
}

function rowsAsObjects(r: Report): Record<string, string | number>[] {
  const cols = (r.columnHeaders ?? []).map((c) => c.name);
  return (r.rows ?? []).map((row) => Object.fromEntries(row.map((v, i) => [cols[i], v])));
}

/** Pure: turn the three Analytics reports into the three signal inputs + the breakdowns we keep. */
export function analyticsFromReports(watch: Report, countries: Report, traffic: Report) {
  const w = rowsAsObjects(watch)[0];
  const c = rowsAsObjects(countries).map((r) => ({ code: String(r.country), views: Number(r.views) || 0 }));
  const t = rowsAsObjects(traffic).map((r) => ({ type: String(r.insightTrafficSourceType), views: Number(r.views) || 0 }));
  const total = (xs: { views: number }[]) => xs.reduce((s, x) => s + x.views, 0);
  const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : null);

  const target = new Set<string>(CONNECTED_ANALYTICS.targetCountries);
  const feed = new Set<string>(CONNECTED_ANALYTICS.youtubeFeedTrafficTypes);
  const analytics: ManualAnalytics = {
    avgPctViewed: w && w.averageViewPercentage != null ? Math.round(Number(w.averageViewPercentage) * 10) / 10 : null,
    targetCountryPct: pct(total(c.filter((x) => target.has(x.code))), total(c)),
    feedTrafficPct: pct(total(t.filter((x) => feed.has(x.type))), total(t)),
  };
  const empty = analytics.avgPctViewed == null && analytics.targetCountryPct == null && analytics.feedTrafficPct == null;
  return {
    analytics,
    detail: { countries: c.sort((a, b) => b.views - a.views).slice(0, 20), traffic: t.sort((a, b) => b.views - a.views) },
    empty,
  };
}

export async function videoAnalytics(token: string, videoId: string, publishedAt: string | null, f: Fetch = fetch) {
  const start = (publishedAt ? new Date(publishedAt) : new Date(Date.now() - 90 * 86400_000)).toISOString().slice(0, 10);
  const end = new Date().toISOString().slice(0, 10);
  const report = (extra: Record<string, string>) =>
    getJson(
      `https://youtubeanalytics.googleapis.com/v2/reports?${new URLSearchParams({ ids: "channel==MINE", startDate: start, endDate: end, filters: `video==${videoId}`, ...extra })}`,
      token,
      f,
    );
  const [watch, countries, traffic] = await Promise.all([
    report({ metrics: "averageViewPercentage,views" }),
    report({ metrics: "views", dimensions: "country", sort: "-views", maxResults: "50" }),
    report({ metrics: "views", dimensions: "insightTrafficSourceType" }),
  ]);
  const out = analyticsFromReports(watch, countries, traffic);
  if (out.empty) throw new ConnectError("no_data", `no analytics rows for ${videoId}`);
  return out;
}
