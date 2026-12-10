// Forms spread over several pages.
//
// Workday: press Apply, choose how to apply ("Use My Last Application", "Autofill with Resume"),
// wait while you sign in or create your account (it never types passwords or codes), then fill
// each page and press Save and Continue, until the page whose button would submit. There it stops.
//
// Any other company site (guided): you move through the site in the helper's Chrome; every
// time a new form page appears, it's filled. You press Next and, at the end, Submit.

import type { Page } from "playwright-core";
import type { AutofillQuestion, AutofillReport, HelperTask, RunStatus } from "../src/shared/autofill";
import { isJobBoard } from "../src/shared/core/links";
import { fillForm, refuseCookies } from "./fill";
import { pwDriver } from "./pw-driver";
import { ADDS_JS, BLOCKED, CHECK_FRAME, CLOSED, HUMAN_CHECK, isForm, NEXT_JS, SCAN_JS, START_JS, STATE_JS, WORKDAY_HOST, type FormField, type PageState } from "./scan";

/** Safety stops: never work through more pages, or press more "Apply"-type start buttons, than this in one go. */
const MAX_PAGES = 15;
const MAX_STARTS = 4;

/** One multi-page application being worked through. */
export interface Flow {
  page: Page;
  task: HelperTask;
  resumePath: string | null;
  /** Workday: press Next itself. Guided sites: you press Next. */
  autoNext: boolean;
  starts: number;
  resumeDone: boolean;
  resume?: string;
  pages: string[];
  filled: { label: string; value: string }[];
  /** What the page looked like when last handled, to notice when it changes. */
  sig: string;
  index: number;
  status: RunStatus | null;
  busy: boolean;
  /** Per page: boxes already handled and whether the resume went on, so a page is never filled twice. */
  memo?: Map<string, { handled: Set<string>; resume: boolean }>;
}

export interface Outcome {
  status: RunStatus;
  message: string;
  report: AutofillReport;
}

const state = (page: Page) => page.evaluate(STATE_JS) as Promise<PageState>;
const scan = (page: Page) => page.evaluate(SCAN_JS) as Promise<FormField[]>;


/** A short description of what the page shows now. Two different signatures mean the page changed (you signed in, or moved on). */
export function signature(s: PageState, fields: FormField[]): string {
  return [s.gate ? "gate" : "", s.step || s.heading, s.url, fields.slice(0, 6).map((f) => f.label).join("|")].join("::");
}

/** The page as it is now, cheaply: for noticing that you signed in or moved on. */
export async function look(page: Page): Promise<{ sig: string; index: number; gate: boolean }> {
  const s = await state(page);
  return { sig: signature(s, await scan(page)), index: s.index, gate: s.gate };
}

/** Wait for a Workday-style page to finish loading and draw itself. */
async function settle(page: Page) {
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
  await page.waitForFunction("!document.querySelector('[data-automation-id=loadingSpinner], [data-automation-id=wd-LoadingPanel]')", null, { timeout: 10_000 }).catch(() => {});
  await page.waitForTimeout(800);
}

/**
 * Work through the application from wherever it is now, until it needs you (sign in, a
 * question, the Submit button) or, on guided sites, until this page is filled.
 */
export async function advance(flow: Flow): Promise<Outcome> {
  const { page, task } = flow;
  // A company careers page that hands over to Workday (in this tab or a new one): from here on,
  // the helper presses Next itself.
  if (!flow.autoNext && WORKDAY_HOST.test(page.url())) flow.autoNext = true;
  let questions: AutofillQuestion[] = [];
  const notes: string[] = [];
  const out = (status: RunStatus, message: string): Outcome => {
    flow.status = status;
    return {
      status,
      message,
      report: { filled: flow.filled, questions, notes, resume: flow.resume, step: flow.pages[flow.pages.length - 1], pages: flow.pages },
    };
  };

  for (let i = 0; i < MAX_PAGES; i++) {
    await settle(page);
    // A job board (LinkedIn, Naukri…): their terms forbid automating them. Nothing there is
    // pressed or filled; you press Apply in Chrome, and the company site it opens is filled.
    if (isJobBoard(page.url())) {
      return out("waiting", `On ${new URL(page.url()).hostname.replace(/^www\./, "")}: press Apply there yourself in Chrome (job boards' rules forbid autofill on them). The company's form is filled as soon as it opens.`);
    }
    await refuseCookies(pwDriver(page, flow.resumePath));
    const s = await state(page);
    let fields = await scan(page);
    flow.sig = signature(s, fields);
    flow.index = s.index;

    if (s.gate) {
      return out(
        "waiting",
        `Sign in, or create your account, in the Chrome window. The helper never types passwords or codes; it carries on by itself once you're in. “Continue with Google / LinkedIn” is refused in the helper's Chrome (it's controlled by a program) until you've signed in to those once: stop the helper and run "npm run helper -- signin" (Google and LinkedIn) or "npm run helper -- signin ${page.url()}" (this site), sign in in the Chrome that opens, quit it (Cmd+Q), then press Autofill again.`,
      );
    }

    // Some careers sites refuse a browser that a program controls and show a block page instead
    // of the job. Say so, with what to do, rather than waiting for a form that will never come.
    if (fields.length <= 1 && CLOSED.test(`${s.heading} ${await page.title().catch(() => "")} ${((await page.evaluate("document.body ? document.body.innerText.slice(0, 2500) : ''").catch(() => "")) as string)}`)) {
      return out("error", "This job has closed: the page says it's no longer open for applications.");
    }
    if (fields.length <= 1) {
      const words = `${s.heading} ${await page.title().catch(() => "")} ${((await page.evaluate("document.body ? document.body.innerText.slice(0, 1500) : ''").catch(() => "")) as string)}`;
      const frames = page.frames().map((f) => f.url()).join(" ");
      if (HUMAN_CHECK.test(words) || CHECK_FRAME.test(frames)) {
        return out(
          "waiting",
          "The site wants a person to prove they're not a robot (a slider or a picture check). Do it yourself in the helper's Chrome; the helper never does these, and carries on by itself once the form shows. If it keeps coming back, apply to this one in your own browser.",
        );
      }
    }
    if (!fields.length && BLOCKED.test(`${s.heading} ${await page.title().catch(() => "")}`)) {
      return out(
        "waiting",
        "This site refused the helper's Chrome (it shows “Access Denied” or a robot check). Reload the page in that window; if it stays blocked, apply to this one in your own browser.",
      );
    }

    // My Experience with every section empty is still a page to fill: its Add buttons open entries.
    if (!isForm(fields) && !(flow.autoNext && ((await page.evaluate(ADDS_JS)) as string[]).length)) {
      // The job's own page: press its Apply. On Workday at any point (its start screens); on other
      // sites only before any form page was filled, so an "Apply" that would send the
      // application at the end is never pressed.
      if ((flow.autoNext || !flow.pages.length) && flow.starts < MAX_STARTS) {
        const start = (await page.evaluate(`${START_JS}(${flow.resumePath ? "true" : "false"})`)) as string;
        if (start) {
          flow.starts++;
          const button = page.locator("[data-jh-start]").first();
          await button.click({ timeout: 8000 }).catch(async () => {
            // Something still covers it (a banner, a chat box): follow its link, or press it from inside the page.
            const href = await button.evaluate((e) => (e instanceof HTMLAnchorElement ? e.href : "")).catch(() => "");
            if (/^https?:\/\//i.test(href)) await page.goto(href, { waitUntil: "domcontentloaded", timeout: 60_000 });
            else await button.evaluate((e) => (e as HTMLElement).click());
          });
          await page.waitForTimeout(2500);
          // It opened the form in a new tab: the helper follows it there (index.ts, followTabs).
          if (flow.page !== page) return out("waiting", `Pressed “${start}”: the form opened in a new tab. Filling it as soon as it appears.`);
          continue;
        }
      }
      const next = (await page.evaluate(NEXT_JS)) as { kind: string; text: string };
      if (next.kind === "submit" && flow.pages.length) {
        return out("review", `All pages are filled. Check everything in Chrome (Back takes you through the pages), then press ${next.text || "Submit"} yourself.`);
      }
      // Where it's waiting, so a stuck run can be told apart from one waiting for you.
      const where = `(Now on ${s.url.replace(/^https?:\/\//, "").slice(0, 90)}${s.heading ? `, “${s.heading}”` : ""}; ${fields.length} box${fields.length === 1 ? "" : "es"} seen.)`;
      return out(
        "waiting",
        flow.autoNext
          ? `Waiting for the application form in Chrome. If it's stuck, press Apply there; it carries on by itself. ${where}`
          : `In Chrome, press Apply on the company's page (and sign in if it asks). Each form page is filled as soon as it appears. ${where}`,
      );
    }

    const step = s.step || s.heading || `Page ${flow.pages.length + 1}`;
    const firstVisit = !flow.pages.includes(step);
    if (firstVisit) flow.pages.push(step);
    flow.memo ??= new Map();
    const key = `${s.url}::${step}`;
    const memo = flow.memo.get(key) ?? { handled: new Set<string>(), resume: false };
    flow.memo.set(key, memo);
    const result = await fillForm(pwDriver(page, flow.resumePath), task, {
      multipage: true,
      resumeDone: flow.resumeDone,
      firstVisit,
      handled: memo.handled,
      resumeHere: memo.resume,
      noUpload: !!process.env.HELPER_NO_UPLOAD,
      workday: WORKDAY_HOST.test(page.url()),
    });
    if (result.uploaded) {
      memo.resume = true;
      flow.resumeDone = true;
      flow.resume ??= result.report.resume;
    }
    const fresh = new Set((result.report.filled ?? []).map((x) => x.label));
    flow.filled = [...flow.filled.filter((x) => !fresh.has(x.label)), ...(result.report.filled ?? [])];
    questions = result.report.questions ?? [];
    notes.push(...(result.report.notes ?? []));
    fields = await scan(page);
    flow.sig = signature(await state(page), fields);

    if (result.blocking > 0) {
      return out("needs_you", `Stopped on “${step}”: ${result.blocking} required question${result.blocking === 1 ? "" : "s"} need${result.blocking === 1 ? "s" : ""} you.`);
    }
    if (result.yoursInChrome > 0 && flow.autoNext) {
      // Workday won't move on without these; better to say so than press Next into an error.
      return out("needs_you", `Stopped on “${step}”: do the item${result.yoursInChrome === 1 ? "" : "s"} below in Chrome, then press Save and Continue there (or Carry on here).`);
    }

    const next = (await page.evaluate(NEXT_JS)) as { kind: string; text: string; disabled?: boolean };
    // Things only you can do on this page (a password to choose, a consent box): say so first.
    const yours = result.yoursInChrome > 0 ? `First do the item${result.yoursInChrome === 1 ? "" : "s"} listed below in Chrome. ` : "";
    if (next.kind === "submit") {
      return out("review", `${yours}Everything else is filled. Check it in Chrome, then press ${next.text || "Submit"} yourself.`);
    }
    if (!flow.autoNext) {
      return out("waiting", `${yours}Filled “${step}”. Check it and press ${next.text || "Next"} in Chrome; the next page fills itself. Press Submit yourself at the end.`);
    }
    if (next.kind === "none") {
      return out("waiting", `Couldn't find a Next button on “${step}”. Move on in Chrome and it carries on.`);
    }
    if (next.disabled) {
      await page.waitForSelector("[data-jh-next]:not([disabled]):not([aria-disabled=true])", { timeout: 15_000 }).catch(() => {});
    }

    // Press Next and wait for the page to change, or for the form to say what's wrong.
    const before = flow.sig;
    await page.locator("[data-jh-next]").first().click();
    let moved = false;
    let errors: string[] = [];
    for (let t = 0; t < 40; t++) {
      await page.waitForTimeout(500);
      const now = await state(page);
      if (signature(now, await scan(page)) !== before) {
        moved = true;
        break;
      }
      errors = now.errors;
      if (errors.length && t > 4) break;
    }
    if (!moved) {
      notes.push(...errors.map((e) => `The form says: ${e}`));
      return out("needs_you", `Couldn't leave “${step}”. Fix what the form points out in Chrome, then press Next there (or Carry on here).`);
    }
  }
  return out("waiting", "Stopped after many pages. Have a look at the form in Chrome.");
}
