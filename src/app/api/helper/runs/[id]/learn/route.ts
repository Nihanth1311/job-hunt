import { requireHelper } from "@/server/auth/helper";
import { learnFromForm } from "@/server/services/autofill";

export const dynamic = "force-dynamic";

/**
 * Answers you gave on an application form yourself: questions autofill couldn't answer, and ones
 * where you changed its answer. They join your remembered answers (Profile → Application answers),
 * so the next form asking the same thing is filled your way. Answers with the questions kept.
 */
export async function POST(request: Request, ctx: RouteContext<"/api/helper/runs/[id]/learn">) {
  const uid = await requireHelper(request);
  if (uid instanceof Response) return uid;
  const { id } = await ctx.params;
  const body = (await request.json().catch(() => null)) as { answers?: unknown } | null;
  const answers = Array.isArray(body?.answers)
    ? body.answers
        .slice(0, 60)
        .map((a) => (a && typeof a === "object" ? (a as Record<string, unknown>) : {}))
        .map((a) => ({ label: typeof a.label === "string" ? a.label : "", value: typeof a.value === "string" ? a.value : "" }))
    : [];
  const saved = await learnFromForm(uid, id, answers);
  return saved === null ? Response.json({ error: "No such autofill." }, { status: 404 }) : Response.json({ saved });
}
