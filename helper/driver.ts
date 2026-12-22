// What the form filler (fill.ts) needs from a browser, so one filler serves two:
//   - the laptop helper, which drives its own Chrome with Playwright (pw-driver.ts)
//   - the Chrome extension, which runs inside the page in your own Chrome (extension/src/dom-driver.ts)
//
// Elements are named by CSS selectors on the marks the form reader puts on them (data-jh="f3",
// data-jh-pick="2"…). Both drivers look inside shadow roots too (SmartRecruiters' web components).
// No Playwright and no Node here: the extension bundles this file.

import type { EntryKind, FormField, SrState } from "./scan";

/** A key the filler presses: closing a list, searching, moving on from a box, selecting a box's text. */
export type Key = "Escape" | "Enter" | "Tab" | "SelectAll";

export interface Driver {
  /** The resume file this run attaches ("Resume.pdf"), or null when there's none. */
  readonly resumeName: string | null;

  /** The form reader (scan.ts SCAN_JS): every question on the page. */
  scan(): Promise<FormField[]>;
  /** Workday's Add buttons (ADDS_JS), marked data-jh-add. */
  adds(): Promise<EntryKind[]>;
  /** An open dropdown's choices for field `id` (OPTIONS_JS), marked data-jh-pick. */
  options(id: string): Promise<string[]>;
  /** A cookie banner's refuse button (COOKIES_JS), marked data-jh-cookies; "" when there's none. */
  cookies(): Promise<string>;
  /** An older resume the site attached by itself (STALE_RESUME_JS), its remove button marked data-jh-unresume; "" when there's none. */
  staleResume(): Promise<string>;
  /** SmartRecruiters' Experience and Education sections (SR_JS), with their buttons marked; null on other sites. */
  smartRecruiters(): Promise<SrState | null>;
  /** The names of empty password and one-time-code boxes (never filled: they're yours). */
  secrets(): Promise<string[]>;

  wait(ms: number): Promise<void>;
  /** Click like a person would. Throws when it can't (covered, gone). */
  click(sel: string, timeoutMs?: number): Promise<void>;
  /** Press it from inside the page (element.click()), for elements a pointer click can't confirm. */
  innerClick(sel: string): Promise<void>;
  /** Replace a box's text. */
  fill(sel: string, text: string): Promise<void>;
  /** Type into a box key by key (search boxes that react to each key). */
  typeInto(sel: string, text: string): Promise<void>;
  /** Choose a <select>'s option by its text. */
  selectOption(sel: string, label: string): Promise<void>;
  /** Tick a radio button or checkbox, through its label when the input itself is hidden. */
  check(sel: string): Promise<void>;
  focus(sel: string): Promise<void>;
  /** A box's current text ("" when it can't be read). */
  value(sel: string): Promise<string>;
  /** Whether it takes typing (an input or text area), rather than being a button. */
  typable(sel: string): Promise<boolean>;
  /** Put this run's resume in a file box. */
  attachResume(sel: string): Promise<void>;
  /** Press a key in whatever has focus. */
  key(key: Key): Promise<void>;
  /** Type into whatever has focus. */
  type(text: string): Promise<void>;
}

/** The selector for a field the reader marked. */
export const fieldSel = (f: FormField) => `[data-jh="${f.id}"]`;
