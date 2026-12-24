import { requireHelper } from "@/server/auth/helper";
import { reportTry } from "@/server/services/tailor";

export const dynamic = "force-dynamic";

/** Claude's reply is a resume: at most this long. */
const MAX_REPLY = 120_000;

/**
 * One try of "Tailor with Claude on my Mac": the helper sends Claude Code's reply (or why it
 * failed); the site scores it and answers { done } or { feedback } for the next try.
 */
export async function POST(request: Request, ctx: RouteContext<"/api/helper/tailor/[id]">) {
  const uid = await requireHelper(request);
  if (uid instanceof Response) return uid;
  const { id } = await ctx.params;
  const body = (await request.json().catch(() => null)) as { reply?: unknown; error?: unknown } | null;
  if (!body) return Response.json({ error: "Bad report." }, { status: 400 });
  const reply = typeof body.reply === "string" ? body.reply.slice(0, MAX_REPLY) : undefined;
  const error = typeof body.error === "string" ? body.error.slice(0, 500) : undefined;
  const answer = await reportTry(uid, id, { reply, error });
  return answer ? Response.json(answer) : Response.json({ error: "No such run." }, { status: 404 });
}
