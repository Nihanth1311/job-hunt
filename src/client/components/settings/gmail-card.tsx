"use client";

import { useState, useTransition } from "react";
import { API } from "@/client/api/endpoints";
import { checkGmailNow, disconnectGmailAction } from "@/server/actions/settings";
import { Badge, Button, buttonClass, Card, CardTitle, Icon } from "../ui";

type Recent = { company: string; title: string; subject: string; when: string; applicationId: string };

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
 * Connect Gmail so rejection emails move applications to Rejected on their own.
 * Read-only: the site never sends, changes or deletes mail.
 */
export function GmailCard({
  email,
  lastCheck,
  error,
  recent,
  unsure,
  result,
}: {
  email: string | null;
  lastCheck: string | null;
  error: string | null;
  recent: Recent[];
  unsure: { company: string; subject: string; when: string }[];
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
        Gmail: rejection emails
      </CardTitle>
      <p className="-mt-2 max-w-2xl text-sm text-muted">
        When a company emails you a rejection, the application moves to <b>Rejected</b> in your tracker on its own, and you get a
        notification. Job Hunt only reads mail: it never sends, changes or deletes anything. An email has to read like a rejection and
        name the company of one of your Applied, Assessment or Interview applications.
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
          <p className="mb-2 text-xs font-medium text-muted">Moved to Rejected from your email</p>
          <ul className="space-y-1.5 text-sm">
            {recent.map((r, i) => (
              <li key={`${r.applicationId}-${i}`} className="flex flex-wrap justify-between gap-x-3">
                <span>
                  <b>{r.company}</b> <span className="text-muted">· {r.title}</span>
                  <span className="block text-xs text-muted">“{r.subject}”</span>
                </span>
                <span className="text-xs text-muted">{r.when}</span>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-muted">Rejected applications are cleared from the tracker a day later. Got one wrong? Change its status back in the tracker.</p>
        </div>
      )}

      {unsure.length > 0 && (
        <div className="mt-4 rounded-lg bg-surface-2 p-3 text-xs">
          <p className="mb-1 font-medium">Left for you: a rejection, but you have more than one open application there</p>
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
