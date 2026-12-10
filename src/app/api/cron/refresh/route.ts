import { NextResponse } from "next/server";
import { dueIds, refreshOne } from "@/lib/checks";
import { TRACKING } from "@/lib/config";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Driven by the Netlify background function `refresh-background` (see netlify/functions).
 * GET lists due posts; POST runs one step for one post, so every request stays short.
 * Both need `Authorization: Bearer $CRON_SECRET`.
 */
function authorized(req: Request): boolean {
  const secret = process.env.CRON_SECRET;
  return !!secret && req.headers.get("authorization") === `Bearer ${secret}`;
}

export async function GET(req: Request) {
  if (!authorized(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  return NextResponse.json({ ids: await dueIds(TRACKING.cronBatchSize) });
}

export async function POST(req: Request) {
  if (!authorized(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const body = await req.json().catch(() => null);
  const id = typeof body?.id === "string" ? body.id : "";
  const task = body?.task === "comments" ? "comments" : body?.task === "stats" ? "stats" : null;
  if (!/^[0-9a-f-]{36}$/i.test(id) || !task) return NextResponse.json({ error: "bad request" }, { status: 400 });
  try {
    return NextResponse.json({ result: await refreshOne(id, task) });
  } catch (e) {
    console.error(`refresh ${id} ${task} failed`, (e as Error).message);
    return NextResponse.json({ error: "failed" }, { status: 500 });
  }
}
