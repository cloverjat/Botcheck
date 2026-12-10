import { NextResponse } from "next/server";
import { saveAnalytics } from "@/lib/checks";
import { allow, clientIp } from "@/lib/ratelimit";

export const dynamic = "force-dynamic";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!(await allow("analytics", clientIp(req.headers), 30, 3600))) {
    return NextResponse.json({ error: "Too many updates. Try again later." }, { status: 429 });
  }
  const body = await req.json().catch(() => ({}));
  try {
    const result = await saveAnalytics(id, body ?? {});
    return NextResponse.json({ score: result.score, band: result.band });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }
}
