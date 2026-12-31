import "server-only";
import { randomUUID } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import { isJobBoard, looksLikeCompanySite } from "@/shared/core/links";
import { ACTIVE_RUN, type AutofillRunView } from "@/shared/autofill";
import { getDb, schema } from "../db";
import type { Job } from "../db/schema";
import { latestRun, macHelperOnline, queueRun } from "./autofill";
import { insertJobs, toNewJob } from "./jobs";
import { getResumePdf } from "./resume-files";
import { getPreferences, getProfile } from "./settings";
import { queueTailor } from "./tailor";
import type { TailorRunView } from "@/shared/tailor";

// "Fill this page" in the extension, on a form you opened yourself: the job it belongs to (found
// in your feed, or added the way Add job does), a resume for it, and an autofill run that fills
// this very tab.

/** ATS hosts whose company is in the address: the first label (Workday) or the first path part. */
const BY_LABEL = /\.(myworkdayjobs|myworkdaysite|icims|taleo|successfactors|eightfold)\./i;
const BY_PATH = /(^|\.)(greenhouse\.io|lever\.co|ashbyhq\.com|smartrecruiters\.com|workable\.com|recruitee\.com|breezy\.hr|jobvite\.com)$/i;
const NOT_A_NAME = /^(www|careers?|jobs?|apply|boards?|job-boards|hire|talent|recruiting|en|in|us)$/i;

export function companyFromUrl(raw: string): string {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return "";
  }
  const labels = u.hostname.toLowerCase().split(".");
  let name = "";
  if (BY_PATH.test(u.hostname)) name = u.pathname.split("/").filter(Boolean).find((p) => !NOT_A_NAME.test(p) && p !== "embed") ?? "";
  else if (BY_LABEL.test(`.${u.hostname}.`)) name = labels.find((l) => !NOT_A_NAME.test(l)) ?? "";
  else name = labels.length >= 2 ? labels[labels.length - (/^(co|com|org|net|ac)$/.test(labels[labels.length - 2]) ? 3 : 2)] : labels[0];
  // "careers-acme" (iCIMS), "flipkartcareers": the company without the careers word.
  name = (name ?? "").replace(/^(careers?|jobs?)[-_]/i, "").replace(/(.{3,}?)[-_]?(careers?|jobs?)$/i, "$1");
  name = name.replace(/[-_]+/g, " ").trim();
  return name.replace(/\b\w/g, (c) => c.toUpperCase());
}

/** A tab title without the site name: "Associate Engineer | Qualcomm" → "Associate Engineer". Empty when it says nothing about the job. */
export function titleFromTab(title: string, company: string): string {
  const co = company.toLowerCase();
  const esc = co.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const parts = title
    .split(/\s*\|\s*/)
    .map((p) =>
      p
        .replace(/^(job application for|application for|apply for|apply to)\s+/i, "")
        .replace(co ? new RegExp(String.raw`\s+(at|[-–—@])\s+${esc}\b.*$`, "i") : /$^/, "")
        .trim(),
    )
    .filter(Boolean);
  const t = parts.find((p) => p.toLowerCase() !== co && !new RegExp(String.raw`^(careers?|jobs?)( at ${esc})?$`, "i").test(p) && !/^(careers?|jobs?|apply|application( form)?|job application|home|sign in|log in)\b/i.test(p)) ?? "";
  return t.slice(0, 200);
}

/** The long numbers and ids in an address (job ids): "…/apply?pid=446721332822" → ["446721332822"]. */
const idsOf = (url: string) => new Set((url.match(/[A-Za-z0-9_-]*\d[A-Za-z0-9_-]{4,}/g) ?? []).filter((t) => /\d{4,}/.test(t)));

const hostOf = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return "";
  }
};

/** Your saved job this page belongs to: same site and same job id, or the same address. */
export function matchJob(jobs: Pick<Job, "id" | "url" | "companyUrl">[], pageUrl: string): string | null {
  const host = hostOf(pageUrl);
  const ids = idsOf(pageUrl);
  const bare = pageUrl.split(/[?#]/)[0].replace(/\/+$/, "");
  for (const j of jobs) {
    for (const link of [j.companyUrl, j.url]) {
      if (!link || hostOf(link) !== host) continue;
      if (link.split(/[?#]/)[0].replace(/\/+$/, "") === bare) return j.id;
      for (const id of idsOf(link)) if (ids.has(id)) return j.id;
    }
  }
  return null;
}

/**
 * The resume for this job: one made for it ("own" stops there), else your newest base resume for its
 * kind of role ("role" stops there), else any base resume. Only ones with a PDF.
 */
async function pickResume(uid: string, job: Job, upTo: "own" | "role" | "any" = "any"): Promise<string | null> {
  const db = await getDb();
  const all = await db
    .select({ id: schema.resumeVersions.id, isBase: schema.resumeVersions.isBase, jobId: schema.resumeVersions.jobId, track: schema.resumeVersions.track })
    .from(schema.resumeVersions)
    .where(eq(schema.resumeVersions.userId, uid))
    .orderBy(desc(schema.resumeVersions.createdAt));
  const order = [...all.filter((r) => r.jobId === job.id), ...(upTo === "own" ? [] : all.filter((r) => r.isBase && r.track === job.track)), ...(upTo === "any" ? all.filter((r) => r.isBase) : [])];
  for (const r of order.slice(0, 6)) {
    const pdf = await getResumePdf(uid, r.id).catch(() => null);
    if (pdf && !("error" in pdf)) return r.id;
  }
  return null;
}

const NO_RESUME = "No resume with a PDF yet. Add one on the Resumes page, then try again.";

export async function queueRunForPage(uid: string, page: { url: string; title: string }): Promise<{ run: AutofillRunView; added: boolean } | { error: string }> {
  const url = page.url.trim().slice(0, 2000);
  if (!/^https?:\/\//i.test(url)) return { error: "This page can't be filled." };
  if (isJobBoard(url)) return { error: "Job boards (LinkedIn, Naukri…) don't allow autofill. Press Apply there; the company's own form is filled." };
  const db = await getDb();
  // Nothing to apply with: say so before adding anything to your feed.
  const [anyResume] = await db.select({ id: schema.resumeVersions.id }).from(schema.resumeVersions).where(eq(schema.resumeVersions.userId, uid)).limit(1);
  if (!anyResume) return { error: NO_RESUME };
  const jobs = await db.select().from(schema.jobs).where(eq(schema.jobs.userId, uid)).orderBy(desc(schema.jobs.firstSeenAt));
  const id = matchJob(jobs, url);
  let job = id ? jobs.find((j) => j.id === id)! : null;
  let added = false;
  if (!job) {
    const company = companyFromUrl(url) || hostOf(url);
    const title = titleFromTab(page.title ?? "", company) || `Application at ${company}`;
    const [profile, prefs] = await Promise.all([getProfile(uid), getPreferences(uid)]);
    const row = toNewJob(
      uid,
      { source: "manual", externalId: randomUUID(), title, company, location: "India", url, companyUrl: looksLikeCompanySite(url) ? url : null, description: "", postedAt: new Date() },
      profile,
      prefs,
    );
    const [inserted] = await insertJobs(uid, [row]);
    job = inserted ?? (await db.select().from(schema.jobs).where(and(eq(schema.jobs.userId, uid), eq(schema.jobs.dedupeKey, row.dedupeKey))))[0] ?? null;
    if (!job) return { error: "Couldn't save this job in Job Hunt." };
    added = true;
  }
  const resumeId = await pickResume(uid, job);
  if (!resumeId) return { error: NO_RESUME };
  const out = await queueRun(uid, job.id, resumeId);
  return "error" in out ? out : { run: out.run, added };
}

/** What pressing Apply led to: the form being filled, a resume being written first, or why neither. */
export type ApplyResult =
  | { run: AutofillRunView }
  | { tailor: TailorRunView }
  /** usual: your base resume for this kind of role can be used instead, if you say so. */
  | { error: string; usual?: boolean };

/**
 * The Apply button: your Mac tailors a resume for this job, then autofill starts with it
 * (services/tailor.ts). A job that already has its own resume is filled straight away.
 * `usual`: you chose to skip tailoring, so use the base resume for its kind of role. Never one for
 * another kind of role: you're asked to choose. An autofill already going for this job is kept, so
 * a second press doesn't close a half-filled form.
 */
export async function applyToJob(uid: string, jobId: string, usual = false): Promise<ApplyResult> {
  const db = await getDb();
  const [job] = await db.select().from(schema.jobs).where(and(eq(schema.jobs.id, jobId), eq(schema.jobs.userId, uid)));
  if (!job) return { error: "This job isn't in your feed any more." };
  if (job.closedAt) return { error: "This job has closed." };
  if (job.status === "applied") return { error: "You've already applied to this job." };
  const last = await latestRun(uid, jobId);
  if (last && ACTIVE_RUN.includes(last.status)) return { run: last };
  const resumeId = await pickResume(uid, job, usual ? "role" : "own");
  if (resumeId) return queueRun(uid, jobId, resumeId);
  if (usual) return { error: "No resume with a PDF for this kind of role. Choose one yourself." };
  if (!macHelperOnline(uid)) return { error: "The helper on your Mac isn't running, so the resume can't be tailored. Start it (npm run helper) and press Apply again.", usual: true };
  const tailor = await queueTailor(uid, jobId, job.track, true);
  return "error" in tailor ? { error: tailor.error, usual: true } : { tailor };
}
