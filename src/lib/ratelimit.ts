import "server-only";
import { createHash } from "node:crypto";
import { db } from "@/lib/db";

export function clientIp(headers: Headers): string {
  // Netlify sets this to the real client address; it can't be spoofed by the caller.
  const nf = headers.get("x-nf-client-connection-ip");
  if (nf) return nf.trim();
  const fwd = headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0].trim();
  return headers.get("x-real-ip") ?? "unknown";
}

/** IPs are hashed before they are stored. */
function keyFor(scope: string, ip: string): string {
  const salt = process.env.RATE_LIMIT_SALT ?? "";
  return `${scope}:${createHash("sha256").update(salt + ip).digest("hex").slice(0, 32)}`;
}

/** Returns true when the request is allowed. Fails open (logs) if the database call errors. */
export async function allow(scope: string, ip: string, limit: number, windowSeconds: number): Promise<boolean> {
  const { data, error } = await db().rpc("hit_rate_limit", { p_key: keyFor(scope, ip), p_limit: limit, p_window_seconds: windowSeconds });
  if (error) {
    console.error("rate limit check failed", error.message);
    return true;
  }
  return data === true;
}
