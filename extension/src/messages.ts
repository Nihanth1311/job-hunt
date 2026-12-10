// What the extension's parts say to each other: the page script (content.ts) in each tab, and the
// background worker (background.ts) that talks to your Job Hunt site.

import type { AutofillReport, HelperTask, RunStatus } from "@/shared/autofill";

/** One application being filled, kept by the background worker while Chrome is open. */
export interface RunState {
  runId: string;
  /** The tab it's in (it moves to a new tab when the careers page opens the form in one). */
  tabId: number;
  /** The tab it moved from, to go back to if the new one is closed before any page was filled. */
  prevTabId?: number;
  task: HelperTask;
  /** The steps filled so far ("My Information", "Page 2"…). */
  pages: string[];
  filled: { label: string; value: string }[];
  /** The resume went onto an earlier page. */
  resumeDone: boolean;
  resume?: string;
  /** Apply-type buttons pressed on job pages (a safety limit). */
  starts: number;
  status: RunStatus | null;
}

export interface Settings {
  /** Your Job Hunt address, e.g. https://job-hunt-xwy9.onrender.com */
  site: string;
  /** This browser's helper token (jhh_…), from Settings → Laptop helper. */
  token: string;
  /** Whose account it is, from the site. */
  account?: string;
  /** Press Next / Continue / Save and Continue after filling a page. Never Submit. */
  autoNext: boolean;
}

export type ToBackground =
  | { type: "hello" }
  | { type: "save"; runId: string; patch: Partial<RunState> }
  | { type: "report"; runId: string; status: RunStatus; message: string; report: AutofillReport }
  | { type: "resume"; runId: string }
  | { type: "poll" }
  | { type: "link"; site: string; token: string }
  | { type: "unlink" }
  | { type: "settings" }
  | { type: "autoNext"; on: boolean }
  | { type: "fillTab"; tabId: number }
  | { type: "learn"; runId: string; answers: { label: string; value: string }[] };

export interface Hello {
  run: RunState | null;
  autoNext: boolean;
  /** This tab is your Job Hunt site: watch for Autofill presses. */
  jobHunt: boolean;
}

export type ToTab =
  | { type: "task"; run: RunState }
  /** The run moved to a new tab (the careers page opened the form in one): this tab lets it go. */
  | { type: "released"; runId: string };

/** The site's answer to a report: the run's status now, "gone" when the site no longer has it, or an error (try again later). */
export type ReportAnswer = { status: RunStatus | "gone" } | { error: string };

/** "Linked to …" status for the popup. */
export interface PopupState {
  settings: Settings | null;
  runs: { runId: string; title: string; company: string; status: RunStatus | null; tabId: number }[];
  error?: string;
}
