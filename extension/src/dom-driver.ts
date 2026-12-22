// The extension's Driver (helper/driver.ts): works from inside the page, in your own Chrome.
//
// Forms are React, Vue or web components that keep their own copy of each value, so setting
// `input.value` alone isn't seen. Values go in through the browser's own value setter, followed by
// the events a person's typing makes (input, change), and clicks are the full pointer sequence
// (down, up, click) that dropdowns listen for.

import type { Driver, Key } from "../../helper/driver";
import type { EntryKind, FormField, SrState } from "../../helper/scan";
import * as pages from "./page-scripts.gen";

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** The first element matching `sel`, looking inside open shadow roots too. */
export function deepQuery(sel: string, root: Document | ShadowRoot = document): HTMLElement | null {
  const own = root.querySelector<HTMLElement>(sel);
  if (own) return own;
  for (const e of root.querySelectorAll("*")) {
    if (e.shadowRoot) {
      const found = deepQuery(sel, e.shadowRoot);
      if (found) return found;
    }
  }
  return null;
}

/** What has focus, inside shadow roots too. */
function focused(): HTMLElement | null {
  let a = document.activeElement as HTMLElement | null;
  while (a?.shadowRoot?.activeElement) a = a.shadowRoot.activeElement as HTMLElement;
  return a;
}

const visible = (e: HTMLElement) => {
  const r = e.getBoundingClientRect();
  return r.width > 0 || r.height > 0;
};

/** Wait for an element to be there and visible. */
async function find(sel: string, timeoutMs = 4000): Promise<HTMLElement> {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const e = deepQuery(sel);
    if (e && (visible(e) || e instanceof HTMLInputElement)) return e;
    if (Date.now() > until) throw new Error(`nothing to click at ${sel}`);
    await sleep(150);
  }
}

/** Set a box's value the way the browser does, so the page's framework sees it. */
function setValue(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(el, value);
}

const fire = (el: Element, type: string, init: EventInit = {}) => el.dispatchEvent(new Event(type, { bubbles: true, composed: true, ...init }));

/** A person's click: pointer and mouse down and up at its middle, then click. */
function press(el: HTMLElement) {
  el.scrollIntoView({ block: "center", inline: "nearest" });
  const r = el.getBoundingClientRect();
  const at = { bubbles: true, composed: true, cancelable: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, button: 0 };
  el.dispatchEvent(new PointerEvent("pointerover", at));
  el.dispatchEvent(new MouseEvent("mouseover", at));
  el.dispatchEvent(new PointerEvent("pointerdown", { ...at, pointerType: "mouse", isPrimary: true }));
  el.dispatchEvent(new MouseEvent("mousedown", { ...at, buttons: 1 }));
  if (typeof el.focus === "function") el.focus({ preventScroll: true });
  el.dispatchEvent(new PointerEvent("pointerup", { ...at, pointerType: "mouse", isPrimary: true }));
  el.dispatchEvent(new MouseEvent("mouseup", at));
  el.dispatchEvent(new MouseEvent("click", { ...at, detail: 1 }));
}

const KEYS: Record<string, { key: string; code: string; keyCode: number }> = {
  Escape: { key: "Escape", code: "Escape", keyCode: 27 },
  Enter: { key: "Enter", code: "Enter", keyCode: 13 },
  Tab: { key: "Tab", code: "Tab", keyCode: 9 },
};

function keyEvent(el: Element, type: "keydown" | "keyup" | "keypress", key: string) {
  const k = KEYS[key] ?? { key, code: /^[a-z]$/i.test(key) ? `Key${key.toUpperCase()}` : /^\d$/.test(key) ? `Digit${key}` : "", keyCode: key.toUpperCase().charCodeAt(0) };
  el.dispatchEvent(new KeyboardEvent(type, { ...k, which: k.keyCode, bubbles: true, composed: true, cancelable: true }));
}

/** Type one character into a box: key down, the value grows, input, key up. */
function typeChar(el: HTMLInputElement | HTMLTextAreaElement, ch: string) {
  keyEvent(el, "keydown", ch);
  keyEvent(el, "keypress", ch);
  setValue(el, el.value + ch);
  el.dispatchEvent(new InputEvent("input", { bubbles: true, composed: true, data: ch, inputType: "insertText" }));
  keyEvent(el, "keyup", ch);
}

const isBox = (e: Element | null): e is HTMLInputElement | HTMLTextAreaElement => e instanceof HTMLInputElement || e instanceof HTMLTextAreaElement;

/**
 * `resume` loads the run's resume PDF (from the background worker) the first time it's attached.
 */
export function domDriver(resumeName: string | null, resume: () => Promise<File>): Driver {
  return {
    resumeName,
    scan: async () => pages.scan() as FormField[],
    adds: async () => pages.adds() as EntryKind[],
    options: async (id) => pages.options(id) as string[],
    cookies: async () => pages.cookies() as string,
    staleResume: async () => pages.staleResume(resumeName ?? "") as string,
    smartRecruiters: async () => pages.sr() as SrState | null,
    secrets: async () =>
      [...document.querySelectorAll<HTMLInputElement>("input[type=password], input[autocomplete=one-time-code]")]
        .filter((e) => (e.offsetWidth || e.offsetHeight) && !e.value)
        .map((e) => {
          const l = (e.id && document.querySelector(`label[for="${CSS.escape(e.id)}"]`)) || e.closest("label");
          return ((l as HTMLElement | null)?.innerText || e.getAttribute("aria-label") || e.placeholder || "Password").replace(/[\s*✱:]+$/g, "").replace(/\s+/g, " ").trim().slice(0, 80);
        }),
    wait: sleep,
    click: async (sel, timeoutMs = 4000) => {
      press(await find(sel, timeoutMs));
      await sleep(80);
    },
    innerClick: async (sel) => {
      (await find(sel, 3000)).click();
      await sleep(80);
    },
    fill: async (sel, text) => {
      const el = await find(sel);
      if (!isBox(el)) throw new Error("not a text box");
      el.focus({ preventScroll: false });
      setValue(el, text);
      el.dispatchEvent(new InputEvent("input", { bubbles: true, composed: true, data: text, inputType: "insertText" }));
      fire(el, "change");
      // Many forms check and keep a value when you leave the box.
      el.blur();
      fire(el, "focusout");
    },
    typeInto: async (sel, text) => {
      const el = await find(sel);
      if (!isBox(el)) throw new Error("not a text box");
      el.focus();
      for (const ch of text) {
        typeChar(el, ch);
        await sleep(30);
      }
    },
    selectOption: async (sel, label) => {
      const el = await find(sel);
      if (!(el instanceof HTMLSelectElement)) throw new Error("not a list");
      const opt = [...el.options].find((o) => o.text.replace(/\s+/g, " ").trim() === label);
      if (!opt) throw new Error(`no option ${label}`);
      el.focus();
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set?.call(el, opt.value);
      fire(el, "input");
      fire(el, "change");
      el.blur();
    },
    check: async (sel) => {
      const el = await find(sel);
      if (el instanceof HTMLInputElement && el.checked && el.type === "radio") return;
      // The input's own click (it toggles and fires the events the page listens for); its label
      // when it's hidden behind a styled one and the click didn't take.
      const before = el instanceof HTMLInputElement ? el.checked : null;
      el.click();
      await sleep(60);
      if (el instanceof HTMLInputElement && el.checked === before) {
        const label = (el.id && (el.getRootNode() as Document | ShadowRoot).querySelector<HTMLElement>(`label[for="${CSS.escape(el.id)}"]`)) || el.closest("label");
        if (label) press(label);
      }
    },
    focus: async (sel) => {
      (await find(sel)).focus();
    },
    value: async (sel) => {
      const el = deepQuery(sel);
      return isBox(el) ? el.value : "";
    },
    typable: async (sel) => isBox(deepQuery(sel)),
    attachResume: async (sel) => {
      const el = deepQuery(sel);
      if (!(el instanceof HTMLInputElement) || el.type !== "file") throw new Error("not a file box");
      const dt = new DataTransfer();
      dt.items.add(await resume());
      el.files = dt.files;
      fire(el, "input");
      fire(el, "change");
    },
    key: async (key: Key) => {
      const el = focused() ?? document.body;
      if (key === "SelectAll") {
        if (isBox(el)) el.select();
        return;
      }
      keyEvent(el, "keydown", key);
      keyEvent(el, "keyup", key);
      // A synthetic Tab doesn't move focus: leave the box the way Tab would.
      if (key === "Tab" && el !== document.body) {
        el.blur();
        fire(el, "focusout");
      }
      await sleep(50);
    },
    type: async (text) => {
      const el = focused();
      if (!isBox(el)) return;
      // Typing replaces a selection, as it does for a person.
      if (el.selectionStart !== null && el.selectionEnd !== null && el.selectionEnd > el.selectionStart) setValue(el, "");
      for (const ch of text) {
        typeChar(el, ch);
        await sleep(40);
      }
    },
  };
}
