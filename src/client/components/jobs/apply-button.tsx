"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { applyJob } from "@/server/actions/autofill";
import { Button, Icon, Spinner } from "../ui";

/**
 * Apply in one press: your Mac tailors a resume for this job, then the extension fills the form in
 * your Chrome with it. It never submits: you check the form and press Submit there. `onPage` is the
 * job's own page, which shows the progress; from a list it opens that page.
 */
export function ApplyButton({ jobId, onPage = false }: { jobId: string; onPage?: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [problem, setProblem] = useState<{ error: string; usual?: boolean } | null>(null);

  const apply = (usual: boolean) =>
    start(async () => {
      setProblem(null);
      const out = await applyJob(jobId, usual).catch(() => ({ error: "Couldn't reach Job Hunt. Try again." }));
      if ("error" in out) return setProblem(out);
      const card = "tailor" in out ? "mac-tailor" : "autofill";
      if (onPage) document.getElementById(card)?.scrollIntoView({ block: "start" });
      else router.push(`/jobs/${jobId}#${card}`);
    });

  return (
    <>
      {/* data-jh-apply: the extension looks for work at once when it sees this pressed (extension/src/content.ts). */}
      <Button
        variant="primary"
        size="sm"
        data-jh-apply
        disabled={pending}
        onClick={() => apply(false)}
        title="Your Mac tailors a resume for this job, then the form is filled in your Chrome. You check it and press Submit."
      >
        {pending ? <Spinner /> : <Icon name="monitor" className="size-3.5" />}
        Apply
      </Button>
      {problem && (
        <div role="alert" className="order-last flex basis-full flex-wrap items-center gap-2 text-sm text-bad">
          <span>{problem.error}</span>
          {problem.usual ? (
            <Button size="sm" data-jh-apply disabled={pending} onClick={() => apply(true)}>
              Use my usual resume
            </Button>
          ) : (
            <Link href={`/jobs/${jobId}#autofill`} className="font-medium underline">
              Open Autofill
            </Link>
          )}
        </div>
      )}
    </>
  );
}
