import "server-only";
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { getDb, schema } from "../db";
import { ownApplication } from "./applications";
import { getJob } from "./queries";
import { compileLatex, saveResumeFile } from "./resume-files";
import { isLatex } from "@/shared/core/latex";
import { resumeName, TRACKS, type Track } from "@/shared/types";

/** Longest resume text or LaTeX accepted (a full two-page LaTeX resume is about 10,000 characters). */
export const MAX_RESUME_CHARS = 200_000;
export const asTrack = (s: unknown): Track => (TRACKS.includes(s as Track) ? (s as Track) : "fullstack");

/**
 * Save a resume made for a job (pasted from Claude on the job page, or written by Claude Code on
 * your Mac). Linked only to this person's own job and tracker entry. LaTeX is compiled to a PDF
 * now, so Preview and Download are instant; a mistake isn't fatal (the PDF is tried again on Preview).
 */
export async function insertResumeVersion(
  uid: string,
  input: { track: string; content: string; label: string; jobId?: string | null; applicationId?: string | null },
): Promise<string | null> {
  if (typeof input?.content !== "string" || !input.content.trim() || input.content.length > MAX_RESUME_CHARS) return null;
  const db = await getDb();
  const job = input.jobId ? await getJob(uid, input.jobId) : null;
  const jobId = job ? job.id : null;
  let applicationId = input.applicationId && (await ownApplication(uid, input.applicationId)) ? input.applicationId : null;
  if (!applicationId && jobId) {
    const [app] = await db
      .select()
      .from(schema.applications)
      .where(and(eq(schema.applications.jobId, jobId), eq(schema.applications.userId, uid)));
    applicationId = app?.id ?? null;
  }
  const id = randomUUID();
  await db.insert(schema.resumeVersions).values({
    id,
    userId: uid,
    track: asTrack(input.track),
    label: resumeName(asTrack(input.track), job, String(input.label ?? "").trim().slice(0, 80) || "Tailored"),
    content: input.content.trim(),
    jobId,
    applicationId,
  });
  if (isLatex(input.content)) {
    const out = await compileLatex(input.content.trim());
    if ("pdf" in out) await saveResumeFile(uid, id, { source: "latex", fileName: "Resume.pdf", pdf: out.pdf });
  }
  return id;
}
