import type { Config, Context } from "@netlify/functions";

/**
 * Every 3 hours (UTC): hand the re-check run to the background function, which may run for
 * up to 15 minutes. Scheduled functions themselves are capped at 30 seconds.
 */
export default async (_req: Request, context: Context) => {
  const secret = Netlify.env.get("CRON_SECRET");
  if (!secret) {
    console.error("CRON_SECRET is not set; skipping scheduled refresh");
    return;
  }
  const base = Netlify.env.get("URL") ?? context.site.url;
  const res = await fetch(`${base}/.netlify/functions/refresh-background`, {
    method: "POST",
    headers: { authorization: `Bearer ${secret}`, "content-type": "application/json" },
    body: "{}",
  });
  console.log("refresh-background", res.status);
};

export const config: Config = {
  schedule: "0 */3 * * *",
};
