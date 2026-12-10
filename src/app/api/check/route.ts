import { after, NextResponse } from "next/server";
import { RateLimitedError, runCheck, updateCommentQuality } from "@/lib/checks";
import { FRIENDLY_ERRORS, LinkError, PlatformError } from "@/lib/platforms";
import { clientIp } from "@/lib/ratelimit";

export const dynamic = "force-dynamic";
// Netlify caps synchronous functions at 60 seconds; Apify timeouts are sized to fit.
export const maxDuration = 60;

/**
 * Read and label comments after responding, so the first score shows quickly.
 * On Netlify this goes to the background function (15-minute limit), because work left
 * running after the response would share the check's 60 seconds. Elsewhere, after() does it.
 */
async function readCommentsLater(req: Request, id: string) {
  const secret = process.env.CRON_SECRET;
  if (process.env.NETLIFY && secret) {
    const base = process.env.URL ?? new URL(req.url).origin;
    try {
      await fetch(`${base}/.netlify/functions/refresh-background`, {
        method: "POST",
        headers: { authorization: `Bearer ${secret}`, "content-type": "application/json" },
        body: JSON.stringify({ commentsFor: id }),
        signal: AbortSignal.timeout(5000),
      });
      return;
    } catch (e) {
      console.error("could not start comment reading", (e as Error).message);
    }
  }
  after(() => updateCommentQuality(id));
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const url = typeof body?.url === "string" ? body.url.slice(0, 2000) : "";
  try {
    const { id, cached } = await runCheck(url, clientIp(req.headers));
    if (!cached) await readCommentsLater(req, id);
    return NextResponse.json({ id, cached });
  } catch (e) {
    if (e instanceof LinkError) return NextResponse.json({ error: e.message }, { status: 400 });
    if (e instanceof RateLimitedError) return NextResponse.json({ error: e.message }, { status: 429 });
    if (e instanceof PlatformError) {
      const status = e.code === "not_found" ? 404 : e.code === "private" ? 403 : e.code === "unsupported" ? 400 : e.code === "no_views" ? 422 : 502;
      if (status === 502) console.error("platform error", e.code, e.message);
      return NextResponse.json({ error: FRIENDLY_ERRORS[e.code] }, { status });
    }
    console.error("check failed", e);
    return NextResponse.json({ error: "Something went wrong on our side. Please try again." }, { status: 500 });
  }
}
