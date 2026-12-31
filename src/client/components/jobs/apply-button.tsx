"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { applyJob } from "@/server/actions/autofill";
import { Button, Icon, Spinner } from "../ui";

/**
 * Apply in one press: picks the resume for this job and has the extension fill the form in your
 * Chrome. It never submits: you check the form and press Submit there. `onPage` is the job's own
 * page, which already shows the Autofill card with the progress; from a list it opens that page.
 */
export function ApplyButton({ jobId, onPage = false }: { jobId: string; onPage?: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState("");
  const card = `/jobs/${jobId}#autofill`;

  const apply = () =>
    start(async () => {
      setError("");
      const out = await applyJob(jobId).catch(() => ({ error: "Couldn't reach Job Hunt. Try again." }));
      if ("error" in out) setError(out.error);
      else if (onPage) document.getElementById("autofill")?.scrollIntoView({ block: "start" });
      else router.push(card);
    });

  return (
    <>
      {/* data-jh-apply: the extension starts at once when it sees this pressed (extension/src/content.ts). */}
      <Button
        variant="primary"
        size="sm"
        data-jh-apply
        disabled={pending}
        onClick={apply}
        title="Fill the application form in your Chrome with the Job Hunt Autofill extension. You check it and press Submit."
      >
        {pending ? <Spinner /> : <Icon name="monitor" className="size-3.5" />}
        Apply
      </Button>
      {error && (
        <p role="alert" className="order-last basis-full text-sm text-bad">
          {error}{" "}
          <Link href={card} className="font-medium underline">
            Open Autofill
          </Link>
        </p>
      )}
    </>
  );
}
