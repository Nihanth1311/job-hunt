"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { cancelMacTailor, macTailorStatus, refreshJobPage, startMacTailor } from "@/server/actions/tailor";
import { MAX_TRIES, SKILLS_TARGET, TAILOR_ACTIVE, TARGET_SCORE, type TailorRunView } from "@/shared/tailor";
import { TRACK_LABEL, type Track } from "@/shared/types";
import { ScoreBadge } from "./resume-score-view";
import { Button, Callout, Icon, Spinner } from "../ui";

const POLL_MS = 4000;

/**
 * "Tailor with Claude on my Mac": the laptop helper writes the resume with Claude Code (your Claude
 * subscription), the site scores each try and sends the fixes back, until it scores TARGET_SCORE.
 * The best try is saved to this job (it then shows under "Saved for this job").
 */
export function MacTailor({
  jobId,
  track,
  canStart,
  initial,
  online: onlineAtFirst,
}: {
  jobId: string;
  track: Track;
  canStart: boolean;
  initial: TailorRunView | null;
  online: boolean;
}) {
  const router = useRouter();
  const [run, setRun] = useState<TailorRunView | null>(initial);
  const [online, setOnline] = useState(onlineAtFirst);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const active = !!run && TAILOR_ACTIVE.includes(run.status);
  const wasActive = useRef(active);

  // While a run is going, ask how it's doing every few seconds; when it ends, show the saved resume.
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(async () => {
      const now = await macTailorStatus(jobId).catch(() => null);
      if (!now) return;
      setOnline(now.online);
      setRun(now.run);
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [active, jobId]);
  useEffect(() => {
    if (wasActive.current && !active) void refreshJobPage(jobId).then(() => router.refresh());
    wasActive.current = active;
  }, [active, jobId, router]);

  const go = () =>
    start(async () => {
      setError(null);
      const out = await startMacTailor(jobId, track);
      if ("error" in out) return setError(out.error);
      setRun(out.run);
      setOnline(out.online);
    });
  const stop = () => run && start(async () => (await cancelMacTailor(jobId, run.id), setRun({ ...run, status: "cancelled", message: "Cancelled." })));

  return (
    <div id="mac-tailor" className="@container mb-5 scroll-mt-6 rounded-xl border border-accent/25 bg-accent-soft/40 p-4">
      <div className="flex flex-col gap-3 @xl:flex-row @xl:items-start @xl:justify-between">
        <div className="max-w-xl">
          <p className="flex items-center gap-2 font-medium">
            <Icon name="monitor" className="size-4 text-accent" /> Or let your Mac do it, until it scores {TARGET_SCORE}
          </p>
          <p className="mt-1 text-sm text-muted">
            The helper on your Mac writes the resume with Claude Code (your Claude plan, no API key). The app scores it and sends the misses
            back until it scores {TARGET_SCORE} with skills at {SKILLS_TARGET}/45 or more, up to {MAX_TRIES} tries, then saves the best one to this job, as {TRACK_LABEL[track]} (the role chosen in step 1). Nothing to
            copy or paste.
          </p>
        </div>
        {active ? (
          <Button size="sm" variant="ghost" disabled={pending} onClick={stop}>
            Cancel
          </Button>
        ) : (
          <Button variant="primary" className="self-start" disabled={!canStart || pending} onClick={go} title={`As ${TRACK_LABEL[track]}, the role chosen in step 1`}>
            <Icon name="sparkles" /> {pending ? "Starting…" : "Tailor on my Mac"}
          </Button>
        )}
      </div>

      {error && <p className="mt-3 text-sm text-bad">{error}</p>}

      {run && (
        <div className="mt-3 rounded-lg bg-surface-solid/70 px-3.5 py-3 text-sm ring-1 ring-line">
          <p className="flex flex-wrap items-center gap-2">
            {active && <Spinner className="size-3.5" />}
            {run.status === "done" && <Icon name="check" className="size-4 text-good" strokeWidth={2.5} />}
            <span className={run.status === "error" ? "text-bad" : undefined}>{run.message}</span>
          </p>
          {run.tries.length > 0 && (
            <p className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-muted">
              Score by try:
              {run.tries.map((t, i) => (
                <span key={i} className="inline-flex items-center gap-1" title={t.problem}>
                  {i > 0 && <span aria-hidden>→</span>}
                  {t.score !== null ? <ScoreBadge score={t.score} /> : <span>–</span>}
                </span>
              ))}
            </p>
          )}
          {active && run.thenApply && (
            <p className="mt-2 text-xs text-muted">When it&apos;s done, the application form opens and fills in Chrome by itself. Keep Job Hunt open in a tab.</p>
          )}
          {run.status === "done" && run.resumeId && (
            <p className="mt-2 text-xs text-muted">
              It&apos;s under <b className="text-ink">Saved for this job</b> below, ready to preview, download or send with Autofill.
            </p>
          )}
        </div>
      )}

      {active && run?.status === "queued" && !online && (
        <Callout tone="warn" className="mt-3 text-sm">
          The helper isn&apos;t running on your Mac. In Terminal, in your job-hunt folder, run <code>npm run helper</code>; it picks this up
          within a few seconds. (First time? Set it up in{" "}
          <Link href="/settings#helper" className="font-medium underline">
            Settings → Laptop helper
          </Link>
          .)
        </Callout>
      )}
    </div>
  );
}
