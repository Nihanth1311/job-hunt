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

import { decide, MULTI_PAGE, normQuestion, type AutofillReport, type RunStatus } from "@/shared/autofill";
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
/** Pages of this form you've moved on from, by heading and first questions (some sites use one heading for every page). */
const passedPages = new Set<string>();
/** Pages looked at once already: answers the site put in are replaced only on the first look. */
const seenPages = new Set<string>();
let currentPage = "";

/**
 * Every box on the pages autofill filled, by the form's mark on it (data-jh): its question, and what
 * autofill left in it ("" for a question it left for you). When you change one (your own typing or
 * clicks, never autofill's), your answer goes to Job Hunt's remembered answers, and the next form
 * asking the same is filled your way: a question it couldn't answer, or one it answered wrongly.
 * Not kept: files, dates, entries in a work or education history, agreements, and empty boxes.
 */
const watched = new Map<string, { label: string; kind: string; filled: string }>();
/** Boxes you touched (typed in, clicked, changed) since their answer was last read. */
const touched = new Set<string>();
/** Agreements and things to do yourself: never remembered. */
const notLearned = new Set<string>();

/** The field a real event happened in: the element's own mark, or its group's (radio choices, labels). */
function fieldOf(e: Event): string | null {
  let el = (e.composedPath()[0] ?? null) as Element | null;
  if (el instanceof HTMLLabelElement && el.control) el = el.control;
  for (let i = 0; el && i < 15; i++) {
    const d = (el as HTMLElement).dataset;
    if (d?.jh) return d.jh;
    if (d?.jhGroup) return d.jhGroup;
    el = el.parentElement ?? ((el.getRootNode() as ShadowRoot).host as Element | undefined) ?? null;
  }
  return null;
}

/** A box whose answer can be remembered: labelled, and not a file, date or work/education entry. */
const learnable = (f: FormField) => !!f.label && !/^\(unlabelled/.test(f.label) && f.kind !== "file" && f.kind !== "date" && !(f.inSection && f.inSection !== "other");

/**
 * Remember what autofill left in each box on this page. A box you've touched keeps the value it
 * had before (a box you answered before autofill first looked at it counts as empty before you),
 * so your answer still shows as yours.
 */
function watchPage(fields: FormField[]) {
  for (const f of fields) {
    if (!learnable(f) || touched.has(f.id)) continue;
    watched.set(f.id, { label: f.label, kind: f.kind, filled: valueOf(f) });
  }
}
const valueOf = (f: FormField) => {
  const v = (f.value ?? "").trim();
  return f.kind === "checkbox" && !f.options ? (v === "checked" ? "Yes" : "No") : v;
};

/** Boxes you touched that couldn't be read just now (redrawn by the site): tries left before giving up. */
const missing = new Map<string, number>();

/**
 * Read the boxes you touched; send the ones whose answer you changed. Any box counts: one autofill
 * filled, one it left for you, and one that appeared later (a question your last answer revealed).
 */
function learn() {
  clearTimeout(learnSoon);
  if (!run || !touched.size) return;
  const now = new Map(readFields().map((f) => [f.id, f]));
  const answers: { label: string; value: string }[] = [];
  for (const id of [...touched]) {
    const f = now.get(id);
    if (!f) {
      // The site may be redrawing it: look again a few times before letting it go.
      const left = (missing.get(id) ?? 4) - 1;
      if (left <= 0) {
        touched.delete(id);
        missing.delete(id);
      } else missing.set(id, left);
      continue;
    }
    missing.delete(id);
    if (notLearned.has(id) || !learnable(f) || decide(f.label, { contact: run.task.contact, bank: run.task.bank, runAnswers: {}, company: run.task.job.company }).agreement) {
      touched.delete(id);
      continue;
    }
    const w = watched.get(id) ?? { label: f.label, kind: f.kind, filled: "" };
    watched.set(id, w);
    w.label = f.label;
    const value = valueOf(f);
    // Not changed yet (a list still open, a box only clicked): look again next time.
    if (value === w.filled) continue;
    touched.delete(id);
    // Emptied, or a box autofill left alone that you then didn't tick: nothing to remember.
    if (!value || (w.filled === "" && value === "No" && w.kind === "checkbox")) continue;
    answers.push({ label: w.label, value });
    w.filled = value;
    // Later pages of this same form use it at once.
    run.task.bank.learned[normQuestion(w.label, run.task.job.company)] = value;
  }
  if (!answers.length) return;
  void send<{ saved?: string[] }>({ type: "learn", runId: run.runId, answers })
    .then((r) => {
      const saved = r?.saved ?? [];
      if (saved.length) toast(`Job Hunt will remember ${saved.length === 1 ? `your answer to “${short(saved[0])}”` : `your ${saved.length} answers`} for the next forms.`);
    })
    .catch(() => {});
}
let learnSoon: ReturnType<typeof setTimeout> | undefined;
const short = (t: string) => (t.length > 60 ? `${t.slice(0, 57)}…` : t);

/** A small note in the page's corner, gone after a few seconds. Text only, in a closed shadow root. */
function toast(text: string) {
  const host = document.createElement("div");
  host.style.cssText = "position:fixed;right:16px;bottom:16px;z-index:2147483647;pointer-events:none";
  const box = document.createElement("div");
  box.textContent = text;
  box.style.cssText =
    "font:13px/1.4 system-ui,sans-serif;background:#1c1917;color:#fafaf9;padding:10px 14px;border-radius:10px;box-shadow:0 6px 20px rgba(0,0,0,.25);max-width:320px";
  host.attachShadow({ mode: "closed" }).append(box);
  document.documentElement.append(host);
  setTimeout(() => host.remove(), 4500);
}

let autoNext = true;
let busy = false;
let sig = "";
/** "Fill this page" (or new answers) arrived while a look was under way: run it once that look ends. */
let pendingForce = false;
/** Take a fresh look at the page on the next tick, even if it seems unchanged. */
const recheck = () => {
  sig = "";
  dirty = true;
};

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

/** The last message sent, so the same "waiting…" isn't sent again on every small change to the page. */
let lastSaid = { text: "", at: 0 };

/** Tell Job Hunt where this run stands. A run cancelled on the site stops here. */
async function say(status: RunStatus, message: string, report: AutofillReport = {}) {
  if (!run) return;
  // The same news without a report, again within 20 s: nothing to tell (the 20 s still catch a cancel).
  const text = `${run.runId}|${status}|${message}`;
  if (!report.questions && !report.filled && text === lastSaid.text && Date.now() - lastSaid.at < 20_000) return;
  lastSaid = { text, at: Date.now() };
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

/** This page is a frame inside another (iCIMS, a careers site with an embedded form). */
const inFrame = window !== window.top;
/** A frame big enough to hold an application form. */
const formFrame = () =>
  [...document.querySelectorAll("iframe")].some((f) => {
    const r = f.getBoundingClientRect();
    return r.width >= 320 && r.height >= 240 && !CHECK_FRAME.test(f.src);
  });

/** One look at the page: wait, press Apply, or fill and move on. Returns true when it pressed Next and the page changed. */
async function step(): Promise<boolean> {
  if (!run) return false;
  const task = run.task;
  // A frame inside a job board (LinkedIn's own frames): hands off, as on the board itself.
  if (inFrame && [...(location.ancestorOrigins ?? [])].some((o) => isJobBoard(o))) return false;
  // A job board's or Google's frame inside another page (reCAPTCHA, a sign-in button): not the page
  // you're on, so it says nothing (its "press Apply there" would replace the form's own message).
  if (inFrame && isJobBoard(location.href)) return false;
  // Google counts as a job board (its job search), but its sign-in page is only a sign-in.
  if (location.hostname === "accounts.google.com") {
    await say("waiting", "Sign in with Google on this page. Autofill never does this for you; it carries on once you're back on the form.");
    return false;
  }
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
  const s = readState();
  let fields = readFields();
  // A frame (ads, chat, maps, the page's own widgets) acts only when it holds the form or a
  // sign-in: it never presses Apply or answers a cookie banner, and says nothing otherwise.
  if (inFrame && !s.gate && !isForm(fields)) return false;
  if (!inFrame) {
    await refuseCookies(d);
    fields = readFields();
  }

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
    // Apply was pressed and the form opened in a frame here: that frame has it. Never press again.
    if (run.starts > 0 && formFrame()) return false;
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
    // The form is in a frame on this page: that frame fills it and reports.
    if (formFrame()) return false;
    await say("waiting", "Waiting for the application form on this page. If there's an Apply button, press it; filling starts by itself.");
    return false;
  }

  const stepName = s.step || s.heading || `Page ${run.pages.length + 1}`;
  if (!run.pages.includes(stepName)) run.pages.push(stepName);
  const pageId = `${location.pathname}::${stepName}::${fields.slice(0, 3).map((f) => f.label).join("|")}`;
  if (currentPage && currentPage !== pageId) passedPages.add(currentPage);
  currentPage = pageId;
  // Back on a page you'd already left (Back, or the site's step list): never pressed onward.
  const cameBack = passedPages.has(pageId);
  const firstVisit = !seenPages.has(pageId);
  seenPages.add(pageId);
  const multipage = !task.platform || MULTI_PAGE.includes(task.platform);
  const key = `${location.origin}${location.pathname}::${stepName}`;
  const memo = pageMemo.get(key) ?? { handled: new Set<string>(), resume: false };
  pageMemo.set(key, memo);
  // A box autofill filled that is empty again (the site read the resume and redrew its form, as
  // Eightfold and Workday do, or reset a section) and that you didn't touch: fill it again.
  for (const f of fields) {
    const w = watched.get(f.id);
    if (memo.handled.has(f.id) && w?.filled && !touched.has(f.id) && !valueOf(f)) memo.handled.delete(f.id);
  }
  const result = await fillForm(d, task, { multipage, resumeDone: run.resumeDone, firstVisit, workday, handled: memo.handled, resumeHere: memo.resume });
  if (result.uploaded) {
    memo.resume = true;
    // Sites that read the resume (Eightfold, Workday, Lever) refill or clear boxes a few seconds
    // later, without a change a quick look notices: look again then, and fill what was wiped.
    for (const ms of [5000, 12_000]) setTimeout(recheck, ms);
  }
  for (const q of result.report.questions ?? []) if (q.field && (q.manual || q.agreement)) notLearned.add(q.field);
  watchPage(result.fields);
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
  // A page you came back to (Back, or the site's step list): you're checking or fixing it, so it
  // is never left for you. Pressing Next here would push you forward again every time.
  if (cameBack) {
    await say("waiting", `Back on “${stepName}”. Change what you like, then press ${next.text || "Next"} yourself; new pages still fill by themselves.`, report);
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

/**
 * Something on the page changed since the last look (the MutationObserver says so), or the address
 * did. Changes inside web components aren't seen by it, so every 5th look goes ahead anyway.
 */
let dirty = true;
let lastHref = "";
let idle = 0;

/** When you last typed or clicked in the form (pressing a button doesn't count: that's moving on). */
let lastYours = 0;
const YOURS_MS = 3000;

/** A dropdown list is open on the page (autofill closes the ones it opens, so this one is yours). */
function listOpen(): boolean {
  const open = document.querySelectorAll(
    "[role=listbox], [data-automation-id=activeListContainer], [role=combobox][aria-expanded=true], [aria-haspopup=listbox][aria-expanded=true]",
  );
  for (const el of open) if ((el as HTMLElement).getClientRects().length) return true;
  return false;
}

/** Typing or clicking just now, or a list open that you opened (within the last minute: a list a form always shows doesn't stop autofill). */
const youreBusy = () => {
  const ago = Date.now() - lastYours;
  return ago < YOURS_MS || (ago < 60_000 && listOpen());
};

/** Several times a second: submitted? changed? If the page changed, take a step. */
async function tick(force = false) {
  if (!run) return;
  if (busy) {
    if (force) pendingForce = true;
    return;
  }
  // The extension was reloaded: this copy is cut off, and the new one carries on.
  if (!chrome.runtime?.id) {
    run = null;
    return;
  }
  // Nothing happened on the page: skip reading it (its text and controls cost time on big forms).
  if (!force && !dirty && location.href === lastHref && ++idle % 5) return;
  // You're using the form (typing, or a list you opened): hands off, or filling would close your
  // list (a list's search box looks like a new, empty question). Look again once you've paused.
  if (!force && youreBusy()) {
    dirty = true;
    return;
  }
  dirty = false;
  lastHref = location.href;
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
    if (moved) dirty = true;
    if (pendingForce) {
      pendingForce = false;
      setTimeout(() => void tick(true), 0);
    }
  }
}

/** On your Job Hunt site: pressing Apply or Autofill (or answering its questions) starts the run at once. */
function watchJobHunt() {
  void send({ type: "poll" });
  document.addEventListener(
    "click",
    (e) => {
      const b = (e.target as Element | null)?.closest?.("button, a");
      if (b && (b.closest("#autofill") || b.hasAttribute("data-jh-apply") || /^(autofill|autofill again|carry on)\b/i.test((b.textContent ?? "").trim()))) void send({ type: "poll" });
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
  // Your own changes to the form (real typing and clicks: autofill's are never "trusted" events).
  // Read 2 seconds after you stop, and at once when you press a button or leave the page.
  const yours = (e: Event) => {
    if (!e.isTrusted || !run) return;
    // A box autofill hasn't read yet (it appeared after the last look) has no mark: read the page,
    // which marks it, then find it again.
    let id = fieldOf(e);
    if (!id && e.type !== "keydown" && (e.composedPath()[0] as Element | null)?.closest?.("input, textarea, select, [role=combobox], [role=radio], [role=checkbox], label")) {
      readFields();
      id = fieldOf(e);
    }
    if (id) touched.add(id);
    // A choice clicked in a dropdown's list belongs to no box (the list sits elsewhere on the
    // page), and the box shows it a moment later: look again shortly after any of your actions.
    if (!touched.size) return;
    clearTimeout(learnSoon);
    learnSoon = setTimeout(learn, 1500);
  };
  for (const type of ["input", "change", "pointerdown", "keydown"]) document.addEventListener(type, yours, true);
  // Any real typing or clicking in the form, so autofill waits while you're at it.
  const active = (e: Event) => {
    if (!e.isTrusted) return;
    const t = e.composedPath()[0] as Element | null;
    if (e.type === "pointerdown" && t?.closest?.("button:not([aria-haspopup]), input[type=submit], a")) return;
    lastYours = Date.now();
  };
  for (const type of ["input", "pointerdown", "keydown"]) document.addEventListener(type, active, true);
  document.addEventListener(
    "click",
    (e) => {
      if (!e.isTrusted) return;
      const t = e.target as Element | null;
      // A button that may leave the page (Next, Submit): read now, before it goes. A choice in a
      // dropdown is a button too, and its box changes only after this click: the timer set above
      // reads it again in a moment.
      if (!t?.closest?.("button, [role=button], [role=option], input[type=submit], a")) return;
      learn();
      if (touched.size) learnSoon = setTimeout(learn, 1500);
    },
    true,
  );
  window.addEventListener("pagehide", () => learn());
  let soon: ReturnType<typeof setTimeout> | undefined;
  new MutationObserver(() => {
    dirty = true;
    clearTimeout(soon);
    soon = setTimeout(() => void tick(), 250);
    // Boxes and pages coming and going, and windows shown by un-hiding them (not only by adding them).
  }).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden", "aria-hidden", "open", "aria-modal"] });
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
    // "Fill this page" pressed again, or new answers from Job Hunt: every box on the page is looked
    // at again (boxes holding something, yours included, are still left alone).
    for (const memo of pageMemo.values()) memo.handled.clear();
    lastSaid = { text: "", at: 0 };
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
