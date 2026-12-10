/// <reference types="chrome" />
// The extension's page script, in every tab. It does nothing on a page that isn't part of an
// autofill run (the background worker says which tab is). On a run's tab it:
//   1. waits while you sign in or pass a robot check (it never does either),
//   2. presses the job page's Apply, only before any form page has been filled,
//   3. fills each form page with the same filler as the laptop helper (helper/fill.ts),
//   4. presses Next / Continue / Save and Continue when that setting is on, nothing required is
//      empty and the form shows no errors,
//   5. stops at the page whose button would submit. Submit is always yours.
// On your Job Hunt site it only notices you pressing Autofill, so the run starts at once.

import { MULTI_PAGE, type AutofillReport, type RunStatus } from "@/shared/autofill";
import { isJobBoard } from "@/shared/core/links";
import { fillForm, refuseCookies } from "../../helper/fill";
import { BLOCKED, CHECK_FRAME, CLOSED, HUMAN_CHECK, isForm, SUBMITTED_TEXT, SUBMITTED_URL, WORKDAY_HOST, type FormField, type PageState } from "../../helper/scan";
import { deepQuery, domDriver } from "./dom-driver";
import type { Hello, ReportAnswer, RunState, ToBackground, ToTab } from "./messages";
import * as pages from "./page-scripts.gen";

/** Safety stops: pages pressed through, and Apply-type buttons pressed, in one run. */
const MAX_PAGES = 15;
const MAX_STARTS = 4;

const send = <T>(msg: ToBackground) => chrome.runtime.sendMessage(msg) as Promise<T>;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const bodyText = () => (document.body ? document.body.innerText.slice(0, 6000) : "");

let run: RunState | null = null;

/**
 * Per page (address and step): the boxes already handled, and whether the resume went on. A page
 * that changes after filling (a site adding entries from your resume, a question revealing another)
 * is filled only where it's new: nothing is typed or attached twice.
 */
const pageMemo = new Map<string, { handled: Set<string>; resume: boolean }>();

/**
 * The questions autofill left for you, by the form's mark on their box. When you've answered one
 * (read as you press a button on the form, leave the page, or every few seconds), the answer goes
 * to Job Hunt's remembered answers, so the next form asking the same is filled for you.
 * Agreements, files, passwords and captchas are never in here.
 */
const asked = new Map<string, { label: string; kind: string }>();

/** What each box held at the last regular look: an answer is kept once it stopped changing. */
const lastSeen = new Map<string, string>();

/** `settled`: from the regular look, so only answers unchanged since the last one (not half-typed). */
function learn(settled = false) {
  if (!run || !asked.size) return;
  const now = new Map(readFields().map((f) => [f.id, f]));
  const answers: { label: string; value: string }[] = [];
  for (const [id, q] of asked) {
    const f = now.get(id);
    if (!f) continue;
    let value = (f.value ?? "").trim();
    if (f.kind === "checkbox" && !f.options) value = value === "checked" ? "Yes" : "";
    if (!value) continue;
    if (settled && lastSeen.get(id) !== value) {
      lastSeen.set(id, value);
      continue;
    }
    answers.push({ label: q.label, value });
    asked.delete(id);
    lastSeen.delete(id);
  }
  if (answers.length) void send({ type: "learn", runId: run.runId, answers }).catch(() => {});
}
let autoNext = true;
let busy = false;
let sig = "";

const readState = () => pages.state() as PageState;
const readFields = () => pages.scan() as FormField[];

/** How many boxes and choices the page has, inside web components too: cheap enough to check often. */
function countControls(root: Document | ShadowRoot = document): number {
  let n = root.querySelectorAll("input, textarea, select, [role=radio], [role=combobox]").length;
  for (const e of root.querySelectorAll("*")) if (e.shadowRoot) n += countControls(e.shadowRoot);
  return n;
}
/** A light look at the page (no labels read), to notice it changed: a new step, page or set of questions. */
const quickSig = () => {
  const s = readState();
  const dialog = document.querySelector("[role=dialog], [aria-modal=true], dialog[open]") ? "dialog" : "";
  return [s.gate ? "gate" : "", s.step || s.heading, s.url, countControls(), dialog].join("::");
};

/** What the page shows now; a different signature means it changed (you signed in, or moved on). */
const signature = (s: PageState, fields: FormField[]) =>
  [s.gate ? "gate" : "", s.step || s.heading, s.url, fields.slice(0, 6).map((f) => f.label).join("|")].join("::");

/** Tell Job Hunt where this run stands. A run cancelled on the site stops here. */
async function say(status: RunStatus, message: string, report: AutofillReport = {}) {
  if (!run) return;
  run.status = status;
  // Everything filled so far goes with every message, so the job page never shows less than was done.
  report = { filled: run.filled, pages: run.pages, resume: run.resume, ...report };
  const answer = await send<ReportAnswer>({ type: "report", runId: run.runId, status, message, report }).catch(() => null);
  // Cancelled on Job Hunt, or gone from it: stop. A failed request (no answer, or an error) isn't
  // either: the next report tries again.
  if (answer && "status" in answer && (answer.status === "cancelled" || answer.status === "gone")) run = null;
}

function save() {
  if (!run) return;
  const { pages: p, filled, resumeDone, resume, starts } = run;
  void send({ type: "save", runId: run.runId, patch: { pages: p, filled, resumeDone, resume, starts } });
}

let resumeFile: File | null = null;
async function loadResume(): Promise<File> {
  if (resumeFile) return resumeFile;
  const got = await send<{ name: string; base64: string } | { error: string }>({ type: "resume", runId: run!.runId });
  if ("error" in got) throw new Error(got.error);
  const bin = atob(got.base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  resumeFile = new File([bytes], got.name || "Resume.pdf", { type: "application/pdf" });
  return resumeFile;
}

/** One look at the page: wait, press Apply, or fill and move on. Returns true when it pressed Next and the page changed. */
async function step(): Promise<boolean> {
  if (!run) return false;
  const task = run.task;
  // A job board (LinkedIn, Naukri, Shine…): their terms forbid automating them, so nothing here is
  // pressed or filled, not even a cookie banner (nor LinkedIn's Easy Apply). You press Apply; the
  // company's site it opens is filled as usual.
  if (isJobBoard(location.href)) {
    await say(
      "waiting",
      `On ${location.hostname.replace(/^www\./, "")}: press Apply there yourself (job boards' rules forbid autofill on them). The company's form is filled as soon as it opens.`,
    );
    return false;
  }
  const d = domDriver(task.resume?.fileName ?? null, loadResume);
  await refuseCookies(d);
  const s = readState();
  let fields = readFields();

  if (s.gate) {
    await say("waiting", "Sign in, or create your account, on this page. Autofill never types passwords or codes; it fills the form once you're in.");
    return false;
  }
  if (fields.length <= 1) {
    // A job that has closed ("no longer accepting applications"): say so instead of waiting.
    if (CLOSED.test(`${s.heading} ${document.title} ${bodyText().slice(0, 2500)}`)) {
      await say("error", "This job has closed: the page says it's no longer open for applications.");
      run = null;
      return false;
    }
    const frames = [...document.querySelectorAll("iframe")].map((f) => f.src).join(" ");
    if (HUMAN_CHECK.test(`${s.heading} ${document.title} ${bodyText().slice(0, 1500)}`) || CHECK_FRAME.test(frames)) {
      await say("waiting", "The site wants you to prove you're not a robot (a slider or a picture check). Do it on the page; autofill never does these, and carries on once the form shows.");
      return false;
    }
    if (!fields.length && BLOCKED.test(`${s.heading} ${document.title}`)) {
      await say("waiting", "The site is blocking this page. Reload it; if it stays blocked, try again later.");
      return false;
    }
  }

  const workday = WORKDAY_HOST.test(location.href);
  if (!isForm(fields) && !(workday && (pages.adds() as string[]).length)) {
    // The job's own page: press its Apply. On Workday at any point (its start screens); elsewhere
    // only before any form page was filled, so an "Apply" that sends the application is never pressed.
    if ((workday || !run.pages.length) && run.starts < MAX_STARTS) {
      const start = pages.start(!!task.resume) as string;
      if (start) {
        run.starts++;
        save();
        await d.click("[data-jh-start]").catch(() => d.innerClick("[data-jh-start]").catch(() => {}));
        await say("waiting", `Pressed “${start}”. The form is filled as soon as it shows.`);
        // Look again at once: what opens may change nothing a quick look sees (Workday's "Start Your
        // Application" window, with Apply Manually in it, on the same page and address).
        await sleep(800);
        return true;
      }
    }
    const next = pages.next() as { kind: string; text: string };
    if (next.kind === "submit" && run.pages.length) {
      await say("review", `All pages are filled. Check everything (Back takes you through the pages), then press ${next.text || "Submit"} yourself.`);
      return false;
    }
    await say("waiting", "Waiting for the application form on this page. If there's an Apply button, press it; filling starts by itself.");
    return false;
  }

  const stepName = s.step || s.heading || `Page ${run.pages.length + 1}`;
  const firstVisit = !run.pages.includes(stepName);
  if (firstVisit) run.pages.push(stepName);
  const multipage = !task.platform || MULTI_PAGE.includes(task.platform);
  const key = `${location.origin}${location.pathname}::${stepName}`;
  const memo = pageMemo.get(key) ?? { handled: new Set<string>(), resume: false };
  pageMemo.set(key, memo);
  const result = await fillForm(d, task, { multipage, resumeDone: run.resumeDone, firstVisit, workday, handled: memo.handled, resumeHere: memo.resume });
  if (result.uploaded) memo.resume = true;
  for (const q of result.report.questions ?? [])
    if (q.field && !q.manual && !q.agreement && q.kind !== "file" && !/^\(unlabelled/.test(q.label)) asked.set(q.field, { label: q.label, kind: q.kind });
  if (!run) return false;
  if (result.uploaded) {
    run.resumeDone = true;
    run.resume ??= result.report.resume;
  }
  const fresh = new Set((result.report.filled ?? []).map((x) => x.label));
  run.filled = [...run.filled.filter((x) => !fresh.has(x.label)), ...(result.report.filled ?? [])];
  save();
  const report: AutofillReport = { filled: run.filled, questions: result.report.questions ?? [], notes: result.report.notes ?? [], resume: run.resume, step: stepName, pages: run.pages };
  const n = (k: number, one: string, many: string) => `${k} ${k === 1 ? one : many}`;

  if (result.blocking > 0) {
    await say("needs_you", `Stopped on “${stepName}”: ${n(result.blocking, "required question needs", "required questions need")} you. Answer on Job Hunt, or on the page.`, report);
    return false;
  }
  if (result.yoursInChrome > 0) {
    await say("needs_you", `Stopped on “${stepName}”: do ${n(result.yoursInChrome, "item", "items")} listed below on the page, then press Next there.`, report);
    return false;
  }
  const next = pages.next() as { kind: string; text: string; disabled?: boolean };
  if (next.kind === "submit") {
    await say("review", `Everything is filled. Check it, then press ${next.text || "Submit"} yourself.`, report);
    return false;
  }
  if (next.kind === "none") {
    await say("waiting", `Filled “${stepName}”. Couldn't find a Next button: move on yourself, and the next page fills by itself.`, report);
    return false;
  }
  if (!autoNext || run.pages.length >= MAX_PAGES) {
    await say("waiting", `Filled “${stepName}”. Check it and press ${next.text || "Next"}; the next page fills by itself.`, report);
    return false;
  }

  // Press Next, then wait for the page to change, or for the form to say what's wrong.
  if (next.disabled) for (let t = 0; t < 20 && deepDisabled(); t++) await sleep(500);
  fields = readFields();
  const before = signature(readState(), fields);
  await d.click("[data-jh-next]").catch(() => d.innerClick("[data-jh-next]").catch(() => {}));
  let errors: string[] = [];
  for (let t = 0; t < 30; t++) {
    await sleep(500);
    const now = readState();
    if (signature(now, readFields()) !== before) {
      await say("waiting", `Filled “${stepName}” and pressed ${next.text || "Next"}.`, report);
      return true;
    }
    errors = now.errors;
    if (errors.length && t > 4) break;
  }
  await say("needs_you", `Couldn't leave “${stepName}”. Fix what the form points out, then press ${next.text || "Next"}; the next page fills by itself.`, {
    ...report,
    notes: [...(report.notes ?? []), ...errors.map((e) => `The form says: ${e}`)],
  });
  return false;
}

const deepDisabled = () => {
  const b = deepQuery("[data-jh-next]") as HTMLButtonElement | null;
  return !!b && (b.disabled || b.getAttribute("aria-disabled") === "true");
};

/** Every 2 seconds: submitted? changed? If the page changed, take a step. */
async function tick(force = false) {
  if (!run || busy) return;
  // The extension was reloaded: this copy is cut off, and the new one carries on.
  if (!chrome.runtime?.id) {
    run = null;
    return;
  }
  if (SUBMITTED_URL.test(location.href) || (run.pages.length > 0 && SUBMITTED_TEXT.test(bodyText()))) {
    await say("submitted", "Submitted.");
    run = null;
    return;
  }
  const now = quickSig();
  if (!force && now === sig) return;
  busy = true;
  let moved = false;
  try {
    moved = await step();
  } catch (e) {
    await say("needs_you", `Autofill stopped on this page: ${e instanceof Error ? e.message.split("\n")[0] : String(e)}. Fill the rest yourself.`).catch(() => {});
  } finally {
    busy = false;
    // After pressing Next the new page is looked at on the next tick; otherwise only when it changes.
    sig = moved ? "" : quickSig();
  }
}

/** On your Job Hunt site: pressing Autofill (or answering its questions) starts the run at once. */
function watchJobHunt() {
  void send({ type: "poll" });
  document.addEventListener(
    "click",
    (e) => {
      const b = (e.target as Element | null)?.closest?.("button, a");
      if (b && (b.closest("#autofill") || /^(autofill|autofill again|carry on|tailor & apply)\b/i.test((b.textContent ?? "").trim()))) void send({ type: "poll" });
    },
    true,
  );
}

/**
 * Look at the page every 0.6 s, and as soon as it changes (started once, when this tab gets a run):
 * a form that just appeared, the next page, the thank-you page after you press Submit.
 */
let looping = false;
function loop() {
  if (looping) return;
  looping = true;
  setInterval(() => void tick(), 600);
  // Your answers to the questions left for you: read them before the page moves on.
  document.addEventListener("click", (e) => {
    const t = e.target as Element | null;
    if (t?.closest?.("button, [role=button], input[type=submit], a")) learn();
  }, true);
  window.addEventListener("pagehide", () => learn());
  setInterval(() => learn(true), 4000);
  let soon: ReturnType<typeof setTimeout> | undefined;
  new MutationObserver(() => {
    clearTimeout(soon);
    soon = setTimeout(() => void tick(), 250);
  }).observe(document.documentElement, { childList: true, subtree: true });
}

async function main() {
  // One page script per tab. One left from before the extension was reloaded can no longer talk
  // to it (chrome.runtime.id is gone): this one takes over.
  const w = window as unknown as { __jhAlive?: () => boolean };
  if (w.__jhAlive?.()) return;
  w.__jhAlive = () => !!chrome.runtime?.id;
  // Listen first: a run can arrive later ("Fill this page", or answers you gave on Job Hunt).
  chrome.runtime.onMessage.addListener((m: ToTab) => {
    if (m.type === "released") {
      if (run?.runId === m.runId) run = null;
      return;
    }
    run = m.run;
    loop();
    void tick(true);
  });
  const hello = await send<Hello>({ type: "hello" }).catch(() => null);
  if (!hello) return;
  autoNext = hello.autoNext;
  if (hello.jobHunt) watchJobHunt();
  if (!hello.run) return;
  run = hello.run;
  // No waiting for the page: if the form isn't there yet, the next looks (or its arrival) find it.
  loop();
  void tick(true);
}

void main();
