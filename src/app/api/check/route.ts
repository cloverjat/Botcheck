import { NextResponse } from "next/server";
import { RateLimitedError, runCheck } from "@/lib/checks";
import { FRIENDLY_ERRORS, LinkError, PlatformError } from "@/lib/platforms";
import { clientIp } from "@/lib/ratelimit";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const url = typeof body?.url === "string" ? body.url.slice(0, 2000) : "";
  try {
    const { id, cached } = await runCheck(url, clientIp(req.headers));
    return NextResponse.json({ id, cached });
  } catch (e) {
    if (e instanceof LinkError) return NextResponse.json({ error: e.message }, { status: 400 });
    if (e instanceof RateLimitedError) return NextResponse.json({ error: e.message }, { status: 429 });
    if (e instanceof PlatformError) {
      const status = e.code === "not_found" ? 404 : e.code === "private" ? 403 : e.code === "unsupported" ? 400 : 502;
      if (status === 502) console.error("platform error", e.code, e.message);
      return NextResponse.json({ error: FRIENDLY_ERRORS[e.code] }, { status });
    }
    console.error("check failed", e);
    return NextResponse.json({ error: "Something went wrong on our side. Please try again." }, { status: 500 });
  }
}
