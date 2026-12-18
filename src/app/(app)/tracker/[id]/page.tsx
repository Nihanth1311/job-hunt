import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ApplicationDetail } from "@/client/components/tracker/application-detail";
import { Icon, PageHeader, TrackBadge } from "@/client/components/ui";
import { requireUser } from "@/server/auth";
import { getApplication } from "@/server/services/queries";

export const metadata: Metadata = { title: "Application" };

export default async function ApplicationPage({ params }: PageProps<"/tracker/[id]">) {
  const { id } = await params;
  const { id: uid } = await requireUser();
  const data = await getApplication(uid, id);
  if (!data) notFound();
  const { app, events, job, resumes } = data;

  return (
    <>
      <Link href="/tracker" className="mb-4 inline-flex items-center gap-1.5 rounded-lg px-2 py-1 -ml-2 text-sm text-muted transition hover:bg-surface-2 hover:text-ink">
        <Icon name="arrowLeft" className="size-3.5" /> Tracker
      </Link>
      <PageHeader
        title={app.company}
        subtitle={
          <span className="flex flex-wrap items-center gap-2">
            {app.title}
            <TrackBadge track={app.track} />
            {/* The job's page here (description, match, resumes, autofill): kept while you're tracking it. */}
            {job && (
              <Link href={`/jobs/${job.id}`} className="inline-flex items-center gap-1 text-accent hover:underline">
                Job details <Icon name="arrowRight" className="size-3.5" />
              </Link>
            )}
            {app.url && (
              <a href={app.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-accent hover:underline">
                Job posting <Icon name="external" className="size-3.5" />
              </a>
            )}
          </span>
        }
      />
      <ApplicationDetail
        key={app.updatedAt.toISOString()}
        app={app}
        events={events}
        resumes={resumes}
        jobId={job?.id ?? null}
        description={job?.description ?? ""}
      />
    </>
  );
}
