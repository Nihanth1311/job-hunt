import { requireHelper } from "@/server/auth/helper";
import { queueRunForPage } from "@/server/services/fill-page";

export const dynamic = "force-dynamic";

/**
 * "Fill this page" in the extension, on a tab with no autofill going: the job this page belongs to
 * (found in your feed, or added to it), a resume for it, and a run the extension fills in that tab.
 */
export async function POST(request: Request) {
  const uid = await requireHelper(request);
  if (uid instanceof Response) return uid;
  const body = (await request.json().catch(() => null)) as { url?: unknown; title?: unknown } | null;
  const url = typeof body?.url === "string" ? body.url : "";
  const title = typeof body?.title === "string" ? body.title.slice(0, 300) : "";
  const out = await queueRunForPage(uid, { url, title });
  return "error" in out ? Response.json(out, { status: 400 }) : Response.json(out);
}
