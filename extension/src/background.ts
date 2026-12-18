/// <reference types="chrome" />
// The extension's background worker: the one part that talks to your Job Hunt site.
//
// When you press Autofill on a job in Job Hunt, the site queues a run (the same runs the laptop
// helper uses). This worker picks it up from /api/helper/next, opens the job in a new tab in your
// Chrome, and keeps the run's state while the page script (content.ts) fills the form. Reports go
// back through it to /api/helper/runs/<id>, so the job page shows what was filled.
//
// It only asks the site for work while that can matter: a Job Hunt tab is open, a form is in
// progress, or you pressed Autofill in the last few minutes. Otherwise a free server and database
// would never get to sleep.

import type { AutofillReport, HelperTask, RunStatus } from "@/shared/autofill";
import type { Hello, PopupState, ReportAnswer, RunState, Settings, ToBackground, ToTab } from "./messages";

const POLL = "poll";
const AWAKE_MS = 10 * 60_000;

// ---------- Stored state ----------

async function getSettings(): Promise<Settings | null> {
  const { settings } = await chrome.storage.local.get("settings");
  return (settings as Settings | undefined) ?? null;
}

/**
 * Runs live in local storage, so reloading the extension (after an update) doesn't forget the
 * application you're in the middle of. Tab ids change when Chrome restarts, so they're cleared then.
 */
async function getRuns(): Promise<Record<string, RunState>> {
  const { runs } = await chrome.storage.local.get("runs");
  return (runs as Record<string, RunState> | undefined) ?? {};
}

// One change at a time, so two messages arriving together can't overwrite each other's update.
let queue: Promise<unknown> = Promise.resolve();
function changeRuns<T>(fn: (runs: Record<string, RunState>) => T | Promise<T>): Promise<T> {
  const next = queue.then(async () => {
    const runs = await getRuns();
    const out = await fn(runs);
    await chrome.storage.local.set({ runs });
    return out;
  });
  queue = next.catch(() => {});
  return next;
}

const runOfTab = async (tabId: number | undefined) => Object.values(await getRuns()).find((r) => r.tabId === tabId) ?? null;

// ---------- The site ----------

class Unlinked extends Error {}

async function call(path: string, init: RequestInit = {}, timeoutMs = 30_000, s?: Settings | null): Promise<Response> {
  const settings = s ?? (await getSettings());
  if (!settings) throw new Unlinked("Not linked to Job Hunt yet.");
  const res = await fetch(new URL(path, settings.site), {
    ...init,
    headers: { ...init.headers, authorization: `Bearer ${settings.token}` },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (res.status === 401) throw new Unlinked("This browser isn't linked to your account any more. Link it again from the extension's menu.");
  return res;
}

async function report(runId: string, status: RunStatus, message: string, rep: AutofillReport = {}): Promise<RunStatus | null> {
  const res = await call(`/api/helper/runs/${encodeURIComponent(runId)}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ status, message, report: rep }),
  });
  if (res.status === 404) {
    await forget(runId, false);
    return null;
  }
  if (!res.ok) throw new Error(`the site answered ${res.status}`);
  const now = ((await res.json()) as { status: RunStatus }).status;
  await changeRuns((runs) => {
    if (runs[runId]) runs[runId].status = now;
  });
  if (now === "cancelled") await forget(runId, true);
  return now;
}

async function shouldPoll(s: Settings): Promise<boolean> {
  if (Object.keys(await getRuns()).length) return true;
  const { lastPing } = await chrome.storage.session.get("lastPing");
  if (Date.now() - ((lastPing as number | undefined) ?? 0) < AWAKE_MS) return true;
  return (await chrome.tabs.query({ url: `${new URL(s.site).origin}/*` })).length > 0;
}

let polling = false;
async function poll() {
  const s = await getSettings();
  if (!s || polling || !(await shouldPoll(s))) return;
  polling = true;
  try {
    const res = await call("/api/helper/next");
    if (res.status === 204 || !res.ok) return;
    const body = (await res.json()) as { task: HelperTask | null; cancel?: string[] };
    for (const id of body.cancel ?? []) await forget(id, true);
    if (body.task) await take(body.task);
  } catch (e) {
    if (e instanceof Unlinked) await chrome.storage.local.set({ lastError: e.message });
  } finally {
    polling = false;
  }
}

/** Ask again a few times soon (you just pressed Autofill in Job Hunt). */
function pollSoon() {
  void chrome.storage.session.set({ lastPing: Date.now() });
  // Soon and often at first (Job Hunt needs a moment to queue it), then less.
  for (const ms of [600, 1200, 1900, 2700, 3600, 5000, 7000, 10000, 15000, 25000]) setTimeout(() => void poll(), ms);
}

/** A run to work on: a new one gets its own tab; answers for an open one go to its tab. */
async function take(task: HelperTask) {
  const open = (await getRuns())[task.runId];
  if (open && (await chrome.tabs.get(open.tabId).catch(() => null))) {
    const run = await changeRuns((runs) => {
      runs[task.runId].task = task;
      return runs[task.runId];
    });
    await chrome.tabs.update(open.tabId, { active: true });
    await chrome.tabs.sendMessage(open.tabId, { type: "task", run } satisfies ToTab).catch(() => {});
    return;
  }
  // Only ever a web page: never a file on this computer or a script address.
  if (!/^https?:\/\//i.test(task.applyUrl)) {
    await report(task.runId, "error", "The form's address isn't a web page.");
    return;
  }
  // You pressed "Fill this page" on a form already open: this run fills that tab.
  const { adopt } = await chrome.storage.session.get("adopt");
  const a = adopt as { tabId: number; at: number } | undefined;
  const there = a && Date.now() - a.at < 5 * 60_000 ? await chrome.tabs.get(a.tabId).catch(() => null) : null;
  if (there?.id !== undefined) {
    await chrome.storage.session.remove("adopt");
    const run = await changeRuns((runs) => {
      runs[task.runId] = { runId: task.runId, tabId: there.id!, task, pages: [], filled: [], resumeDone: false, starts: MAX_STARTS_HERE, status: null };
      return runs[task.runId];
    });
    await report(task.runId, "waiting", "Filling the form already open in your Chrome.");
    await inject(there.id);
    await chrome.tabs.sendMessage(there.id, { type: "task", run } satisfies ToTab).catch(() => {});
    return;
  }
  const tab = await chrome.tabs.create({ url: task.applyUrl, active: true });
  await changeRuns((runs) => {
    runs[task.runId] = { runId: task.runId, tabId: tab.id!, task, pages: [], filled: [], resumeDone: false, starts: 0, status: null };
  });
  await report(task.runId, "waiting", "Opened the job in a new tab in your Chrome. The form is filled as soon as it shows.");
}

/** An adopted form is past its job page: never press an Apply-type button there. */
const MAX_STARTS_HERE = 99;

/**
 * Start the page script in a tab where it isn't running (yet): a tab opened before the extension
 * was installed or reloaded. The page script ignores a second start.
 */
async function inject(tabId: number) {
  await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, files: ["content.js"] }).catch(() => {});
}

/**
 * "Fill this page" in the menu. A tab with a run: fill it now. Otherwise the next Autofill (or
 * Carry on) you press in Job Hunt fills this tab instead of opening a new one.
 */
async function fillTab(tabId: number): Promise<string> {
  const run = await runOfTab(tabId);
  if (run) {
    await inject(tabId);
    await chrome.tabs.sendMessage(tabId, { type: "task", run } satisfies ToTab).catch(() => {});
    return "Filling this page.";
  }
  // No autofill for this tab yet: Job Hunt finds the job this page belongs to (or adds it), picks
  // its resume and starts one, which fills this tab.
  await chrome.storage.session.set({ adopt: { tabId, at: Date.now() } });
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  const res = await call(
    "/api/helper/fill-page",
    { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ url: tab?.url ?? "", title: tab?.title ?? "" }) },
    120_000,
  ).catch((e: unknown) => (e instanceof Unlinked ? e : null));
  if (res instanceof Unlinked) return res.message;
  const out = res ? ((await res.json().catch(() => null)) as { added?: boolean; error?: string } | null) : null;
  if (!res || !out) return "Couldn't reach Job Hunt (a sleeping server can take a minute). Try again shortly.";
  if (out.error || !res.ok) {
    await chrome.storage.session.remove("adopt");
    return out.error ?? `Job Hunt answered ${res.status}.`;
  }
  pollSoon();
  return out.added ? "Added this job to Job Hunt and started filling this page." : "Filling this page for its job in Job Hunt.";
}

/** Stop tracking a run; close its tab when it was cancelled on the site. */
async function forget(runId: string, closeTab: boolean) {
  const run = await changeRuns((runs) => {
    const r = runs[runId];
    delete runs[runId];
    return r;
  });
  await chrome.storage.session.remove(`resume:${runId}`);
  if (run && closeTab) await chrome.tabs.remove(run.tabId).catch(() => {});
}

/** This run's resume PDF, as base64 (downloaded once per run). */
async function resumeOf(runId: string): Promise<{ name: string; base64: string } | { error: string }> {
  const run = (await getRuns())[runId];
  if (!run?.task.resume) return { error: "No resume chosen for this form." };
  const key = `resume:${runId}`;
  const cached = (await chrome.storage.session.get(key))[key] as string | undefined;
  if (cached) return { name: run.task.resume.fileName, base64: cached };
  const res = await call(`/api/helper/runs/${encodeURIComponent(runId)}/resume`, {}, 120_000);
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    return { error: body.error ?? `Couldn't download the resume (${res.status}).` };
  }
  const bytes = new Uint8Array(await res.arrayBuffer());
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  const base64 = btoa(bin);
  await chrome.storage.session.set({ [key]: base64 });
  return { name: run.task.resume.fileName, base64 };
}

// ---------- Linking ----------

/** https only (your answers and resume travel over it); plain http just for this computer. */
function safeSite(site: string): boolean {
  try {
    const u = new URL(site);
    return u.protocol === "https:" || (u.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname));
  } catch {
    return false;
  }
}

async function link(site: string, token: string): Promise<PopupState> {
  site = site.trim().replace(/\/+$/, "");
  token = token.trim();
  if (!safeSite(site)) return { ...(await popupState()), error: "The site address must start with https://" };
  if (!token.startsWith("jhh_")) return { ...(await popupState()), error: "That isn't a helper token (it starts with jhh_)." };
  const trial: Settings = { site, token, autoNext: (await getSettings())?.autoNext ?? true };
  try {
    // A free server may be asleep: give it time to wake.
    const res = await call("/api/helper/next?first=1", {}, 90_000, trial);
    if (!res.ok) throw new Error(`the site answered ${res.status}`);
    const body = (await res.json()) as { account: string; task: HelperTask | null; cancel?: string[] };
    await chrome.storage.local.set({ settings: { ...trial, account: body.account } satisfies Settings, lastError: "" });
    if (body.task) await take(body.task);
  } catch (e) {
    return { ...(await popupState()), error: e instanceof Error ? e.message : String(e) };
  }
  return popupState();
}

async function popupState(): Promise<PopupState> {
  const { lastError } = await chrome.storage.local.get("lastError");
  return {
    settings: await getSettings(),
    runs: Object.values(await getRuns()).map((r) => ({ runId: r.runId, title: r.task.job.title, company: r.task.job.company, status: r.status, tabId: r.tabId })),
    error: (lastError as string | undefined) || undefined,
  };
}

// ---------- Messages from tabs and the popup ----------

async function onMessage(msg: ToBackground, sender: chrome.runtime.MessageSender): Promise<unknown> {
  switch (msg.type) {
    case "hello": {
      const s = await getSettings();
      let jobHunt = false;
      try {
        jobHunt = !!s && !!sender.url && new URL(sender.url).origin === new URL(s.site).origin;
      } catch {}
      return { run: await runOfTab(sender.tab?.id), autoNext: s?.autoNext ?? true, jobHunt } satisfies Hello;
    }
    case "save":
      return changeRuns((runs) => {
        if (runs[msg.runId]) Object.assign(runs[msg.runId], msg.patch);
      });
    case "report": {
      // A failed request is an error to retry, not a cancelled run: the page keeps going.
      const answer: ReportAnswer = await report(msg.runId, msg.status, msg.message, msg.report).then(
        (status) => ({ status: status ?? "gone" }),
        (e) => ({ error: e instanceof Error ? e.message : String(e) }),
      );
      return answer;
    }
    case "resume":
      return resumeOf(msg.runId).catch((e) => ({ error: e instanceof Error ? e.message : String(e) }));
    case "poll":
      pollSoon();
      return null;
    case "link":
      return link(msg.site, msg.token);
    case "unlink":
      await chrome.storage.local.remove(["settings", "lastError"]);
      return popupState();
    case "settings":
      return popupState();
    case "learn": {
      // Answers you gave on the form (questions left for you, answers you corrected): remembered for next time.
      const res = await call(`/api/helper/runs/${encodeURIComponent(msg.runId)}/learn`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ answers: msg.answers }),
      }).catch(() => null);
      const saved = res?.ok ? ((await res.json().catch(() => ({}))) as { saved?: unknown }).saved : null;
      return { saved: Array.isArray(saved) ? saved : [] };
    }
    case "fillTab":
      return { message: await fillTab(msg.tabId) };
    case "autoNext": {
      const s = await getSettings();
      if (s) await chrome.storage.local.set({ settings: { ...s, autoNext: msg.on } });
      return popupState();
    }
  }
}

chrome.runtime.onMessage.addListener((msg: ToBackground, sender, sendResponse) => {
  onMessage(msg, sender).then(sendResponse, (e) => sendResponse({ error: e instanceof Error ? e.message : String(e) }));
  return true; // answering later
});

// A careers page that opens the form in a new tab (SAP's Apply opens SmartRecruiters): the run
// moves with it. Only before any page was filled, so a privacy-policy link opened from the form
// itself doesn't carry the application away.
chrome.tabs.onCreated.addListener((tab) => {
  if (tab.openerTabId === undefined || tab.id === undefined) return;
  void changeRuns((runs) => {
    const run = Object.values(runs).find((r) => r.tabId === tab.openerTabId);
    if (run && !run.pages.length) {
      run.prevTabId = run.tabId;
      run.tabId = tab.id!;
      run.starts = 0;
      return run.runId;
    }
    return null;
  }).then((moved) => {
    if (moved) void chrome.tabs.sendMessage(tab.openerTabId!, { type: "released", runId: moved } satisfies ToTab).catch(() => {});
  });
});

chrome.tabs.onRemoved.addListener((tabId) => {
  void (async () => {
    const run = await runOfTab(tabId);
    if (!run || run.status === "submitted") return;
    // A tab opened from the job page (a link, not the form) and closed before anything was
    // filled: the run goes back to the job page.
    const back = !run.pages.length && run.prevTabId !== undefined ? await chrome.tabs.get(run.prevTabId).catch(() => null) : null;
    if (back?.id !== undefined) {
      const moved = await changeRuns((runs) => {
        const r = runs[run.runId];
        if (!r) return null;
        r.tabId = back.id!;
        delete r.prevTabId;
        return r;
      });
      if (moved) await chrome.tabs.sendMessage(back.id, { type: "task", run: moved } satisfies ToTab).catch(() => {});
      return;
    }
    await forget(run.runId, false);
    await report(run.runId, "error", "The form's tab was closed before it was submitted. Press Autofill to open it again.").catch(() => {});
  })();
});

chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === POLL) void poll();
});
const startPolling = () => void chrome.alarms.create(POLL, { periodInMinutes: 0.5 });
chrome.runtime.onInstalled.addListener(() => {
  startPolling();
  // Installed or reloaded: Chrome doesn't restart the page script in tabs already open, so
  // start it again where an application is in progress.
  void getRuns().then(async (runs) => {
    for (const r of Object.values(runs)) if (await chrome.tabs.get(r.tabId).catch(() => null)) await inject(r.tabId);
  });
});
chrome.runtime.onStartup.addListener(() => {
  startPolling();
  // A new Chrome session: its tabs have new ids, so no run points at a real tab any more.
  void chrome.storage.local.remove("runs");
});
