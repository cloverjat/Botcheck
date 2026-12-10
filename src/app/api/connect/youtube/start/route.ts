import { NextResponse } from "next/server";
import { getCheck } from "@/lib/checks";
import { createState } from "@/lib/connect/state";
import { authUrl, callbackUrl, isConfigured, NONCE_COOKIE } from "@/lib/connect/youtube";

export const dynamic = "force-dynamic";

/** /api/connect/youtube/start?check=<id> → Google sign-in. */
export async function GET(req: Request) {
  const checkId = new URL(req.url).searchParams.get("check") ?? "";
  const back = (q: string) => NextResponse.redirect(new URL(`/check/${checkId}?${q}`, req.url));
  if (!isConfigured()) return back("connect_error=config");
  const check = await getCheck(checkId).catch(() => null);
  if (!check || check.post.platform !== "youtube") return NextResponse.redirect(new URL("/", req.url));

  const { state, nonce } = createState(checkId);
  const res = NextResponse.redirect(authUrl(callbackUrl(req), state));
  res.cookies.set(NONCE_COOKIE, nonce, { httpOnly: true, secure: true, sameSite: "lax", path: "/api/connect", maxAge: 15 * 60 });
  return res;
}
