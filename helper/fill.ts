// Filling one application form. For each question: work out the answer (src/shared/autofill.ts),
// fit it to the field (a dropdown's own wording, a radio button), and put it in. What it can't
// answer, or mustn't (agreements), goes back to you on the site. It never presses Submit.

import { answerOf, decide, dialCodeOf, pickOption, type AutofillQuestion, type AutofillReport, type Contact, type Decision, type HelperTask } from "../src/shared/autofill";
import { fieldSel, type Driver } from "./driver";
import { fillSmartRecruiters } from "./smartrecruiters";
import type { EntryKind, FormField } from "./scan";

export interface FillResult {
  report: AutofillReport;
  /** Required questions still waiting for you (agreements and files you add yourself aren't counted). */
  blocking: number;
  /** The resume went onto this page. */
  uploaded: boolean;
  /** Required things only you can do in Chrome: tick a consent box, attach a file, fill a work-history entry. */
  yoursInChrome: number;
  /** The page's boxes as the last look after filling saw them. */
  fields: FormField[];
}

export interface FillOptions {
  /** A form spread over several pages (Workday, guided company sites). */
  multipage?: boolean;
  /** The resume is already on this application (an earlier page), so a non-required box can stay empty. */
  resumeDone?: boolean;
  /**
   * The first time on this page: answers Workday filled in itself (from "Use My Last Application"
   * or your resume) are replaced with yours. Later visits leave every filled box alone, so a
   * change you made yourself is never undone.
   */
  firstVisit?: boolean;
  /** Test mode: leave the resume out. */
  noUpload?: boolean;
  /** A Workday form: it reads the resume after the upload, so give it its time before moving on. */
  workday?: boolean;
  /**
   * Boxes already handled on this page (their marks), left alone, and added to as this fill goes.
   * A page that changes after being filled (Keka adds entries from your resume) is then filled
   * only where it's new, instead of from the top again.
   */
  handled?: Set<string>;
  /** The resume already went onto this page: never attach it again (each upload can make the site re-read it). */
  resumeHere?: boolean;
}

const RESUME = /r[eé]sum[eé]|\bcv\b|curriculum/i;
const COVER = /cover ?letter/i;
/** Upload boxes for something other than the resume. */
const NOT_RESUME = /cover ?letter|transcript|marksheet|photo|picture|headshot|passport|aadhaar|\bpan\b|identity|id proof|certificate|portfolio|writing sample|work sample|payslip|offer letter|relieving/i;
const AUTOFILL_BOX = /autofill from resume|autofill with resume|parse your resume|upload your resume here to autofill|apply-with-resume/i;
/** SmartRecruiters' "Easy Apply" box, which reads a resume to fill the form (its component's name, from the reader). */
const SR_READER = /\boc-apply-with-resume\b/;
const YES = /^(yes|y|true|checked|i agree)$/i;
const OPTIONAL_LINK = /\b(url|website|link|portfolio|blog|profile)\b/i;
const NO = /^(no|n|false|unchecked)$/i;

const short = (v: string) => (v.length > 80 ? `${v.slice(0, 77)}…` : v);

/** Close a cookie banner that covers the page, refusing the cookies the site doesn't need (never accepting). */
export async function refuseCookies(d: Driver): Promise<void> {
  const which = await d.cookies().catch(() => "");
  if (!which) return;
  await d.click("[data-jh-cookies]").catch(() => d.innerClick("[data-jh-cookies]").catch(() => {}));
  await d.wait(300);
}

/**
 * Fill everything it can. Safe to run again on the same page: fields that already hold
 * something (from you, from an earlier pass or from the site's own resume reader) are left alone.
 * The one exception is `opts.firstVisit` on a multi-page form: there, list answers the site
 * chose itself (and its Work Experience guesses) are replaced with yours when they differ.
 */
export async function fillForm(d: Driver, task: HelperTask, opts: FillOptions = {}): Promise<FillResult> {
  const filled: { label: string; value: string }[] = [];
  const questions: AutofillQuestion[] = [];
  const notes: string[] = [];
  let resumeName: string | undefined;
  const ctx = { contact: task.contact, bank: task.bank, runAnswers: task.runAnswers, company: task.job.company };

  await refuseCookies(d);
  // A resume the site brought back from your last application (Oracle shows its name and hides
  // the upload box): remove it, so the one chosen for this job goes in instead.
  if (d.resumeName && !opts.resumeHere && !opts.resumeDone) {
    const old = await d.staleResume().catch(() => "");
    if (old) {
      await d.click("[data-jh-unresume]").catch(() => d.innerClick("[data-jh-unresume]").catch(() => {}));
      await settled(d, 800, 4000);
      notes.push(`Removed “${old}”, the resume the site kept from before, to attach this job's.`);
    }
  }
  // The resume first: some forms (Lever) read it and fill name and email themselves.
  let fields = await d.scan();
  let files = fields.filter((f) => f.kind === "file" && !COVER.test(`${f.label} ${f.context}`));
  // SmartRecruiters' "Easy Apply" box reads a resume and fills Experience and Education from it,
  // often wrongly (dates on the wrong school, a product taken for the company). It's left alone:
  // those sections are filled from your Profile below (smartrecruiters.ts).
  files = files.filter((f) => !SR_READER.test(f.context ?? ""));
  let resumeField = files.find((f) => RESUME.test(`${f.label} ${f.context}`) && (opts.multipage || !AUTOFILL_BOX.test(f.context ?? "")));
  // One upload box that isn't named for something else ("Upload file", "Attachments", Workday's
  // "Autofill with Resume"): that's where the resume goes.
  if (!resumeField && files.length === 1 && !NOT_RESUME.test(`${files[0].label} ${files[0].context}`) && (opts.multipage || !AUTOFILL_BOX.test(files[0].context ?? ""))) resumeField = files[0];
  // A page that asks for the resume and nothing else still needs it, though an earlier page took it
  // and this box isn't marked required: Rezifi drops the file given before sign-in and asks again.
  const onlyResume = !!resumeField && fields.length === 1 && RESUME.test(`${resumeField.label} ${resumeField.context}`);
  const wantResume =
    resumeField && !resumeField.hasFile && !opts.resumeHere && !opts.handled?.has(resumeField.id) && !(opts.resumeDone && !resumeField.required && !onlyResume);
  let uploaded = false;
  if (!wantResume) {
    if (!resumeField && !opts.multipage) notes.push("No resume upload on this form.");
  } else if (!d.resumeName) {
    notes.push("No resume was chosen for this job, so none was attached. Pick one under Autofill on the job's page, or attach it in Chrome.");
  } else if (d.resumeName && opts.noUpload) {
    notes.push("Test mode (HELPER_NO_UPLOAD): the resume wasn't attached.");
  } else if (d.resumeName && resumeField) {
    try {
      await d.attachResume(fieldSel(resumeField));
      resumeName = d.resumeName;
      uploaded = true;
      filled.push({ label: resumeField.label || "Resume", value: resumeName ?? "resume.pdf" });
      // Workday reads the resume before going on; other forms only need the upload to land.
      fields = opts.workday ? (await d.wait(5000), await d.scan()) : await settled(d, 500, 2500);
    } catch (e) {
      notes.push(`Couldn't attach your resume (${(e as Error).message.split("\n")[0]}). Attach it in Chrome.`);
    }
  }

  if (opts.multipage) fields = await openEntries(d, task, fields);
  if (await d.smartRecruiters().catch(() => null)) {
    await fillSmartRecruiters(d, task, { replace: opts.firstVisit !== false, filled, questions, notes });
    fields = await d.scan();
  }

  // Answering a question can reveal another ("If yes, which…?"), so look again after each pass.
  const done = new Set<string>([...(opts.handled ?? []), ...(resumeField ? [resumeField.id] : [])]);
  for (let pass = 0; pass < 3; pass++) {
    const todo = fields.filter((f) => !done.has(f.id));
    if (!todo.length) break;
    const plan = planEntries(fields, task);
    plan.loose = looseWorkEntries(fields);
    // A country-code box: named so, or a list labelled "Phone Number" beside the number's own box (Oracle).
    const dialCode = fields.some((x) => /country code|dial code|phone code/i.test(x.label) || isPhoneCodeList(x));
    for (const f of todo) {
      done.add(f.id);
      await fillField(d, f, ctx, filled, questions, notes, !!opts.firstVisit, plan, dialCode);
    }
    await d.wait(250);
    fields = await d.scan();
  }
  for (const id of done) opts.handled?.add(id);

  // A form that creates an account as part of applying asks you to choose a password. The helper
  // never types passwords (or one-time codes): each empty box is listed as yours to fill in Chrome.
  const secrets = await d.secrets();
  for (const name of secrets) questions.push({ label: `${name} (type it in Chrome: the helper never types passwords)`, kind: "text", required: true, manual: true });

  const seen = new Set<string>();
  const unique = questions.filter((q) => (seen.has(q.label) ? false : (seen.add(q.label), true)));
  const blocking = unique.filter((q) => q.required && !q.agreement && !q.manual).length;
  const yoursInChrome = unique.filter((q) => q.required && (q.agreement || q.manual)).length;
  return { report: { filled, questions: unique, notes, resume: resumeName }, blocking, uploaded, yoursInChrome, fields };
}

/**
 * One field: decide the answer, then either put it in (→ `filled`), hand the question to you
 * (→ `questions`), or leave it alone. `replacePrefilled` is fillForm's firstVisit.
 */
async function fillField(
  d: Driver,
  f: FormField,
  ctx: Parameters<typeof decide>[1],
  filled: { label: string; value: string }[],
  questions: AutofillQuestion[],
  notes: string[],
  replacePrefilled = false,
  plan: EntryPlan = { work: new Map(), websites: new Map() },
  dialCode = false,
) {
  const label = f.label || "(unlabelled question)";
  // A captcha is for a person to type: never filled, always yours.
  if (/captcha|security code|characters (shown|you see)|code (shown|in the image)/i.test(`${label} ${f.context ?? ""}`)) {
    if (!f.value) questions.push({ field: f.id, label: `${label} (type it yourself)`, kind: f.kind, required: true, manual: true });
    return;
  }
  if (f.kind === "file") {
    // The resume is done; a cover letter or other document is yours to add for now.
    if (!f.hasFile && !AUTOFILL_BOX.test(f.context ?? "") && f.required)
      questions.push({ field: f.id, label: COVER.test(`${f.label} ${f.context}`) ? "Cover letter (attach it in Chrome)" : `${label} (attach it in Chrome)`, kind: "file", required: true, manual: true });
    return;
  }
  // "I currently work here" ticked by the site on an earlier job: corrected on the first visit.
  const correctable = replacePrefilled && ((REPLACEABLE.has(f.kind) && !f.prompt && !f.inSection) || jobFieldToCorrect(f, plan) || plan.loose?.get(f.id)?.part === "current");
  if (f.value && !correctable) return; // already answered: never overwrite
  let ans: Decision;
  const loose = plan.loose?.get(f.id);
  const looseAnswer = loose ? looseWorkAnswer(f, loose, ctx.bank.fields) : null;
  if (looseAnswer === SKIP_ENTRY) return;
  if (looseAnswer !== null) {
    ans = { value: looseAnswer, from: "bank" };
  } else if (f.inSection) {
    // Workday's entries: your jobs in Work Experience, your degree in Education 1, your languages
    // and links; anything else still required is yours to fill in Chrome.
    const v = entryAnswer(f, ctx.bank.fields, ctx.contact.city, plan);
    if (v === SKIP_ENTRY) return;
    if (v === null) {
      if (f.required) questions.push({ field: f.id, label: `${label} (fill in Chrome)`, kind: f.kind, required: true, manual: true });
      return;
    }
    ans = { value: v, from: "bank" };
  } else {
    ans = decide(label, ctx);
    // The form picks the country code in its own box (+91): the number goes in without it.
    if (dialCode && ans.value && f.kind === "text" && /phone|mobile/i.test(label) && !/code/i.test(label)) ans = { ...ans, value: localNumber(ans.value) };
    // A list labelled "Phone Number" is the country code (the number has its own box): "India (+91)".
    if (isPhoneCodeList(f)) ans = { value: `${ctx.contact.country} (${dialCodeOf(ctx.contact)})`, from: "profile" };
    // A country-code text box takes just "+91", not "India (+91)".
    if (ans.value && f.kind === "text" && /country code|phone code|dial code|calling code|isd code/i.test(label)) ans = { ...ans, value: dialCodeOf(ctx.contact) };
  }
  if (ans.skip) {
    // Left empty on purpose (race, middle name…); if the form insists, it's your call.
    if (f.required && !f.value) questions.push({ field: f.id, label, kind: f.kind, required: true, options: f.options?.length ? f.options : undefined });
    return;
  }
  if (f.value) {
    // Pre-filled by the site: replace it only with an answer from your Profile that differs.
    if (ans.value === null || ans.value === "" || ans.agreement || /decline|prefer not|don.?t wish/i.test(ans.value)) return;
    if (pickOption(ans.value, [f.value]) === f.value) return;
    if (f.kind === "date" && dateDigits(f, ans.value) === f.value) return;
  }
  if (ans.agreement) {
    questions.push({ field: f.id, label, kind: f.kind, required: f.required, agreement: true });
    return;
  }
  let options = f.options;
  if (f.kind === "combobox" && ans.value !== null) options = await openDropdown(d, f);
  if ((ans.value === null || ans.value === "") && !f.required && OPTIONAL_LINK.test(label)) return; // "Naukri URL", "Other website": fine left empty
  if (ans.value === null || ans.value === "") {
    if (f.kind === "combobox" && !options) options = await openDropdown(d, f);
    if (f.kind === "combobox") await d.key("Escape");
    questions.push({ field: f.id, label, kind: f.kind, required: f.required, options: options?.length ? options : undefined });
    return;
  }

  // "Position Location": inside the US, outside it, or both (Qualcomm, and US companies hiring
  // abroad). No choice names your city, so it's decided by your country: outside, unless you're in
  // the US. The wrong one brings up questions about US work permits and visas.
  if (options?.length && !pickOption(ans.value ?? "", options)) {
    const side = usSide(options, ctx.contact.country);
    if (side) ans = { ...ans, value: side };
  }
  // A State list of US states (or another country's) without yours: "N/A" / "Not applicable" / "Outside US".
  if (options?.length && /\b(state|province|region)\b/i.test(label) && !pickOption(ans.value ?? "", options)) {
    const none = options.find((o) => /^(n\/?a|not applicable|none|outside (of )?(the )?(us|u\.s\.|usa|united states)|non[- ]us|international|other)\b/i.test(o.trim()));
    if (none) ans = { ...ans, value: none };
  }
  // A required list offering one choice ("Preferred Location: Vadodara", the job's own city): that one.
  if ((f.kind === "select" || f.kind === "radio" || f.kind === "combobox") && f.required && options?.length === 1 && !pickOption(ans.value ?? "", options)) {
    ans = { ...ans, value: options[0] };
  }
  // A yes/no about receiving messages (SMS, WhatsApp, marketing) under an unrelated label: no.
  if ((f.kind === "radio" || f.kind === "select") && options?.length && !pickOption(ans.value ?? "", options) && options.every((o) => /consent|opt (in|out)|subscribe|receiv/i.test(o)) && options.some((o) => /\b(sms|text messages?|whatsapp|marketing|newsletter)\b/i.test(o))) {
    ans = { ...ans, value: "No" };
  }
  try {
    let shown = await put(d, f, ans.value ?? "", options ?? []);
    if (shown && (f.kind === "text" || f.kind === "textarea") && !(await d.value(fieldSel(f)).catch(() => shown))?.trim()) {
      // The page wiped it on leaving the box: a search that keeps only a suggestion you pick.
      shown = await pickInDropdown(d, { ...f, kind: "combobox", prompt: true }, ans.value ?? "", []).catch(() => null);
    }
    if (shown) filled.push({ label, value: short(shown) });
    else questions.push({ field: f.id, label, kind: f.kind, required: f.required, options: options?.length ? options : undefined });
  } catch (e) {
    notes.push(`Couldn't fill “${short(label)}” (${(e as Error).message.split("\n")[0]}).`);
    if (f.kind === "combobox") await d.key("Escape").catch(() => {}); // don't leave its list open over the next question
    questions.push({ field: f.id, label, kind: f.kind, required: f.required, options: options?.length ? options : undefined });
  }
}

/**
 * The form after a change (an upload, an answer), once it has stopped changing: the same questions
 * and values twice in a row, after at least `minMs`, and never longer than `maxMs`.
 */
async function settled(d: Driver, minMs: number, maxMs: number): Promise<FormField[]> {
  const start = Date.now();
  let fields = await d.scan();
  let last = JSON.stringify(fields.map((f) => [f.label, f.value, f.hasFile]));
  let same = 0;
  while (Date.now() - start < maxMs) {
    await d.wait(250);
    fields = await d.scan();
    const now = JSON.stringify(fields.map((f) => [f.label, f.value, f.hasFile]));
    same = now === last ? same + 1 : 0;
    last = now;
    if (same >= 2 && Date.now() - start >= minMs) break;
  }
  return fields;
}

/** A dropdown labelled like a phone number: on Oracle and others, that's the country code beside the number. */
const isPhoneCodeList = (f: FormField) => (f.kind === "combobox" || f.kind === "select") && /phone|mobile/i.test(f.label) && !/type|device|extension/i.test(f.label);

/** "+91 98480 22338" or "+919848022338" → "98480 22338" / "9848022338": the number without its country code. */
export function localNumber(phone: string): string {
  const p = phone.trim();
  const split = p.match(/^(?:\+|00)\d{1,3}[\s-]+(.+)$/);
  if (split) return split[1];
  const digits = p.replace(/\D/g, "");
  return /^(\+|00)/.test(p) && digits.length > 10 ? digits.slice(-10) : p;
}

/** "English, Hindi; Telugu" → ["English", "Hindi", "Telugu"] */
const languagesOf = (fields: Record<string, string>) =>
  (answerOf(fields, "languages") ?? "")
    .split(/[,;\n/]|\band\b/)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 5);

/** A job for Workday's Work Experience: your current one (Profile) and the earlier ones you listed. */
export interface Job {
  title: string;
  company: string;
  from: string;
  to: string;
  location: string;
  current?: boolean;
}

/** "Summer Intern | Genpact | May 2025 | Jun 2025 | Hyderabad", one per line. */
export function pastJobsOf(fields: Record<string, string>): Job[] {
  return (answerOf(fields, "pastJobs") ?? "")
    .split("\n")
    .map((l) => l.split("|").map((p) => p.trim()))
    .filter((p) => p.length >= 2 && (p[0] || p[1]))
    .map(([title = "", company = "", from = "", to = "", location = ""]) => ({ title, company, from, to, location }))
    .slice(0, 8);
}

export function jobsOf(fields: Record<string, string>): Job[] {
  const a = (k: string) => answerOf(fields, k) ?? "";
  const now: Job[] = a("currentCompany") ? [{ title: a("currentTitle"), company: a("currentCompany"), from: a("currentSince"), to: "", location: "", current: true }] : [];
  return [...now, ...pastJobsOf(fields)];
}

/** Your links for Workday's Websites section. */
const linksOf = (c: Contact) => [c.linkedin, c.github, c.portfolio].filter(Boolean).map((l) => (/^https?:\/\//i.test(l) ? l : `https://${l}`));

/** How many entries of each kind to have open: your jobs, your degree, each language, each link. */
function entriesWanted(task: HelperTask): Record<EntryKind, number> {
  const fields = task.bank.fields;
  return { work: jobsOf(fields).length, education: answerOf(fields, "college") ? 1 : 0, languages: languagesOf(fields).length, websites: linksOf(task.contact).length };
}

/** Which job goes in which Work Experience entry, and which link in which Websites entry. */
export interface EntryPlan {
  work: Map<string, Job>;
  websites: Map<string, string>;
  /** Work-history fields outside Workday's entries (Oracle, SuccessFactors, career sites): field id → which part, and which of your jobs (0 = current). */
  loose?: Map<string, { part: WorkPart; job: number }>;
}

type WorkPart = "company" | "title" | "from" | "to" | "current" | "location" | "description";

/** A heading over a work-history entry: "Work Experience", "Employment History", "Experience 2", "Current Employer". */
const WORK_HEADING = /\b(work|employment|professional|job|career|relevant) (experience|history|details)\b|^(work )?experience\b|^employment\b|\bemploy(er|ment) (details|information|\d)|\b(previous|current|past) (employ(er|ment)|jobs?|company)\b|^experience \d/i;

/** What a field in a work-history entry asks for, from its label (and kind: only a tick box or Yes/No is "current"). */
function workPart(f: FormField): WorkPart | null {
  const l = f.label.toLowerCase();
  const toggle = f.kind === "checkbox" || f.kind === "radio" || f.kind === "select" || (f.kind === "combobox" && !f.prompt);
  if (toggle && /currently|current (job|role|position|employer|company)|^current$|^present\b|present (job|employer)|till date|to date|still (work|employ)/.test(l)) return "current";
  if (/description|responsibilit|summary|achievement|duties/.test(l)) return "description";
  // Questions about the job, not its details: "Reason for leaving", "Why do you want to leave?", "Notice period", pay.
  if (/reason|\bwhy\b|notice|salary|ctc|compensation|pay\b|manager|supervisor|reference|contact|phone|email|industry|type of/.test(l)) return null;
  if (/\b(start|from|joining|joined|began)\b|date started|since/.test(l)) return "from";
  if (/\b(end|to|until|leaving|left|relieving)\b|date ended/.test(l)) return "to";
  if (/location|\bcity\b|country|state/.test(l)) return "location";
  if (/company|employer|organi[sz]ation|\bfirm\b/.test(l)) return "company";
  if (/title|designation|position|\brole\b/.test(l)) return "title";
  return null;
}

/**
 * Work-history fields that aren't in Workday's entries, by the heading they sit under. Entries
 * repeat the same questions, so the first "Employer Name" is your current job, the second your
 * previous one, in the order of Profile → Application answers (current job, then earlier jobs).
 */
function looseWorkEntries(fields: FormField[]): Map<string, { part: WorkPart; job: number }> {
  const out = new Map<string, { part: WorkPart; job: number }>();
  // A question asked again starts the next entry (a second "Employer Name" is your previous job).
  let job = 0;
  const inEntry = new Set<string>();
  for (const f of fields) {
    if (f.inSection || f.kind === "file" || !WORK_HEADING.test(f.heading ?? "")) continue;
    const part = workPart(f);
    if (!part) continue;
    // Month and year in separate boxes are separate questions of the same entry.
    const key = `${part}:${/month/i.test(f.label) ? "m" : /year/i.test(f.label) ? "y" : ""}`;
    if (inEntry.has(key)) {
      job++;
      inEntry.clear();
    }
    inEntry.add(key);
    out.set(f.id, { part, job });
  }
  return out;
}

/** The answer for a work-history field outside Workday: your job's company, title, dates, "currently work here". */
function looseWorkAnswer(f: FormField, loose: { part: WorkPart; job: number }, fields: Record<string, string>): string | null {
  const job = jobsOf(fields)[loose.job];
  if (!job) return SKIP_ENTRY; // more entries on the form than jobs in your answers: left empty
  const date = (v: string) => {
    if (!v) return null;
    if (/month/i.test(f.label)) return monthName(v);
    if (/year/i.test(f.label)) return v.match(/\b(19|20)\d{2}\b/)?.[0] ?? null;
    return v;
  };
  switch (loose.part) {
    case "current":
      return job.current ? "Yes" : "No";
    case "company":
      return job.company || null;
    case "title":
      return job.title || null;
    case "from":
      return date(job.from);
    case "to":
      return job.current ? SKIP_ENTRY : date(job.to);
    case "location":
      return job.location || SKIP_ENTRY;
    case "description":
      return SKIP_ENTRY;
  }
}

/** "Aug 2026" → "August". */
function monthName(v: string): string | null {
  const at = Date.parse(/^\d{4}$/.test(v.trim()) ? `Jan ${v}` : v);
  return Number.isNaN(at) ? null : new Date(at).toLocaleString("en-US", { month: "long" });
}

const entryOf = (f: FormField) => f.label.split(" › ")[0];
const fieldOf = (f: FormField) => (f.label.split(" › ").slice(1).join(" › ") || f.label).toLowerCase();
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

/** The digits a Workday date shows for this answer, in its boxes' order ("05" + "2025"). */
function dateDigits(f: FormField, answer: string): string {
  const iso = toIsoDate(answer);
  if (!iso || !f.dateParts?.length) return "";
  const [y, m, d] = iso.split("-");
  return f.dateParts.map((p) => ({ m, d, y })[p]).join("");
}

/**
 * Workday's resume reader fills Work Experience itself, often half right (no company, the wrong
 * title). Match each entry to one of your jobs by its company or start month, else in order, so
 * the right job's details go in (and, on the first visit, replace what Workday guessed).
 */
function planEntries(fields: FormField[], task: HelperTask): EntryPlan {
  const plan: EntryPlan = { work: new Map(), websites: new Map() };
  const entries = (kind: EntryKind) => [...new Set(fields.filter((f) => f.inSection === kind).map(entryOf))];
  const inEntry = (e: string, kind: EntryKind) => fields.filter((f) => f.inSection === kind && entryOf(f) === e);

  const jobs = jobsOf(task.bank.fields);
  const free = new Set(jobs.map((_, i) => i));
  const unmatched: string[] = [];
  for (const e of entries("work")) {
    const fs = inEntry(e, "work");
    const company = norm(fs.find((f) => /company|employer|organi[sz]ation/.test(fieldOf(f)))?.value ?? "");
    const title = norm(fs.find((f) => /job title|^title|position|role$/.test(fieldOf(f)))?.value ?? "");
    const start = fs.find((f) => f.kind === "date" && /^from|start/.test(fieldOf(f)));
    let best = -1;
    let bestScore = 0;
    for (const i of free) {
      const j = jobs[i];
      const c = norm(j.company);
      let score = 0;
      if (company && c && (company.includes(c) || c.includes(company))) score += 2;
      if (start?.value && j.from && dateDigits(start, j.from) === start.value) score += 2;
      if (title && norm(j.title) === title) score += 1;
      if (score > bestScore) [best, bestScore] = [i, score];
    }
    if (best >= 0) {
      plan.work.set(e, jobs[best]);
      free.delete(best);
    } else unmatched.push(e);
  }
  const left = [...free].sort((a, b) => a - b);
  for (const e of unmatched) {
    const i = left.shift();
    if (i === undefined) break;
    plan.work.set(e, jobs[i]);
  }

  // Websites: each link once, into the empty entries, skipping links already there.
  const links = linksOf(task.contact);
  const there = new Set(fields.filter((f) => f.inSection === "websites" && f.value).map((f) => norm(f.value.replace(/^https?:\/\/(www\.)?/i, ""))));
  const todo = links.filter((l) => !there.has(norm(l.replace(/^https?:\/\/(www\.)?/i, ""))));
  for (const e of entries("websites")) {
    const url = inEntry(e, "websites").find((f) => f.kind === "text");
    if (url && !url.value && todo.length) plan.websites.set(e, todo.shift()!);
  }
  return plan;
}

/** A field in a Work Experience entry whose pre-filled value may be replaced by your Profile's. */
function jobFieldToCorrect(f: FormField, plan: EntryPlan): boolean {
  if (f.inSection !== "work") return false;
  const job = plan.work.get(entryOf(f));
  if (!job) return false;
  const field = fieldOf(f);
  if (/description|responsibilit/.test(field)) return false;
  if (/location|city/.test(field)) return !!job.location;
  if (/^to\b|end/.test(field)) return !job.current && !!job.to;
  return true;
}

/** The entries open now, by kind: "Work Experience 1", "Languages 2"… */
function entriesOpen(fields: FormField[], kind: EntryKind): number {
  const workday = new Set(fields.filter((f) => f.inSection === kind).map((f) => f.label.split(" › ")[0])).size;
  // Work history outside Workday (Oracle's "Add Experience"): the entries the headings show.
  const loose = kind === "work" ? new Set([...looseWorkEntries(fields).values()].map((e) => e.job)).size : 0;
  return Math.max(workday, loose);
}

/**
 * Workday's My Experience often starts with Work Experience, Education and Languages empty, just
 * an "Add" button each. Press Add until the entries it can fill are open, then fill as usual.
 */
async function openEntries(d: Driver, task: HelperTask, fields: FormField[]): Promise<FormField[]> {
  const wanted = entriesWanted(task);
  for (const kind of ["work", "education", "languages", "websites"] as EntryKind[]) {
    for (let tries = 0; tries < wanted[kind] + 1 && entriesOpen(fields, kind) < wanted[kind]; tries++) {
      const adds = await d.adds();
      if (!adds.includes(kind)) break;
      const before = entriesOpen(fields, kind);
      await d.click(`[data-jh-add="${kind}"]`).catch(() => {});
      for (let t = 0; t < 12 && entriesOpen(fields, kind) <= before; t++) {
        await d.wait(400);
        fields = await d.scan();
      }
      if (entriesOpen(fields, kind) <= before) break; // the button did nothing: leave it to you
    }
  }
  return fields;
}

/** Pre-filled answers worth correcting: chosen from a list, not typed (typed ones may be your edits). */
const REPLACEABLE = new Set<string>(["select", "radio", "combobox"]);

const SKIP_ENTRY = "\u0000skip";

/**
 * The answer for a field in a Workday entry, from Profile → Application answers: your jobs in Work
 * Experience (see planEntries), your degree in Education 1, a language each, a link each. null when
 * it isn't known.
 */
function entryAnswer(f: FormField, fields: Record<string, string>, city: string, plan: EntryPlan): string | null {
  const entry = entryOf(f);
  const field = fieldOf(f);
  const first = /\b1$/.test(entry.trim());
  if (f.inSection === "websites") {
    const url = plan.websites.get(entry);
    if (url && f.kind === "text") return url;
    return null;
  }
  if (f.inSection === "languages") {
    // Languages 1, 2…: one per language in your answers, marked fluent.
    const lang = languagesOf(fields)[Number(entry.match(/(\d+)\s*$/)?.[1] ?? 1) - 1];
    if (!lang) return null;
    if (/fluent|native/.test(field)) return "Yes";
    if (/proficien|reading|writing|speaking|comprehension|overall|level/.test(field)) return "Fluent";
    if (/language/.test(field)) return lang;
    return null;
  }
  const a = (k: string) => answerOf(fields, k) || null;
  const job = f.inSection === "work" ? plan.work.get(entry) : undefined;
  if (job) {
    if (/currently work/.test(field)) return job.current ? "Yes" : "No";
    if (/job title|^title|position|role$/.test(field)) return job.title || null;
    if (/company|employer|organi[sz]ation/.test(field)) return job.company || null;
    // Where that job is, only when you wrote it in Earlier jobs: your home city isn't your office.
    if (/location|city/.test(field)) return job.location || SKIP_ENTRY;
    if (/^from|start/.test(field)) return job.from || null;
    if (/^to\b|end/.test(field)) return job.current ? SKIP_ENTRY : job.to || null;
    if (/description|responsibilit/.test(field)) return SKIP_ENTRY;
  }
  if (f.inSection === "education" && first) {
    if (/school|university|college|institution/.test(field)) return a("college");
    if (/degree|qualification/.test(field)) return a("degree");
    if (/field of study|major|discipline|speciali[sz]ation|branch/.test(field)) return a("discipline");
    if (/gpa|grade|result|score|percentage/.test(field)) return a("cgpa");
    if (/^to\b|end|graduat|completion/.test(field)) return a("graduation");
    if (/^from|start/.test(field)) return a("collegeStart") ?? SKIP_ENTRY;
  }
  return null;
}

/** Put one answer in one field. Returns what it now shows, or null when the answer doesn't fit. */
export async function put(d: Driver, f: FormField, answer: string, options: string[]): Promise<string | null> {
  const sel = fieldSel(f);
  switch (f.kind) {
    case "text":
    case "textarea":
      await d.fill(sel, answer);
      return answer;
    case "date": {
      const iso = toIsoDate(answer);
      if (!iso) return null;
      const [y, m, day] = iso.split("-");
      if (f.dateParts?.length) {
        // Workday: type into each box (Month, Day, Year) in turn. The boxes sit under the "MM",
        // "DD", "YYYY" text you see, which takes clicks, so focus them instead.
        const digits: Record<string, string> = { m, d: day, y };
        const box = (p: string) => `${sel} [data-jh-part="${p}"]`;
        const typed = async () => {
          for (const p of f.dateParts!) if (!/\d/.test(await d.value(box(p)))) return false;
          return true;
        };
        for (const p of f.dateParts) {
          await d.focus(box(p));
          await d.key("SelectAll").catch(() => {});
          await d.type(digits[p]);
        }
        if (!(await typed())) {
          // Workday moves to the next box by itself: type the whole date from the first one.
          await d.focus(box(f.dateParts[0]));
          await d.type(f.dateParts.map((p) => digits[p]).join(""));
        }
        await d.key("Tab").catch(() => {});
        if (!(await typed())) return null;
      } else {
        const format = f.dateFormat || "YYYY-MM-DD";
        await d.fill(sel, format.replace("YYYY", y).replace("MM", m).replace("DD", day));
      }
      return `${day}/${m}/${y}`;
    }
    case "number": {
      const n = answer.match(/\d+(\.\d+)?/)?.[0];
      if (!n) return null;
      await d.fill(sel, n);
      return n;
    }
    case "select": {
      const choice = pickOption(answer, options);
      if (!choice) return null;
      await d.selectOption(sel, choice);
      return choice;
    }
    case "radio": {
      const choice = pickOption(answer, options);
      if (!choice) return null;
      await clickChoice(d, f, options.indexOf(choice));
      return choice;
    }
    case "checkbox": {
      if (!f.options) {
        // A single box: tick it for "yes", leave it for "no".
        if (YES.test(answer.trim())) {
          await clickChoice(d, f, 0);
          return "Ticked";
        }
        if (!NO.test(answer.trim())) return null;
        if (f.value) {
          // Ticked by the site (Workday's "I currently work here" on an old job): untick it.
          await clickChoice(d, f, 0);
          return "Unticked";
        }
        return "Left unticked";
      }
      const wanted = answer
        .split(/[,;\n]/)
        .map((a) => pickOption(a.trim(), options))
        .filter((c): c is string => !!c);
      if (!wanted.length) return null;
      for (const c of new Set(wanted)) await clickChoice(d, f, options.indexOf(c));
      return [...new Set(wanted)].join(", ");
    }
    case "combobox":
      return pickInDropdown(d, f, answer, options);
    default:
      return null;
  }
}

const US = String.raw`(?:the )?(?:united states|u\.?\s?s\.?a?\.?|usa|us|america)\b`;
const INSIDE_US = new RegExp(String.raw`\b(?:in|within|inside)\s+${US}`, "i");
const OUTSIDE_US = new RegExp(String.raw`\b(?:outside(?: of)?|non[- ]?)\s*${US}`, "i");

/** Of choices like "in the United States only" / "outside the United States only" / "both": the one for where you are. */
export function usSide(options: string[], country: string): string | null {
  if (!options.some((o) => OUTSIDE_US.test(o)) || !options.some((o) => INSIDE_US.test(o) && !OUTSIDE_US.test(o))) return null;
  const inUs = /^(us|usa|u\.?s\.?a?\.?|united states( of america)?|america)$/i.test(country.trim());
  const both = (o: string) => /\bboth\b/i.test(o) || (INSIDE_US.test(o) && OUTSIDE_US.test(o));
  return options.find((o) => !both(o) && (inUs ? INSIDE_US.test(o) && !OUTSIDE_US.test(o) : OUTSIDE_US.test(o))) ?? null;
}

/** Click a radio button, checkbox or Yes/No button by its place in the group. */
async function clickChoice(d: Driver, f: FormField, i: number) {
  if (f.buttons) return d.click(`[data-jh="${f.id}"] [data-jh-opt="${i}"]`);
  return d.check(`[data-jh-group="${f.id}"][data-jh-opt="${i}"]`);
}

/**
 * The dropdown's choices as they are now. Workday fetches its lists from the server after the
 * click, so wait up to `ms` for them to appear (or, with `not`, to change from that list).
 */
async function readOptions(d: Driver, f: FormField, ms: number, not?: string[]): Promise<string[]> {
  const until = Date.now() + ms;
  for (;;) {
    const opts = await d.options(f.id);
    const fresh = opts.length > 0 && (!not || opts.join("\n") !== not.join("\n"));
    if (fresh || Date.now() >= until) return fresh ? opts : not ? [] : opts;
    await d.wait(250);
  }
}

/** Open a custom dropdown and read its choices (empty for ones that search as you type). */
async function openDropdown(d: Driver, f: FormField): Promise<string[]> {
  await d.click(fieldSel(f)).catch(() => {});
  return readOptions(d, f, f.prompt ? 3000 : 600);
}

/**
 * Choose in a custom dropdown. Fixed lists (Yes/No, countries) are matched as they are; search
 * boxes (location) get the answer typed in, then the suggestion that starts with it is taken.
 */
async function pickInDropdown(d: Driver, f: FormField, answer: string, options: string[]): Promise<string | null> {
  const sel = fieldSel(f);
  let opts = options;
  let choice = opts.length ? pickOption(answer, opts) : null;
  // A list behind a button (Workday) can't be typed into: no match means asking you.
  const typable = await d.typable(sel);
  if (!choice && !opts.length) {
    // The list may still be loading: give it a moment before falling back to typing a search.
    opts = await readOptions(d, f, 2500);
    choice = opts.length ? pickOption(answer, opts) : null;
  }
  if (!choice && typable) {
    await d.click(sel).catch(() => {});
    await d.fill(sel, "");
    await d.typeInto(sel, answer.slice(0, 40));
    // Suggestions arrive when they arrive (Oracle's PIN codes ask its server): take them as soon as they're there.
    opts = await readOptions(d, f, 3000);
    if (!opts.length) {
      // Workday's search boxes search when you press Enter.
      await d.key("Enter");
      opts = await readOptions(d, f, 2000);
    }
    const first = answer.toLowerCase().split(/[,\s]+/)[0];
    choice = pickOption(answer, opts) ?? opts.find((o) => o.toLowerCase().startsWith(first)) ?? null;
    if (!choice) {
      // Nothing found by searching ("How did you hear about us?" lists categories, not words to
      // search for): empty the box so the full list comes back, and choose from that.
      await d.fill(sel, "").catch(() => {});
      await d.wait(300);
      opts = await readOptions(d, f, 2500);
      choice = opts.length ? pickOption(answer, opts) : null;
    }
  }
  if (!choice) {
    if (typable) await d.fill(sel, "").catch(() => {});
    await d.key("Escape");
    return null;
  }
  await clickPick(d, opts.indexOf(choice));
  // Some lists have a second level (Workday: "Career Website" → "PUMA Careers Site"): pick there
  // too, whatever it offers, after it has loaded. A list that closed has none: no waiting then.
  await d.wait(200);
  const sub = (await d.options(f.id)).length ? await readOptions(d, f, 2500, opts) : [];
  if (sub.length && !sub.includes(choice)) {
    const second = pickOption(answer, sub) ?? sub.find((o) => !/^other\b/i.test(o)) ?? null;
    if (second) {
      await clickPick(d, sub.indexOf(second));
      await d.wait(300);
      await d.key("Escape").catch(() => {});
      return `${choice} › ${second}`;
    }
    await d.key("Escape").catch(() => {});
  }
  return choice;
}

/**
 * Click a dropdown choice the reader marked (OPTIONS_JS). Some web components (SmartRecruiters')
 * draw a choice's words through a slot, and a pointer click can't confirm it reached the
 * choice: then press it from inside the page, which they handle the same way.
 */
async function clickPick(d: Driver, i: number) {
  const sel = `[data-jh-pick="${i}"]`;
  try {
    await d.click(sel, 3000);
  } catch {
    await d.innerClick(sel);
  }
}

/** "1999-08-15", "15 Aug 1999", "Immediately" (today) → "1999-08-15"; null when it isn't a date. */
export function toIsoDate(answer: string): string | null {
  const a = answer.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(a)) return a;
  const at = /immediate|asap|right away|now/i.test(a) ? Date.now() : Date.parse(a);
  if (Number.isNaN(at)) return null;
  const d = new Date(at);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
