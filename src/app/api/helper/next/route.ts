import { requireHelper } from "@/server/auth/helper";
import { helperAccount, nextTask, noteHelperSeen, takeCancelled } from "@/server/services/autofill";
import { nextTailorTask } from "@/server/services/tailor";

export const dynamic = "force-dynamic";

/**
 * The extension and the Mac helper ask this every few seconds: "anything for me?". 204 = nothing to do.
 * Each gets only its own work, so they never take each other's:
 *  - the Chrome extension (no ?mac): `task`, a form to fill, and `cancel`, autofills you cancelled
 *    on the site, so it closes their tabs;
 *  - the Mac helper (?mac=1): `tailor`, a resume to write with Claude Code (services/tailor.ts).
 * ?first=1 (when it starts): look in the database whatever the memory says, and say whose account this is.
 */
export async function GET(request: Request) {
  const uid = await requireHelper(request);
  if (uid instanceof Response) return uid;
  const params = new URL(request.url).searchParams;
  const first = params.has("first");
  const mac = params.has("mac");
  noteHelperSeen(uid, mac ? "mac" : "extension");
  const [task, tailor] = await Promise.all([mac ? null : nextTask(uid, first), mac ? nextTailorTask(uid, first) : null]);
  const cancel = mac ? [] : takeCancelled(uid);
  if (first) return Response.json({ account: await helperAccount(uid), task, cancel, tailor });
  return task || tailor || cancel.length ? Response.json({ task, cancel, tailor }) : new Response(null, { status: 204 });
}
