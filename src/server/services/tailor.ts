import "server-only";
import { randomUUID } from "node:crypto";
import { analyzeJob } from "@/shared/core/analyze";
import { extractLatex, isLatex } from "@/shared/core/latex";
import { buildJobPrompt } from "@/shared/core/prompts";
import { scoreResume } from "@/shared/core/resume-score";
import { ACTIVE_RUN } from "@/shared/autofill";
import { betterTry, feedbackFor, FULL_PAGE_RULE, MAX_TRIES, meetsTarget, overflowProblem, UNDERFILL_PROBLEM, withPadding, SKILLS_TARGET, TAILOR_ACTIVE, type TailorReply, type TailorRunView, type TailorStatus, type TailorTask, type TailorTry } from "@/shared/tailor";
import { TRACK_LABEL, type Track } from "@/shared/types";
import { latestRun, queueRun } from "./autofill";
import { getBaseResumes, getJob } from "./queries";
import { compileLatex, pdfPages } from "./resume-files";
import { insertResumeVersion, asTrack } from "./resumes";
import { getPreferences, getProfile, getState, setState } from "./settings";

// "Tailor with Claude on my Mac" (shared/tailor.ts says what it is). The site keeps each run in the
// person's state (state:tailorRuns, the latest few), hands the prompt to the laptop helper, scores
// every try the helper sends back, and answers "done" or "fix these points". The best try is saved
// to the job as a resume when the run ends, whatever its score. A run started by Apply then starts
// autofill with that resume.

interface Run {
  id: string;
  jobId: string;
  track: Track;
  status: TailorStatus;
  message: string;
  prompt: string;
  tries: TailorTry[];
  /** The best try so far, kept until the run ends and it's saved. */
  best?: { score: number | null; skills?: number; onePage?: boolean; fullPage?: boolean; latex: string };
  resumeId?: string;
  /** Started by Apply: fill the form with this resume when it's done. */
  thenApply?: boolean;
  createdAt: string;
  updatedAt: string;
}

const KEEP = 10;
/** A try the helper took longer than this over (Mac asleep, helper stopped): the run is given up. */
const STALE_MS = 20 * 60_000;

const g = globalThis as unknown as { __tailorPending?: Set<string>; __tailorChecked?: Map<string, number> };
/** Someone queued a run here since the helper last looked: its next poll reads the state. */
const pending = (g.__tailorPending ??= new Set());
/** When the state was last read for a poll; read again every few minutes anyway (a run queued before a restart). */
const checkedAt = (g.__tailorChecked ??= new Map());
const RECHECK_MS = 5 * 60_000;

const load = async (uid: string) => (await getState<Run[]>(uid, "tailorRuns")) ?? [];
const store = (uid: string, runs: Run[]) => setState(uid, "tailorRuns", runs.slice(0, KEEP));

async function update(uid: string, id: string, change: (r: Run) => void): Promise<Run | null> {
  const runs = await load(uid);
  const run = runs.find((r) => r.id === id);
  if (!run) return null;
  change(run);
  run.updatedAt = new Date().toISOString();
  await store(uid, runs);
  return run;
}

function view(r: Run): TailorRunView {
  const scores = r.tries.map((t) => t.score).filter((s): s is number => s !== null);
  return {
    id: r.id,
    status: r.status,
    message: r.message,
    tries: r.tries,
    resumeId: r.resumeId ?? null,
    bestScore: scores.length ? Math.max(...scores) : null,
    thenApply: r.thenApply === true,
    updatedAt: r.updatedAt,
  };
}

/** The latest run for this job, for the job page. A run the helper went quiet on ends here. */
export async function latestTailor(uid: string, jobId: string): Promise<TailorRunView | null> {
  const run = (await load(uid)).find((r) => r.jobId === jobId);
  if (!run) return null;
  if (run.status === "writing" && Date.now() - new Date(run.updatedAt).getTime() > STALE_MS) {
    return view((await finish(uid, run.id, "The helper stopped answering (Mac asleep, or the helper was closed).")) ?? run);
  }
  return view(run);
}

/**
 * Ask for a resume for this job: the prompt is the job page's own "tailor" prompt for this role.
 * `thenApply` (the Apply button): start autofill with it afterwards, also when it was already being written.
 */
export async function queueTailor(uid: string, jobId: string, track: string, thenApply = false): Promise<TailorRunView | { error: string }> {
  const [job, profile, prefs, bases] = await Promise.all([getJob(uid, jobId), getProfile(uid), getPreferences(uid), getBaseResumes(uid)]);
  if (!job) return { error: "That job isn't in your feed." };
  const t = asTrack(track);
  const base = bases[t]?.content ?? "";
  if (!base.trim() && !profile.masterResume.trim()) return { error: `Add a ${TRACK_LABEL[t]} base resume (or your master resume in Profile) first.` };

  const runs = await load(uid);
  const active = runs.find((r) => r.jobId === jobId && TAILOR_ACTIVE.includes(r.status));
  if (active) {
    if (!thenApply || active.thenApply) return view(active);
    return view((await update(uid, active.id, (r) => void (r.thenApply = true))) ?? active);
  }

  const jobInput = {
    title: job.title,
    company: job.company,
    location: job.location,
    url: job.companyUrl ?? job.url ?? "",
    description: job.description,
    descriptionIsPreview: job.descriptionIsPreview,
  };
  const analysis = analyzeJob({ title: job.title, description: job.description }, profile, prefs);
  const now = new Date().toISOString();
  const run: Run = {
    id: randomUUID(),
    jobId,
    track: t,
    status: "queued",
    message: "Waiting for the helper on your Mac…",
    prompt: `${buildJobPrompt("tailor", { job: jobInput, analysis, track: t, baseResume: base, profile })}\n\n${FULL_PAGE_RULE}`,
    tries: [],
    thenApply,
    createdAt: now,
    updatedAt: now,
  };
  await store(uid, [run, ...runs]);
  pending.add(uid);
  return view(run);
}

export async function cancelTailor(uid: string, runId: string): Promise<void> {
  await update(uid, runId, (r) => {
    if (!TAILOR_ACTIVE.includes(r.status)) return;
    r.status = "cancelled";
    r.message = "Cancelled.";
    delete r.best;
  });
}

/** For the helper's poll: the next queued run, claimed. Answered from memory when nothing was queued. */
export async function nextTailorTask(uid: string, force = false): Promise<TailorTask | null> {
  if (!force && !pending.has(uid) && Date.now() - (checkedAt.get(uid) ?? 0) < RECHECK_MS) return null;
  pending.delete(uid);
  checkedAt.set(uid, Date.now());
  const runs = await load(uid);
  const run = [...runs].reverse().find((r) => r.status === "queued");
  if (!run) return null;
  run.status = "writing";
  run.message = "Claude is writing try 1…";
  run.updatedAt = new Date().toISOString();
  await store(uid, runs);
  const job = await getJob(uid, run.jobId);
  return { runId: run.id, job: { title: job?.title ?? "", company: job?.company ?? "" }, prompt: run.prompt, attempt: 1 };
}

/**
 * One try from the helper: Claude's reply (or why there's none). Scored like the job page scores a
 * pasted resume; a resume that reaches the target must also compile. Answers "done", or the points
 * to fix for the next try.
 */
export async function reportTry(uid: string, runId: string, input: { reply?: string; error?: string }): Promise<TailorReply | null> {
  const runs = await load(uid);
  const run = runs.find((r) => r.id === runId);
  if (!run) return null;
  if (run.status !== "writing") return { done: true, message: run.status === "cancelled" ? "Cancelled on the site." : run.message };

  if (input.error) {
    const done = await finish(uid, runId, `Claude Code couldn't write it: ${input.error}`);
    return { done: true, message: done?.message ?? input.error };
  }

  const [job, profile, prefs] = await Promise.all([getJob(uid, run.jobId), getProfile(uid), getPreferences(uid)]);
  if (!job) return { done: true, message: (await finish(uid, runId, "The job was deleted."))?.message ?? "" };
  const reply = input.reply ?? "";
  const latex = isLatex(reply) ? extractLatex(reply) : "";
  const attempt = run.tries.length + 1;
  const at = new Date().toISOString();
  let tryRecord: TailorTry;
  let feedback: string;

  if (!latex) {
    tryRecord = { at, score: null, problem: "No LaTeX resume in the reply" };
    feedback = "Your reply had no LaTeX resume in it.\n\nReply with ONLY the complete LaTeX resume document, from \\documentclass to \\end{document}, nothing before or after.";
  } else {
    const score = scoreResume(job, latex, profile, prefs);
    // Every try is compiled: it must compile, and it must fit on one page.
    let problem: string | undefined;
    let onePage: boolean | undefined;
    const out = await compileLatex(latex);
    if ("error" in out) {
      if (!/can't be reached/.test(out.error)) problem = `The LaTeX doesn't compile: ${out.error.slice(0, 300)}`;
    } else {
      const pages = pdfPages(out.pdf);
      if (pages !== null) onePage = pages === 1;
      if (pages !== null && pages > 1) problem = overflowProblem(pages);
    }
    // One page: is it full? Compile it again with a few lines' space added at the end; if that
    // still fits on one page, there was that much empty space at the bottom.
    let fullPage: boolean | undefined;
    if (onePage) {
      const padded = await compileLatex(withPadding(latex));
      const pages = "pdf" in padded ? pdfPages(padded.pdf) : null;
      if (pages !== null) fullPage = pages > 1;
    }
    // Compiling takes a while: see what you pressed meanwhile (Cancel, or Apply) instead of saving over it.
    const latest = (await load(uid)).find((r) => r.id === runId);
    if (latest?.status !== "writing") return { done: true, message: "Cancelled on the site." };
    run.thenApply = latest.thenApply;
    const compiles = !problem || onePage === false;
    if (!problem && fullPage === false) problem = UNDERFILL_PROBLEM;
    tryRecord = { at, score: score.score, problem };
    feedback = feedbackFor(score, problem);
    const rank = { score: score.score, skills: Math.round(score.parts.skills), onePage, fullPage };
    if (compiles && betterTry(rank, run.best)) run.best = { ...rank, latex };
    if (!problem && (score.score === null || meetsTarget(score))) {
      run.tries.push(tryRecord);
      await store(uid, runs);
      const done = await finish(uid, runId, score.score === null ? "Saved. (This posting names no skills the screener knows, so it couldn't be scored.)" : `Saved: scored ${score.score} (skills ${Math.round(score.parts.skills)}/45, one full page) on try ${attempt}.`, true);
      return { done: true, message: done?.message ?? "" };
    }
  }

  run.tries.push(tryRecord);
  if (attempt >= MAX_TRIES) {
    await store(uid, runs);
    const best = run.best?.score;
    const done = await finish(uid, runId, best != null ? `Best was ${best} (skills ${run.best?.skills ?? "–"}/45, needs ${SKILLS_TARGET}${run.best?.onePage === false ? "; runs past 1 page" : run.best?.fullPage === false ? "; page not full" : ""}) after ${attempt} tries; saved that one. Check its tips below.` : `No usable resume after ${attempt} tries.`, true);
    return { done: true, message: done?.message ?? "" };
  }
  run.message = `Try ${attempt} scored ${tryRecord.score ?? "–"}${tryRecord.problem ? ` (${tryRecord.problem.slice(0, 80)})` : ""}. Claude is fixing it (try ${attempt + 1})…`;
  run.updatedAt = at;
  await store(uid, runs);
  return { done: false, feedback, attempt: attempt + 1 };
}

/** After Apply: fill the form with the resume just written. Returns what to tell you about it. */
async function fillWith(uid: string, run: Run, resumeId: string): Promise<string> {
  if (run.best?.onePage === false) return "The form wasn't opened, because this resume runs past one page. Shorten it or tailor again, then press Apply.";
  const [job, last] = await Promise.all([getJob(uid, run.jobId), latestRun(uid, run.jobId)]);
  if (!job || job.closedAt || job.status === "applied") return "The form wasn't opened: this job is closed or already applied.";
  if (last && ACTIVE_RUN.includes(last.status)) return "Autofill was already going for this job, so it was left alone.";
  const out = await queueRun(uid, run.jobId, resumeId);
  return "error" in out ? `Autofill couldn't start: ${out.error}` : "Now the form opens in Chrome.";
}

/**
 * End a run: save its best try to the job, and say how it went. `written`: Claude got to the end of
 * its tries, so a run started by Apply goes on to autofill. (Not after a failure or a helper that
 * went quiet: a form opening long after you pressed Apply would come out of nowhere.)
 */
async function finish(uid: string, runId: string, message: string, written = false): Promise<Run | null> {
  const run = (await load(uid)).find((r) => r.id === runId);
  if (!run) return null;
  let resumeId = run.resumeId;
  if (run.best) {
    const label = `Claude on Mac${run.best.score !== null ? ` · ${run.best.score}` : ""}`;
    resumeId = (await insertResumeVersion(uid, { track: run.track, content: run.best.latex, label, jobId: run.jobId })) || resumeId;
  }
  if (run.thenApply) {
    if (!/[.!?)]$/.test(message)) message += ".";
    if (resumeId && written) message += ` ${await fillWith(uid, run, resumeId)}`;
    else if (resumeId) message += " The form wasn't opened. Press Apply to use the resume saved so far, or tailor again for a better one.";
    else message += " The form wasn't opened. Press Apply to try again, or choose a resume under Autofill.";
  }
  // Read again: queueing the autofill can take a few seconds, and other runs may have moved meanwhile.
  return update(uid, runId, (r) => {
    r.resumeId = resumeId;
    r.status = resumeId ? "done" : "error";
    r.message = message;
    delete r.best;
    r.prompt = ""; // not needed any more; keeps the stored state small
  });
}
