import { PlatformError } from "./types";

type Fetch = typeof fetch;

/**
 * Apify run timeouts. A check runs inside one serverless request (Netlify: 60s max), so the
 * post lookup plus the optional creator-baseline lookup must finish well inside that.
 */
export const APIFY_TIMEOUT_SECS = 25;
export const APIFY_BASELINE_TIMEOUT_SECS = 12;

/**
 * Minimal Apify client: run an actor synchronously and return its dataset items.
 * Shared by the TikTok adapter (phase 2) and the Instagram adapter (phase 3).
 */
export function createApifyClient(opts: { token?: string; fetchImpl?: Fetch } = {}) {
  const token = () => opts.token ?? process.env.APIFY_TOKEN;
  const doFetch: Fetch = opts.fetchImpl ?? fetch;

  return {
    isConfigured: () => !!token(),
    async run<T = Record<string, unknown>>(actorId: string, input: unknown, timeoutSecs = APIFY_TIMEOUT_SECS): Promise<T[]> {
      const t = token();
      if (!t) throw new PlatformError("not_configured", "APIFY_TOKEN is not set");
      const url = `https://api.apify.com/v2/acts/${actorId.replace("/", "~")}/run-sync-get-dataset-items?timeout=${timeoutSecs}&clean=true`;
      let res: Response;
      try {
        res = await doFetch(url, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${t}` },
          body: JSON.stringify(input),
          cache: "no-store",
          signal: AbortSignal.timeout((timeoutSecs + 5) * 1000),
        });
      } catch (e) {
        throw new PlatformError("provider", `Apify request failed: ${(e as Error).message}`);
      }
      if (res.status === 402 || res.status === 429) throw new PlatformError("quota", `Apify ${res.status}`);
      if (res.status === 401 || res.status === 403) throw new PlatformError("not_configured", `Apify rejected the token (${res.status})`);
      if (!res.ok) throw new PlatformError("provider", `Apify ${res.status} running ${actorId}`);
      const data = await res.json().catch(() => null);
      if (!Array.isArray(data)) throw new PlatformError("provider", `Apify returned an unexpected body for ${actorId}`);
      return data as T[];
    },
  };
}

export type ApifyClient = ReturnType<typeof createApifyClient>;
