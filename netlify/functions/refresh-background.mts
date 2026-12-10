import type { Config } from "@netlify/functions";

/**
 * Background function (runs up to 15 minutes; the caller gets 202 at once).
 *
 *   POST {}                 refresh every due post: stats, then comments
 *   POST { commentsFor: id } read and label comments for one post (sent after a new check)
 *
 * The work itself lives in the Next.js app at /api/cron/refresh. Each call there handles one
 * step for one post, so it stays inside Netlify's 60-second limit for synchronous functions.
 */
const CONCURRENCY = 4;
const BUDGET_MS = 12 * 60 * 1000;

export default async (req: Request) => {
  const secret = Netlify.env.get("CRON_SECRET");
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    console.warn("refresh-background: unauthorized call ignored");
    return;
  }
  const base = Netlify.env.get("URL") ?? new URL(req.url).origin;
  const headers = { authorization: `Bearer ${secret}`, "content-type": "application/json" };
  const step = async (id: string, task: "stats" | "comments") => {
    const res = await fetch(`${base}/api/cron/refresh`, { method: "POST", headers, body: JSON.stringify({ id, task }) });
    if (!res.ok) throw new Error(`${task} ${id}: HTTP ${res.status}`);
    return ((await res.json()) as { result?: string }).result;
  };

  const body = (await req.json().catch(() => ({}))) as { commentsFor?: unknown };
  if (typeof body.commentsFor === "string") {
    await step(body.commentsFor, "comments").catch((e) => console.error((e as Error).message));
    return;
  }

  const started = Date.now();
  const listRes = await fetch(`${base}/api/cron/refresh`, { headers });
  if (!listRes.ok) {
    console.error("refresh-background: could not list due posts", listRes.status);
    return;
  }
  const { ids } = (await listRes.json()) as { ids: string[] };
  const totals = { due: ids.length, refreshed: 0, skipped: 0, failed: 0, deferred: 0 };
  let next = 0;
  const worker = async () => {
    while (next < ids.length) {
      if (Date.now() - started > BUDGET_MS) {
        totals.deferred = ids.length - next;
        next = ids.length;
        return;
      }
      const id = ids[next++];
      try {
        if ((await step(id, "stats")) === "skipped") {
          totals.skipped++;
          continue;
        }
        await step(id, "comments").catch((e) => console.error((e as Error).message));
        totals.refreshed++;
      } catch (e) {
        totals.failed++;
        console.error((e as Error).message);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, ids.length) }, worker));
  console.log("refresh-background", JSON.stringify(totals));
};

export const config: Config = {
  background: true,
};
