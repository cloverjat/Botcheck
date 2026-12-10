import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * Signed OAuth `state`: carries which check the creator is verifying, plus a nonce that
 * must match an httpOnly cookie set on the same browser (stops login CSRF / link swapping).
 */

const TTL_MS = 15 * 60_000;

function secret(): string {
  const s = process.env.OAUTH_STATE_SECRET;
  if (!s || s.length < 16) throw new Error("OAUTH_STATE_SECRET must be set (16+ characters)");
  return s;
}

function sign(body: string, key = secret()): string {
  return createHmac("sha256", key).update(body).digest("base64url");
}

export function createState(checkId: string, now = Date.now(), key?: string): { state: string; nonce: string } {
  const nonce = randomBytes(16).toString("base64url");
  const body = Buffer.from(JSON.stringify({ c: checkId, n: nonce, e: now + TTL_MS })).toString("base64url");
  return { state: `${body}.${sign(body, key)}`, nonce };
}

export function verifyState(state: string, cookieNonce: string | undefined, now = Date.now(), key?: string): { checkId: string } | null {
  const [body, mac] = state.split(".");
  if (!body || !mac || !cookieNonce) return null;
  const expected = Buffer.from(sign(body, key));
  const got = Buffer.from(mac);
  if (expected.length !== got.length || !timingSafeEqual(expected, got)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, "base64url").toString()) as { c: string; n: string; e: number };
    if (p.e < now || p.n !== cookieNonce) return null;
    return { checkId: p.c };
  } catch {
    return null;
  }
}
