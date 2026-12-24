// "Tailor with Claude on my Mac": the job page asks for a resume, the laptop helper writes it with
// Claude Code (your Claude subscription, no API key), the site scores each try and sends back what
// to fix, until the resume scores TARGET_SCORE or MAX_TRIES run out. The best try is saved to the job.
// Shared by the site (server/services/tailor.ts, the job page) and the helper (helper/tailor.ts).

import type { ResumeScore, SkillCheck } from "./core/resume-score";

/** Stop as soon as a try scores this much. */
export const TARGET_SCORE = 90;
/** Most tries for one resume (the first, then fixes). */
export const MAX_TRIES = 5;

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

/** The skills part (45 points) must reach this too, whatever the total: it's what the ATS filters on. */
export const SKILLS_TARGET = 40;

/** A try good enough to stop on: the total and the skills part both hit their targets. */
export function meetsTarget(score: ResumeScore): boolean {
  return score.score !== null && score.score >= TARGET_SCORE && score.parts.skills >= SKILLS_TARGET;
}

/** A try as it's compared for keeping: its score, skills part and whether it fits one page. */
export interface TryRank {
  score: number | null;
  skills?: number;
  /** False when the PDF ran past one page; undefined when the page count is unknown. */
  onePage?: boolean;
}

/** Which try to keep: one page beats two, then meeting the skills target, then the higher score. */
export function betterTry(a: TryRank, b: TryRank | undefined): boolean {
  if (!b) return true;
  const fits = (t: TryRank) => t.onePage !== false;
  if (fits(a) !== fits(b)) return fits(a);
  const ok = (t: TryRank) => (t.skills ?? 0) >= SKILLS_TARGET;
  if (ok(a) !== ok(b)) return ok(a);
  return (a.score ?? -1) > (b.score ?? -1);
}

/** What to tell Claude when the PDF ran past one page. */
export function overflowProblem(pages: number): string {
  return `The PDF is ${pages} pages; it must fit on exactly 1 page (a line spilling over is a failed resume). Make it shorter without dropping a bullet or a job skill: keep the same number of bullets per role and project, cut every bullet to one line (a 2-3 word bold summary, then at most 16 words), shorten the summary to 2 lines, and keep Skills and Education with its CGPA line on page 1. Don't shrink the font or margins.`;
}

const WHERE: Record<SkillCheck["shown"], string> = {
  recent: "only in the current job's title/scope line",
  work: "only in an older job",
  project: "only in a project",
  listed: "only in the Skills list",
  no: "nowhere on the page",
};

/**
 * What to tell Claude after a try that missed the target: the score, every job skill that isn't yet
 * in a bullet of the current job (that's the only place it earns full skill points), the tool-list
 * bullets that earn nothing, and the score's own tips. Same rule as the first prompt's skill map:
 * every job skill goes into a current-job bullet, at most 3 per bullet.
 */
export function feedbackFor(score: ResumeScore, problem?: string): string {
  const lines: string[] = [];
  if (problem) lines.push(`- ${problem}`);
  const skills = Math.round(score.parts.skills);
  if (score.score !== null) lines.push(`The resume scored ${score.score}/100 on the screener; it needs ${TARGET_SCORE}, and the skills part scored ${skills}/45; it needs ${SKILLS_TARGET}.`);
  if (score.cappedBy) lines.push(`- The score was capped by: ${score.cappedBy}.`);

  // Full credit only for a skill named in a bullet of the current job; the scope line alone earns 85%.
  const all = [...score.skills.required.map((s) => ({ ...s, required: true })), ...score.skills.other.map((s) => ({ ...s, required: false }))];
  const notInBullet = all.filter((s) => s.shown !== "recent" || s.via);
  if (notInBullet.length) {
    lines.push(
      `- SKILLS (${skills}/45): a job skill earns full points only when its exact word is in a BULLET of my current (most recent) job. Put each of these into a current-job bullet, inside a sentence about what I did with it, at most 3 skills per bullet (add a bullet if needed):`,
      ...notInBullet.map((s) => `    ${s.name}${s.required ? " (must-have)" : ""}: ${s.via ? `you wrote "${s.via}", write "${s.name}" itself` : WHERE[s.shown]}`),
      `  I'll learn any of these I haven't used yet before the interview, so cover every one. Keep them in the Skills list too.`,
    );
  }
  if (score.stuffed.length) {
    lines.push(
      `- These bullets are mostly a list of tools, so they earn nothing. Rewrite each as a sentence about one piece of work with a result number, naming at most 3 tools:`,
      ...score.stuffed.map((b) => `    "${b.slice(0, 120)}${b.length > 120 ? "…" : ""}"`),
    );
  }
  for (const n of score.notes.slice(0, 8)) {
    if (/not in your Profile|you know but didn't mention|Only in your Skills list|Write these words exactly|mostly a list of tools|Name the must-haves/i.test(n)) continue;
    lines.push(`- ${n}`);
  }
  return `${lines.join("\n")}

Fix exactly these points and keep everything else that works. Keep my employers, job titles and dates exactly as they are, one page, same LaTeX template.
Reply with ONLY the complete corrected LaTeX document, from \\documentclass to \\end{document}, nothing before or after.`;
}
