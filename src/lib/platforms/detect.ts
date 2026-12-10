import type { ParsedLink } from "./types";

export class LinkError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LinkError";
  }
}

const YT_ID = /^[A-Za-z0-9_-]{11}$/;

function toUrl(raw: string): URL {
  let s = raw.trim();
  if (!s) throw new LinkError("Paste a link to a video.");
  if (!/^https?:\/\//i.test(s)) s = `https://${s}`;
  try {
    return new URL(s);
  } catch {
    throw new LinkError("That doesn't look like a link.");
  }
}

function hostOf(u: URL): string {
  return u.hostname.toLowerCase().replace(/^(www\.|m\.|mobile\.|vm\.|vt\.)/, "");
}

function parseYouTube(u: URL, host: string): ParsedLink | null {
  let id: string | null = null;
  const parts = u.pathname.split("/").filter(Boolean);
  if (host === "youtu.be") id = parts[0] ?? null;
  else if (host === "youtube.com" || host === "music.youtube.com" || host === "youtube-nocookie.com") {
    if (["shorts", "embed", "live", "v"].includes(parts[0])) id = parts[1] ?? null;
    else if (parts[0] === "watch") id = u.searchParams.get("v");
  } else return null;
  if (!id || !YT_ID.test(id)) throw new LinkError("That YouTube link doesn't point to a video.");
  return { platform: "youtube", externalId: id, canonicalUrl: `https://www.youtube.com/shorts/${id}` };
}

function parseTikTok(u: URL): ParsedLink {
  // https://www.tiktok.com/@user/video/1234567890123456789
  const m = u.pathname.match(/^\/@([^/]+)\/(?:video|photo)\/(\d+)/);
  if (m) return { platform: "tiktok", externalId: m[2], canonicalUrl: `https://www.tiktok.com/@${m[1]}/video/${m[2]}` };
  // Short links (vm.tiktok.com/XXXX) must be expanded by the adapter.
  const short = u.pathname.split("/").filter(Boolean)[0];
  if (short && /^[A-Za-z0-9]+$/.test(short)) return { platform: "tiktok", externalId: `short:${short}`, canonicalUrl: `https://vm.tiktok.com/${short}/` };
  throw new LinkError("That TikTok link doesn't point to a video.");
}

function parseInstagram(u: URL): ParsedLink {
  // instagram.com/share/reel/<token>/ and /share/p/<token>/ are opaque share tokens, not post codes.
  const share = u.pathname.match(/^\/share\/(?:reel\/|p\/)?([A-Za-z0-9_-]+)/);
  if (share) {
    return { platform: "instagram", externalId: `share:${share[1]}`, canonicalUrl: `https://www.instagram.com${u.pathname.replace(/\/?$/, "/")}` };
  }
  // /p/CODE, /reel/CODE, /reels/CODE, /tv/CODE, optionally under /username/
  const m = u.pathname.match(/\/(?:p|reel|reels|tv)\/([A-Za-z0-9_-]+)/);
  if (!m) throw new LinkError("That Instagram link doesn't point to a post or reel.");
  return { platform: "instagram", externalId: m[1], canonicalUrl: `https://www.instagram.com/reel/${m[1]}/` };
}

function parseX(u: URL): ParsedLink {
  const m = u.pathname.match(/^\/([^/]+)\/status(?:es)?\/(\d+)/);
  if (!m) throw new LinkError("That X link doesn't point to a post.");
  return { platform: "x", externalId: m[2], canonicalUrl: `https://x.com/i/status/${m[2]}` };
}

/** Detect the platform and normalise the URL. Throws LinkError with a friendly message. */
export function parseLink(raw: string): ParsedLink {
  const u = toUrl(raw);
  const host = hostOf(u);
  const yt = parseYouTube(u, host);
  if (yt) return yt;
  if (host === "tiktok.com") return parseTikTok(u);
  if (host === "instagram.com" || host === "instagr.am") return parseInstagram(u);
  if (host === "x.com" || host === "twitter.com") return parseX(u);
  throw new LinkError("We support YouTube Shorts, TikTok, Instagram Reels and X links.");
}
