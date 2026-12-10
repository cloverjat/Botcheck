import { NextResponse } from "next/server";
import { refreshDue } from "@/lib/checks";
import { TRACKING } from "@/lib/config";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** Vercel Cron calls this with `Authorization: Bearer $CRON_SECRET`. */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const result = await refreshDue(TRACKING.cronBatchSize);
  return NextResponse.json(result);
}
