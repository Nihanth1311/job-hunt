import { requireHelper } from "@/server/auth/helper";
import { helperAccount, nextTask, takeCancelled } from "@/server/services/autofill";
import { nextTailorTask } from "@/server/services/tailor";

export const dynamic = "force-dynamic";

/**
 * The helper asks this every few seconds: "is there a form for me?". 204 = nothing to do.
 * `cancel` lists autofills you cancelled on the site, so the helper closes their tabs.
 * `tailor` is a resume to write with Claude Code on the Mac (services/tailor.ts).
 * ?first=1 (when the helper starts): look in the database whatever the memory says, and say whose account this is.
 */
export async function GET(request: Request) {
  const uid = await requireHelper(request);
  if (uid instanceof Response) return uid;
  const first = new URL(request.url).searchParams.has("first");
  const [task, tailor] = await Promise.all([nextTask(uid, first), nextTailorTask(uid, first)]);
  const cancel = takeCancelled(uid);
  if (first) return Response.json({ account: await helperAccount(uid), task, cancel, tailor });
  return task || tailor || cancel.length ? Response.json({ task, cancel, tailor }) : new Response(null, { status: 204 });
}
