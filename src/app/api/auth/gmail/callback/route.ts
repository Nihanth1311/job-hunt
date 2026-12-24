import { NextResponse, type NextRequest } from "next/server";
import { getSessionUser } from "@/server/auth";
import { unseal } from "@/server/auth/crypto";
import { GMAIL_COOKIE, gmailCallbackUrl, gmailTokens, siteUrl, type Flow } from "@/server/auth/google";
import { checkGmail, saveGmailConnection } from "@/server/services/gmail";

export const dynamic = "force-dynamic";

const back = (req: NextRequest, result: string) => {
  const res = NextResponse.redirect(siteUrl(req, `/settings?gmail=${result}#gmail`));
  res.cookies.delete(GMAIL_COOKIE);
  return res;
};

/** Google sends you back here after "Connect Gmail". Check it's the flow this person started, then keep the token. */
export async function GET(req: NextRequest) {
  const params = req.nextUrl.searchParams;
  if (params.get("error")) return back(req, "cancelled");

  const user = await getSessionUser();
  const flow = unseal<Flow & { userId: string }>(req.cookies.get(GMAIL_COOKIE)?.value);
  const code = params.get("code");
  if (!user || !flow || !code || flow.userId !== user.id || params.get("state") !== flow.state || flow.exp < Date.now()) {
    return back(req, "expired");
  }

  try {
    const { email, refreshToken } = await gmailTokens(code, flow.verifier, gmailCallbackUrl(req));
    await saveGmailConnection(user.id, email, refreshToken);
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    console.warn("[gmail]", why);
    return back(req, why === "no-scope" ? "no-scope" : "failed");
  }
  // First look through the last month's mail now, so you see it working. Not awaited: the
  // check reads many emails and you shouldn't wait on Google's consent page for it.
  void checkGmail(user.id).catch(() => undefined);
  return back(req, "connected");
}
