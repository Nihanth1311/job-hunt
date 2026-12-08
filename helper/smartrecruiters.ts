// SmartRecruiters' Experience and Education sections (SAP and others use its "Easy Apply" form).
//
// Each is a list with an Add button that opens a dialog (Title, Company, From, To… or Institution,
// Major, Degree, From, To). Both are required. SmartRecruiters can fill them by reading your
// resume, but it reads them wrong (a school given another school's dates, a product taken for the
// company), so they're filled from your Profile instead:
//   - on the first visit, entries already there are removed (SmartRecruiters' guesses, or an old
//     draft): only yours stay;
//   - then each of your jobs (current one first, then Earlier jobs) and your college is added
//     through the dialog, unless an entry for it is already there.
// A dialog that won't save (something required is missing) is cancelled and listed for you.

import { answerOf, type AutofillQuestion, type HelperTask } from "../src/shared/autofill";
import { fieldSel, type Driver } from "./driver";
import { jobsOf, put, toIsoDate } from "./fill";
import type { SrState } from "./scan";

type Kind = "experience" | "education";

/** One entry to add, as the dialog's boxes want it. */
interface Entry {
  kind: Kind;
  /** How it shows in the list ("Associate Software Engineer Solytics Partners"), to find it again. */
  key: string;
  /** For your list of what was filled ("Associate Software Engineer at Solytics Partners"). */
  name: string;
  values: { field: RegExp; value: string; date?: boolean }[];
  current: boolean;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

/** Your jobs and your college, from Profile → Application answers. */
function entriesOf(task: HelperTask): Entry[] {
  const f = task.bank.fields;
  const out: Entry[] = [];
  for (const job of jobsOf(f)) {
    if (!job.title && !job.company) continue;
    out.push({
      kind: "experience",
      key: job.company || job.title,
      name: [job.title, job.company].filter(Boolean).join(" at "),
      current: !!job.current,
      values: [
        { field: /^title/i, value: job.title },
        { field: /^company/i, value: job.company },
        // Where that job is, only when you wrote it: your home city isn't your office.
        { field: /location/i, value: job.location },
        { field: /^from$/i, value: job.from, date: true },
        { field: /^to$/i, value: job.current ? "" : job.to, date: true },
      ],
    });
  }
  const college = answerOf(f, "college");
  if (college) {
    out.push({
      kind: "education",
      key: college,
      name: [answerOf(f, "degree"), answerOf(f, "discipline")].filter(Boolean).join(" ") + ` at ${college}`,
      current: false,
      values: [
        { field: /^institution/i, value: college },
        { field: /^major/i, value: answerOf(f, "discipline") ?? "" },
        { field: /^degree/i, value: answerOf(f, "degree") ?? "" },
        { field: /^from$/i, value: answerOf(f, "collegeStart") ?? "", date: true },
        { field: /^to$/i, value: answerOf(f, "graduation") ?? "", date: true },
      ],
    });
  }
  return out;
}

const state = async (d: Driver) => (await d.smartRecruiters().catch(() => null)) as SrState | null;

/** Wait for the dialog to open (kind) or close (""). */
async function dialogIs(d: Driver, kind: Kind | "", ms = 5000): Promise<SrState | null> {
  const until = Date.now() + ms;
  for (;;) {
    const s = await state(d);
    if (!s || s.dialog === kind || Date.now() > until) return s;
    await d.wait(250);
  }
}

/** Wait (up to 2 s) for a list to lose an entry, or for a "really delete?" question. */
async function shorter(d: Driver, kind: Kind, before: number): Promise<SrState | null> {
  const until = Date.now() + 2000;
  for (;;) {
    const s = await state(d);
    if (!s || s.confirm || s[kind].length < before || Date.now() > until) return s;
    await d.wait(150);
  }
}

export async function fillSmartRecruiters(
  d: Driver,
  task: HelperTask,
  out: { replace: boolean; filled: { label: string; value: string }[]; questions: AutofillQuestion[]; notes: string[] },
): Promise<void> {
  const wanted = entriesOf(task);
  let s = await state(d);
  if (!s) return;

  // 1. Their guesses go: every entry that isn't one of yours (or, on the first visit, all of them).
  for (const kind of ["experience", "education"] as Kind[]) {
    let removed = 0;
    for (let tries = 0; tries < 12 && s; tries++) {
      const i = s[kind].findIndex((label) => out.replace || !wanted.some((w) => w.kind === kind && norm(label).includes(norm(w.key))));
      if (i < 0) break;
      const before = s[kind].length;
      await d.click(`[data-jh-sr-del="${kind}:${i}"]`).catch(() => d.innerClick(`[data-jh-sr-del="${kind}:${i}"]`).catch(() => {}));
      s = await shorter(d, kind, before);
      if (s?.confirm) {
        await d.click("[data-jh-sr-confirm]").catch(() => {});
        s = await shorter(d, kind, before);
      }
      removed++;
    }
    if (removed) out.notes.push(`Removed ${removed} ${kind} entr${removed === 1 ? "y" : "ies"} SmartRecruiters had filled in, to add yours from your Profile.`);
  }

  // 2. Yours, through the Add dialog, unless already listed.
  for (const entry of wanted) {
    s = await state(d);
    if (!s) return;
    if (s[entry.kind].some((label) => norm(label).includes(norm(entry.key)))) continue;
    const before = new Set((await d.scan()).map((f) => f.id));
    await d.click(`[data-jh-sr-add="${entry.kind}"]`).catch(() => d.innerClick(`[data-jh-sr-add="${entry.kind}"]`).catch(() => {}));
    if ((await dialogIs(d, entry.kind))?.dialog !== entry.kind) {
      out.questions.push({ label: `${cap(entry.kind)}: ${entry.name} (add it in Chrome)`, kind: "text", required: true, manual: true });
      continue;
    }
    await d.wait(400);
    const fields = (await d.scan()).filter((f) => !before.has(f.id));
    const missing: string[] = [];
    for (const v of entry.values) {
      const f = fields.find((x) => v.field.test(x.label.replace(/[*✱]/g, "").trim()));
      if (!f) continue;
      if (!v.value) {
        if (f.required && !(entry.current && /^to$/i.test(f.label))) missing.push(f.label);
        continue;
      }
      try {
        if (v.date) {
          // A month-and-year picker that takes typing: "2022-08-01".
          const iso = toIsoDate(v.value);
          if (!iso) {
            missing.push(f.label);
            continue;
          }
          await d.fill(fieldSel(f), iso);
        } else {
          const shown = await put(d, f, v.value, f.options ?? []);
          if (!shown) missing.push(f.label);
        }
      } catch {
        missing.push(f.label);
      }
    }
    // "I currently work here": ticked for your current job, left alone otherwise.
    s = await state(d);
    if (entry.current && s && !s.current) await d.check("[data-jh-sr-current]").catch(() => {});
    await d.click("[data-jh-sr-save]").catch(() => d.innerClick("[data-jh-sr-save]").catch(() => {}));
    s = await dialogIs(d, "");
    if (s && s.dialog) {
      // It didn't save: something it needs is missing. Close it and leave this one to you.
      await d.click("[data-jh-sr-cancel]").catch(() => {});
      await dialogIs(d, "");
      const what = missing.length ? ` (needs ${missing.join(", ")})` : "";
      out.questions.push({ label: `${cap(entry.kind)}: ${entry.name}${what} (add it in Chrome)`, kind: "text", required: true, manual: true });
      continue;
    }
    out.filled.push({ label: cap(entry.kind), value: entry.name });
  }
}

const cap = (k: string) => k[0].toUpperCase() + k.slice(1);
