"use client";

import { useState, useTransition } from "react";
import { API } from "@/client/api/endpoints";
import { answerGmailReviewAction, checkGmailNow, disconnectGmailAction } from "@/server/actions/settings";
import { Badge, Button, buttonClass, Card, CardTitle, Icon } from "../ui";

type Review = { messageId: string; company: string; title: string; subject: string; from: string; snippet: string; when: string };

type Recent = { company: string; title: string; subject: string; when: string; applicationId: string; to?: "rejected" | "assessment" | "interview" };

const MOVED: Record<NonNullable<Recent["to"]>, { label: string; tone: "bad" | "accent" | "good" }> = {
  rejected: { label: "Rejected", tone: "bad" },
  assessment: { label: "Assessment", tone: "accent" },
  interview: { label: "Interview", tone: "good" },
};

/** What came back from Google's consent screen (?gmail=… on the Settings address). */
const RESULT: Record<string, string> = {
  connected: "Connected. Checking the last 30 days of mail now; refresh in a minute to see what it found.",
  cancelled: "Not connected: you cancelled on Google's page.",
  expired: "That took too long or came from another sign-in. Press Connect Gmail again.",
  "no-scope": "Not connected: tick the box that lets Job Hunt read your email on Google's page, then try again.",
  failed: "Google didn't complete the connection. Try again.",
  setup: "Google sign-in isn't set up on this server (GOOGLE_CLIENT_ID), so Gmail can't be connected.",
};

/**
 * Connect Gmail so emails about your applications move them along the tracker on their own:
 * a rejection → Rejected, a test to take → Assessment, an invitation to talk → Interview.
 * Read-only: the site never sends, changes or deletes mail.
 */
export function GmailCard({
  email,
  lastCheck,
  error,
  recent,
  unsure,
  review,
  result,
}: {
  email: string | null;
  lastCheck: string | null;
  error: string | null;
  recent: Recent[];
  unsure: { company: string; subject: string; when: string }[];
  review: Review[];
  result: string | null;
}) {
  const [msg, setMsg] = useState<string | null>(result ? (RESULT[result] ?? null) : null);
  const [pending, start] = useTransition();
  const on = Boolean(email) && !error;

  return (
    <Card id="gmail" className="scroll-mt-6 p-5">
      <CardTitle
        icon="mail"
        action={
          <Badge tone={on ? "good" : email ? "bad" : "neutral"}>
            <span className={on ? "size-1.5 rounded-full bg-good" : email ? "size-1.5 rounded-full bg-bad" : "size-1.5 rounded-full bg-muted/60"} />
            {on ? "Connected" : email ? "Needs reconnecting" : "Not connected"}
          </Badge>
        }
      >
        Gmail: application updates
      </CardTitle>
      <p className="-mt-2 max-w-2xl text-sm text-muted">
        Emails from companies move your applications along the tracker on their own, and you get a notification: an assessment link
        (HackerRank, Codility, a take-home…) → <b>Assessment</b>; an interview invite or a recruiter asking for a call → <b>Interview</b>;
        a rejection → <b>Rejected</b>. Only ever forward, and only for your Applied, Assessment and Interview applications whose company
        the email names. Surveys, &quot;we received your application&quot; and job alerts are ignored. Job Hunt only reads mail: it never
        sends, changes or deletes anything.
      </p>

      {email ? (
        <div className="mt-4 space-y-3">
          <p className="text-sm">
            Reading <b>{email}</b>
            {lastCheck && <span className="text-muted"> · last checked {lastCheck}</span>}
            <span className="text-muted"> · checked again with every automatic fetch</span>
          </p>
          {error && <p className="rounded-lg bg-bad/8 p-3 text-sm text-bad">{error}</p>}
          <div className="flex flex-wrap items-center gap-2">
            {error ? (
              <a href={API.gmailConnect} className={buttonClass("primary", "sm")}>
                <Icon name="mail" className="size-3.5" /> Connect Gmail again
              </a>
            ) : (
              <Button size="sm" variant="primary" disabled={pending} onClick={() => start(async () => setMsg(await checkGmailNow()))}>
                <Icon name="refresh" className="size-3.5" /> {pending ? "Checking…" : "Check now"}
              </Button>
            )}
            <Button
              size="sm"
              variant="ghost"
              disabled={pending}
              onClick={() => start(async () => (await disconnectGmailAction(), setMsg("Disconnected. Google no longer lets Job Hunt read your mail.")))}
            >
              Disconnect
            </Button>
            {msg && <span className="text-sm text-muted">{msg}</span>}
          </div>
        </div>
      ) : (
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <a href={API.gmailConnect} className={buttonClass("primary")}>
            <Icon name="mail" className="size-4" /> Connect Gmail
          </a>
          {msg && <span className="text-sm text-muted">{msg}</span>}
        </div>
      )}

      {recent.length > 0 && (
        <div className="mt-5 border-t border-line pt-4">
          <p className="mb-2 text-xs font-medium text-muted">Moved from your email</p>
          <ul className="space-y-1.5 text-sm">
            {recent.map((r, i) => (
              <li key={`${r.applicationId}-${i}`} className="flex flex-wrap justify-between gap-x-3">
                <span>
                  <b>{r.company}</b> <span className="text-muted">· {r.title}</span>
                  <span className="block text-xs text-muted">“{r.subject}”</span>
                </span>
                <span className="flex items-start gap-2 text-xs text-muted">
                  <Badge tone={MOVED[r.to ?? "rejected"].tone}>{MOVED[r.to ?? "rejected"].label}</Badge>
                  {r.when}
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-muted">Rejected applications are cleared from the tracker a day later. Got one wrong? Change its status in the tracker.</p>
        </div>
      )}

      {review.length > 0 && (
        <div className="mt-5 rounded-lg border border-accent/30 bg-accent/5 p-4">
          <p className="mb-1 text-sm font-medium">Check these: emails from companies you applied to</p>
          <p className="mb-3 text-xs text-muted">Job Hunt couldn&apos;t tell what they say, so nothing was moved and you weren&apos;t notified. Pick one and the application moves.</p>
          <ul className="space-y-3">
            {review.map((r) => (
              <li key={r.messageId} className="text-sm">
                <p>
                  <b>{r.company}</b> <span className="text-muted">· {r.title} · {r.when}</span>
                </p>
                <p className="text-xs">“{r.subject}” <span className="text-muted">from {r.from}</span></p>
                <p className="mt-1 line-clamp-3 text-xs text-muted">{r.snippet}</p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {(
                    [
                      ["rejected", "Rejected"],
                      ["assessment", "Assessment"],
                      ["interview", "Interview"],
                      ["ignore", "Not an update"],
                    ] as const
                  ).map(([to, label]) => (
                    <Button
                      key={to}
                      size="sm"
                      variant={to === "ignore" ? "ghost" : "secondary"}
                      disabled={pending}
                      onClick={() => start(async () => setMsg(await answerGmailReviewAction(r.messageId, to)))}
                    >
                      {label}
                    </Button>
                  ))}
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      {unsure.length > 0 && (
        <div className="mt-4 rounded-lg bg-surface-2 p-3 text-xs">
          <p className="mb-1 font-medium">Left for you: about one of several open applications at the same company</p>
          <ul className="space-y-0.5 text-muted">
            {unsure.map((u, i) => (
              <li key={i}>
                <b className="text-ink">{u.company}</b> · “{u.subject}” · {u.when}
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
}
