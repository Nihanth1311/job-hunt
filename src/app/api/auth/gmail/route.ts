import { NextResponse, type NextRequest } from "next/server";
import { getSessionUser, googleConfigured, secureCookies } from "@/server/auth";
import { seal } from "@/server/auth/crypto";
import { GMAIL_COOKIE, gmailAuthorizeUrl, gmailCallbackUrl, newFlow, siteUrl } from "@/server/auth/google";

export const dynamic = "force-dynamic";

/**
 * "Connect Gmail" in Settings: off to Google's consent screen for read-only mail access.
 * Lives under /api/auth so the flow cookie can share that path, but needs you signed in.
 */
export async function GET(req: NextRequest) {
  const user = await getSessionUser();
  if (!user) return NextResponse.redirect(siteUrl(req, "/login?next=/settings"));
  if (!googleConfigured()) return NextResponse.redirect(siteUrl(req, "/settings?gmail=setup#gmail"));
  const flow = newFlow("/settings#gmail");
  const res = NextResponse.redirect(gmailAuthorizeUrl(flow, gmailCallbackUrl(req), user.email));
  res.cookies.set(GMAIL_COOKIE, seal({ ...flow, userId: user.id }), { httpOnly: true, sameSite: "lax", secure: secureCookies(), path: "/api/auth", maxAge: 600 });
  return res;
}
