import { NextResponse } from "next/server";
import { getCheck, saveVerifiedAnalytics } from "@/lib/checks";
import { verifyState } from "@/lib/connect/state";
import { callbackUrl, ConnectError, exchangeCode, NONCE_COOKIE, ownedChannelIds, revoke, videoAnalytics } from "@/lib/connect/youtube";

export const dynamic = "force-dynamic";

/** Google redirects here. Verify ownership, pull the numbers once, revoke, go back to the check. */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const cookieNonce = req.headers.get("cookie")?.match(new RegExp(`${NONCE_COOKIE}=([^;]+)`))?.[1];
  const verified = verifyState(url.searchParams.get("state") ?? "", cookieNonce);
  if (!verified) return NextResponse.redirect(new URL("/", req.url));

  const back = (q: string) => {
    const res = NextResponse.redirect(new URL(`/check/${verified.checkId}?${q}`, req.url));
    res.cookies.delete({ name: NONCE_COOKIE, path: "/api/connect" });
    return res;
  };

  if (url.searchParams.get("error") || !url.searchParams.get("code")) return back("connect_error=denied");

  let token: string | null = null;
  try {
    const check = await getCheck(verified.checkId);
    if (!check || check.post.platform !== "youtube") return back("connect_error=google");
    token = await exchangeCode(url.searchParams.get("code")!, callbackUrl(req));
    const owned = await ownedChannelIds(token);
    if (!check.post.author_id || !owned.includes(check.post.author_id)) throw new ConnectError("not_owner", "channel mismatch");
    const { analytics, detail } = await videoAnalytics(token, check.post.external_id, check.post.published_at);
    await saveVerifiedAnalytics(verified.checkId, "youtube", analytics, detail);
    return back("connected=youtube");
  } catch (e) {
    const code = e instanceof ConnectError ? e.code : "google";
    if (code === "google") console.error("youtube connect failed", (e as Error).message);
    return back(`connect_error=${code}`);
  } finally {
    if (token) await revoke(token);
  }
}
