"use client";

import { useState, useTransition } from "react";
import { saveApplicationAnswers } from "@/server/actions/autofill";
import { ANSWER_FIELDS, ANSWER_GROUPS, unansweredFields, type AnswerBank, type AnswerFields } from "@/shared/autofill";
import { Button, Card, cx, Icon } from "../ui";

/**
 * The questionnaire autofill answers application forms from. Contact details come from About you;
 * these are the other questions forms ask. Nothing is assumed: a question counts as answered once
 * you've saved an answer, and Tailor & Apply waits until every one is. Answers you give while
 * autofilling are remembered below.
 */
export function ApplicationAnswers({ bank, suggestions }: { bank: AnswerBank; suggestions: Partial<AnswerFields> }) {
  const [fields, setFields] = useState<AnswerFields>(() => ({ ...bank.fields }));
  const open = new Set(unansweredFields(fields).map((f) => f.key));
  // "Show only unanswered" keeps the questions that were open when you pressed it, so a box
  // doesn't vanish as you type its first letter.
  const [onlyOpen, setOnlyOpen] = useState<Set<string> | null>(null);
  const required = ANSWER_FIELDS.filter((f) => !f.optional).length;
  // The usual answer for each empty question that has one, for you to check before saving.
  const usual = ANSWER_FIELDS.filter((f) => f.default && !fields[f.key]?.trim());
  const useUsual = () => setFields((x) => ({ ...x, ...Object.fromEntries(usual.map((f) => [f.key, f.default!])) }));
  const fromResume = Object.entries(suggestions).filter((e): e is [string, string] => !!e[1] && !fields[e[0]]?.trim());
  const useResume = () => setFields((x) => ({ ...x, ...Object.fromEntries(fromResume) }));
  const [learned, setLearned] = useState(bank.learned);
  const [msg, setMsg] = useState("");
  const [pending, start] = useTransition();
  const remembered = Object.entries(learned);

  const save = () =>
    start(async () => {
      setMsg(await saveApplicationAnswers(fields, learned));
    });

  return (
    <Card id="answers" className="scroll-mt-6 p-5">
      <h2 className="flex items-center gap-2 text-[15px] font-semibold tracking-tight">
        <span className="grid size-7 place-items-center rounded-lg bg-accent-soft text-accent">
          <Icon name="document" className="size-3.5" />
        </span>
        Application answers
      </h2>
      <p className="mb-4 mt-1 max-w-2xl text-xs text-muted">
        Answer these once and autofill types them into every application form, along with your name, email, phone, city and links from About
        you. Tailor &amp; Apply only starts once every question here is answered, so no form gets a guess.
      </p>

      <div
        className={cx(
          "mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl px-4 py-3 text-sm",
          open.size ? "bg-warn/10" : "bg-good/10",
        )}
      >
        <span className="inline-flex items-center gap-2">
          <Icon name={open.size ? "document" : "check"} className={cx("size-4", open.size ? "text-warn" : "text-good")} />
          {open.size ? (
            <span>
              <b>{required - open.size}</b> of {required} answered · <b>{open.size}</b> still to answer
            </span>
          ) : (
            <span>All {required} questions answered.</span>
          )}
        </span>
        <span className="flex flex-wrap gap-2">
          {usual.length > 0 && (
            <Button size="sm" variant="secondary" onClick={useUsual}>
              Fill the usual answers ({usual.length})
            </Button>
          )}
          {(open.size > 0 || onlyOpen) && (
            <Button size="sm" variant="ghost" onClick={() => setOnlyOpen((v) => (v ? null : open))} aria-pressed={!!onlyOpen}>
              {onlyOpen ? "Show all" : "Show only unanswered"}
            </Button>
          )}
        </span>
      </div>

      {fromResume.length > 0 && (
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-accent-soft px-4 py-3 text-sm">
          <span>
            Your resume has answers for {fromResume.length} empty box{fromResume.length === 1 ? "" : "es"} (
            {fromResume.map(([k]) => ANSWER_FIELDS.find((f) => f.key === k)?.label.toLowerCase()).join(", ")}).
          </span>
          <Button size="sm" variant="primary" onClick={useResume}>
            <Icon name="sparkles" className="size-3.5" /> Fill from my resume
          </Button>
        </div>
      )}

      <div className="space-y-6">
        {ANSWER_GROUPS.map((group) => {
          const shown = ANSWER_FIELDS.filter((f) => f.group === group && (!onlyOpen || onlyOpen.has(f.key)));
          if (!shown.length) return null;
          return (
            <section key={group}>
              <h3 className="mb-2.5 text-xs font-semibold uppercase tracking-wide text-muted">{group}</h3>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {shown.map((f) => (
                  <div
                    key={f.key}
                    className={cx(
                      "rounded-lg",
                      f.type === "lines" && "sm:col-span-2 lg:col-span-3",
                      open.has(f.key) && "-m-1.5 bg-warn/8 p-1.5 ring-1 ring-warn/40",
                    )}
                  >
                    <label className="label" htmlFor={`ans-${f.key}`}>
                      {f.label}
                      {f.optional && <span className="font-normal text-muted"> (optional)</span>}
                    </label>
                    {f.options ? (
                      <select
                        id={`ans-${f.key}`}
                        className="field"
                        value={fields[f.key] ?? ""}
                        onChange={(e) => setFields((x) => ({ ...x, [f.key]: e.target.value }))}
                      >
                        <option value="">Not answered yet</option>
                        {f.options.map((o) => (
                          <option key={o}>{o}</option>
                        ))}
                      </select>
                    ) : f.type === "lines" ? (
                      <textarea
                        id={`ans-${f.key}`}
                        className="field min-h-20 font-mono text-xs"
                        value={fields[f.key] ?? ""}
                        placeholder={f.placeholder}
                        onChange={(e) => setFields((x) => ({ ...x, [f.key]: e.target.value }))}
                      />
                    ) : (
                      <input
                        id={`ans-${f.key}`}
                        type={f.type === "date" ? "date" : "text"}
                        className="field"
                        value={fields[f.key] ?? ""}
                        placeholder={f.placeholder}
                        onChange={(e) => setFields((x) => ({ ...x, [f.key]: e.target.value }))}
                      />
                    )}
                    {f.hint && <p className="mt-1 text-xs text-muted">{f.hint}</p>}
                    {open.has(f.key) && f.default && <p className="mt-1 text-xs text-muted">Usual answer: {f.default}</p>}
                  </div>
                ))}
              </div>
            </section>
          );
        })}
      </div>

      <div className="mt-6 border-t border-line pt-4">
        <h3 className="text-sm font-semibold">Remembered answers · {remembered.length}</h3>
        <p className="mt-1 text-xs text-muted">
          Questions you answered while autofilling. They&apos;re reused whenever a form asks the same thing.
        </p>
        {remembered.length === 0 ? (
          <p className="mt-3 text-sm text-muted">None yet.</p>
        ) : (
          <ul className="mt-3 divide-y divide-line">
            {remembered.map(([q, a]) => (
              <li key={q} className="grid gap-2 py-2.5 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-center">
                <span className="text-sm first-letter:uppercase">{bank.labels?.[q] ?? q.replace(/\{company\}/g, "[company]")}</span>
                <input
                  className="field"
                  value={a}
                  aria-label={`Answer to ${q}`}
                  onChange={(e) => setLearned((x) => ({ ...x, [q]: e.target.value }))}
                />
                <button
                  type="button"
                  className="justify-self-start text-xs text-muted hover:text-bad"
                  onClick={() =>
                    setLearned((x) => {
                      const next = { ...x };
                      delete next[q];
                      return next;
                    })
                  }
                >
                  Forget
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="mt-5 flex flex-wrap items-center gap-3 border-t border-line pt-4">
        <Button variant="primary" onClick={save} disabled={pending}>
          {pending ? "Saving…" : "Save answers"}
        </Button>
        {msg && (
          <span className="inline-flex items-center gap-1 text-xs text-good">
            <Icon name="check" className="size-3.5" /> {msg}
          </span>
        )}
      </div>
    </Card>
  );
}
