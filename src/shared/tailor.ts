// "Tailor with Claude on my Mac": the job page asks for a resume, the laptop helper writes it with
// Claude Code (your Claude subscription, no API key), the site scores each try and sends back what
// to fix, until the resume scores TARGET_SCORE or MAX_TRIES run out. The best try is saved to the job.
// Shared by the site (server/services/tailor.ts, the job page) and the helper (helper/tailor.ts).

import type { ResumeScore, SkillCheck } from "./core/resume-score";

/** Stop as soon as a try scores this much. */
export const TARGET_SCORE = 90;
/** Most tries for one resume (the first, then fixes). */
export const MAX_TRIES = 4;

export const TAILOR_STATUSES = ["queued", "writing", "done", "error", "cancelled"] as const;
export type TailorStatus = (typeof TAILOR_STATUSES)[number];
export const TAILOR_ACTIVE: TailorStatus[] = ["queued", "writing"];

export interface TailorTry {
  at: string;
  /** null: couldn't be scored (the posting names no skills we know) or the reply had no resume. */
  score: number | null;
  /** What went wrong with this try, if anything ("no LaTeX in the reply", "didn't compile"). */
  problem?: string;
}

/** What the job page shows about the latest Mac tailoring for a job. */
export interface TailorRunView {
  id: string;
  status: TailorStatus;
  message: string;
  tries: TailorTry[];
  /** The resume saved for the job when it finished. */
  resumeId: string | null;
  bestScore: number | null;
  updatedAt: string;
}

/** Work for the helper: write this prompt with Claude Code and report back. */
export interface TailorTask {
  runId: string;
  job: { title: string; company: string };
  prompt: string;
  /** Which try comes next (1 = the first write). */
  attempt: number;
}

/** The site's answer to one try: stop, or fix these points and try again. */
export type TailorReply = { done: true; message: string } | { done: false; feedback: string; attempt: number };

/**
 * What to tell Claude after a try that missed the target: the score, the must-haves it didn't show,
 * and the score's own tips. A skill is yours when it's in your Profile skills or in the resume
 * Claude started from (`source`); anything else is named as off-limits, so Claude never makes it
 * up to chase points.
 */
export function feedbackFor(score: ResumeScore, problem?: string, source = ""): string {
  const text = source.toLowerCase();
  const yours = (s: SkillCheck) => s.known || [s.name, s.via].some((n) => n && new RegExp(`(^|[^a-z0-9])${n.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^a-z0-9])`).test(text));
  const lines: string[] = [];
  if (problem) lines.push(`- ${problem}`);
  if (score.score !== null) lines.push(`The resume scored ${score.score}/100 on the screener; it needs ${TARGET_SCORE}.`);
  if (score.cappedBy) lines.push(`- The score was capped by: ${score.cappedBy}.`);
  const missing = score.skills.required.filter((s) => yours(s) && (s.shown === "no" || s.shown === "listed"));
  if (missing.length) {
    lines.push(`- Show these must-haves in a current-job bullet (not only in Skills): ${missing.map((s) => s.name).join(", ")}.`);
  }
  for (const n of score.notes.slice(0, 8)) if (!/not in your Profile|you know but didn't mention/i.test(n)) lines.push(`- ${n}`);
  const unknown = score.skills.required.filter((s) => !yours(s) && s.shown === "no");
  if (unknown.length) lines.push(`- Do NOT add these, I don't have them: ${unknown.map((s) => s.name).join(", ")}.`);
  return `${lines.join("\n")}

Fix exactly these points and keep everything else that works. Keep it true to my experience, one page, same LaTeX template.
Reply with ONLY the complete corrected LaTeX document, from \\documentclass to \\end{document}, nothing before or after.`;
}
