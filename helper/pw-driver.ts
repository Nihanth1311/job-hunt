// The laptop helper's Driver (driver.ts): Playwright, in the helper's own Chrome. Playwright's
// CSS selectors already look inside open shadow roots.

import type { Page } from "playwright-core";
import type { Driver, Key } from "./driver";
import { ADDS_JS, COOKIES_JS, OPTIONS_JS, SCAN_JS, SR_JS, STALE_RESUME_JS, type EntryKind, type FormField, type SrState } from "./scan";

/** Wait until the form has drawn itself (these are React pages). */
export async function waitForForm(page: Page): Promise<boolean> {
  try {
    await page.waitForSelector("input:not([type=hidden]), textarea", { timeout: 30_000 });
  } catch {
    return false;
  }
  await page.waitForTimeout(1500);
  return true;
}

const KEYS: Record<Key, string> = { Escape: "Escape", Enter: "Enter", Tab: "Tab", SelectAll: "ControlOrMeta+a" };

export function pwDriver(page: Page, resumePath: string | null): Driver {
  const at = (sel: string) => page.locator(sel).first();
  return {
    resumeName: resumePath ? (resumePath.split("/").pop() ?? "resume.pdf") : null,
    scan: () => page.evaluate(SCAN_JS) as Promise<FormField[]>,
    adds: () => page.evaluate(ADDS_JS) as Promise<EntryKind[]>,
    options: (id) => page.evaluate(`${OPTIONS_JS}(${JSON.stringify(id)})`) as Promise<string[]>,
    cookies: () => page.evaluate(COOKIES_JS).catch(() => "") as Promise<string>,
    staleResume: () => page.evaluate(`${STALE_RESUME_JS}(${JSON.stringify(resumePath ? (resumePath.split("/").pop() ?? "") : "")})`).catch(() => "") as Promise<string>,
    smartRecruiters: () => page.evaluate(SR_JS) as Promise<SrState | null>,
    secrets: () =>
      page
        .evaluate(() =>
          [...document.querySelectorAll<HTMLInputElement>("input[type=password], input[autocomplete=one-time-code]")]
            .filter((e) => (e.offsetWidth || e.offsetHeight) && !e.value)
            .map((e) => {
              const l = (e.id && document.querySelector(`label[for="${CSS.escape(e.id)}"]`)) || e.closest("label");
              return ((l as HTMLElement | null)?.innerText || e.getAttribute("aria-label") || e.placeholder || "Password").replace(/[\s*✱:]+$/g, "").replace(/\s+/g, " ").trim().slice(0, 80);
            }),
        )
        .catch(() => []),
    wait: (ms) => page.waitForTimeout(ms),
    click: async (sel, timeoutMs = 4000) => {
      await at(sel).click({ timeout: timeoutMs });
    },
    innerClick: async (sel) => {
      await at(sel).evaluate((e) => (e as HTMLElement).click(), undefined, { timeout: 3000 });
    },
    fill: (sel, text) => at(sel).fill(text),
    typeInto: (sel, text) => at(sel).pressSequentially(text, { delay: 35 }),
    selectOption: async (sel, label) => {
      await at(sel).selectOption({ label });
    },
    check: async (sel) => {
      const target = at(sel);
      // Styled forms often hide the real input under its label: click the label when the input can't be.
      try {
        await target.check({ timeout: 3000 });
      } catch {
        const id = await target.getAttribute("id");
        const label = id ? page.locator(`label[for="${id}"]`).first() : target.locator("xpath=ancestor::label[1]");
        await label.click({ timeout: 3000 });
      }
    },
    focus: (sel) => at(sel).focus({ timeout: 4000 }),
    value: (sel) => at(sel).inputValue().catch(() => ""),
    typable: (sel) => at(sel).evaluate((e) => e.tagName === "INPUT" || e.tagName === "TEXTAREA"),
    attachResume: async (sel) => {
      if (!resumePath) throw new Error("no resume for this form");
      await at(sel).setInputFiles(resumePath);
    },
    key: (key) => page.keyboard.press(KEYS[key]),
    type: (text) => page.keyboard.type(text, { delay: 60 }),
  };
}
