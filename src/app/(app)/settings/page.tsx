import type { Metadata } from "next";
import { headers } from "next/headers";
import { ApiKeysCard } from "@/client/components/settings/api-keys-card";
import { CompaniesCard } from "@/client/components/settings/companies-card";
import { HelperCard } from "@/client/components/settings/helper-card";
import { GmailCard } from "@/client/components/settings/gmail-card";
import { FetchButton } from "@/client/components/jobs/fetch-button";
import { PushCard } from "@/client/components/settings/push-card";
import { RestoreBackup } from "@/client/components/settings/restore-backup";
import { SettingsForm } from "@/client/components/settings/settings-form";
import { Badge, buttonClass, Card, CardTitle, cx, Icon, PageHeader } from "@/client/components/ui";
import { requireUser } from "@/server/auth";
import { formatDate, formatDateTime, timeAgo } from "@/shared/format";
import { getPushLog, getPushMode, getPushSubs, vapidPublicKey } from "@/server/notify/push";
import { telegramConfigured } from "@/server/notify/telegram";
import { careerSiteCounts, recentFetchRuns } from "@/server/services/queries";
import { nextSlot, slotTimesLabel } from "@/shared/core/schedule";
import { getWakeups } from "@/server/fetching/scheduler";
import { getPreferences, getSecrets, getState, maskSecret, telegramEnabled } from "@/server/services/settings";
import { helperOnline, listHelperDevices } from "@/server/services/autofill";
import { getGmailStatus } from "@/server/services/gmail";
import { SOURCES } from "@/server/fetching/sources";
import { getCompanyHealth } from "@/server/fetching/sources/companies";
import { COMPANIES, SECTORS } from "@/server/fetching/sources/companies/registry";
import { API } from "@/client/api/endpoints";

export const metadata: Metadata = { title: "Settings" };

const ALARM_LABEL: Record<string, string> = {
  github: "GitHub Actions",
  cronjob: "cron-job.org",
  timer: "Server's own timer",
  startup: "Server start",
  cron: "Other",
};

const SETUP: Record<string, string> = {
  jsearch: "Add your key in Your API keys",
  greenhouse: "Add boards under Extra career pages",
  lever: "Add boards under Extra career pages",
  ashby: "Add boards under Extra career pages",
};

function Status({ ok, children }: { ok: boolean; children: React.ReactNode }) {
  return (
    <Badge tone={ok ? "good" : "neutral"}>
      <span className={cx("size-1.5 rounded-full", ok ? "bg-good" : "bg-muted/60")} />
      {children}
    </Badge>
  );
}

export default async function SettingsPage({ searchParams }: PageProps<"/settings">) {
  const { gmail: gmailResult } = await searchParams;
  const user = await requireUser();
  const uid = user.id;
  const [prefs, runs, jsearchQuota, health, inFeed, secrets, pushKey, pushMode, pushSubs, lastAuto, wakeups, pushLog, telegramAllowed, devices, gmail] = await Promise.all([
    getPreferences(uid),
    recentFetchRuns(uid, 12),
    getState<{ remaining: number; limit: number | null; at: string }>(uid, "jsearchQuota"),
    getCompanyHealth(),
    careerSiteCounts(uid),
    getSecrets(uid),
    vapidPublicKey(),
    getPushMode(uid),
    getPushSubs(uid),
    getState<string>(uid, "lastAutoFetchAt"),
    getWakeups(),
    getPushLog(uid),
    telegramEnabled(),
    listHelperDevices(uid),
    getGmailStatus(uid),
  ]);
  // The address the laptop helper talks to: this site as you opened it.
  const h = await headers();
  const siteUrl = process.env.APP_URL?.replace(/\/+$/, "") || `${h.get("x-forwarded-proto") ?? "http"}://${h.get("host") ?? "localhost:3000"}`;
  const nextAuto = new Date(nextSlot(prefs.fetchIntervalHours));
  const companyRows = COMPANIES.map((co) => ({
    id: co.id,
    name: co.name,
    sector: co.sector,
    status: health[co.id] ?? null,
    inFeed: inFeed[co.name] ?? 0,
  }));
  const telegramOn = telegramConfigured(secrets);

  return (
    <>
      <PageHeader title="Settings" subtitle="Your API keys, the companies you follow, and how your feed is filtered." actions={<FetchButton />} />

      <div className="mb-5">
        <ApiKeysCard
          masked={{
            jsearchKey: maskSecret(secrets.jsearchKey),
            telegramBotToken: maskSecret(secrets.telegramBotToken),
            telegramChatId: secrets.telegramChatId ?? "",
          }}
          quota={jsearchQuota ? { remaining: jsearchQuota.remaining, limit: jsearchQuota.limit ?? 200 } : null}
          telegram={telegramAllowed}
        />
      </div>

      <div className="mb-5">
        <PushCard publicKey={pushKey} mode={pushMode} devices={pushSubs.map((s) => s.device)} intervalHours={prefs.fetchIntervalHours}
          log={pushLog.map((e) => ({ ...e, when: formatDateTime(e.at) }))}
        />
      </div>

      <div className="mb-5">
        <GmailCard
          email={gmail?.email ?? null}
          lastCheck={gmail?.lastCheckAt ? timeAgo(gmail.lastCheckAt) : null}
          error={gmail?.error ?? null}
          recent={(gmail?.recent ?? []).map((r) => ({ ...r, when: formatDate(r.at) }))}
          unsure={(gmail?.unsure ?? []).map((u) => ({ ...u, when: formatDate(u.at) }))}
          review={(gmail?.review ?? []).map((r) => ({ ...r, when: formatDate(r.at) }))}
          result={typeof gmailResult === "string" ? gmailResult : null}
        />
      </div>

      <div className="mb-5">
        <HelperCard
          devices={devices.map((d) => ({ id: d.id, name: d.name, added: formatDate(d.createdAt), seen: d.lastSeenAt ? timeAgo(d.lastSeenAt) : null }))}
          online={helperOnline(uid)}
          siteUrl={siteUrl}
        />
      </div>

      <div className="mb-5">
        <CompaniesCard companies={companyRows} skipped={prefs.skippedCompanies} sectors={SECTORS} />
      </div>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_380px]">
        <SettingsForm prefs={prefs} telegramOn={telegramOn} telegram={telegramAllowed} />

        <div className="space-y-5">
          <Card className="p-5">
            <CardTitle icon="database">Job sources</CardTitle>
            <ul className="divide-y divide-line text-sm">
              {SOURCES.map((s) => {
                const ok = s.configured(prefs, secrets);
                return (
                  <li key={s.id} className="py-2.5 first:pt-0">
                    <div className="flex items-center justify-between gap-2">
                      <span>{s.label}</span>
                      <Status ok={ok}>{ok ? "On" : "Off"}</Status>
                    </div>
                    {s.id === "jsearch" && ok && jsearchQuota && (
                      <p className="mt-0.5 text-xs text-muted">
                        {jsearchQuota.remaining} of {jsearchQuota.limit ?? 200} requests left this month · runs once a day (
                        {prefs.jsearchQueriesPerDay} searches)
                      </p>
                    )}
                    {s.scope === "shared" && <p className="mt-0.5 text-xs text-muted">Checked for everyone every few hours; no key needed.</p>}
                    {!ok && SETUP[s.id] && <p className="mt-0.5 text-xs text-muted">{SETUP[s.id]}</p>}
                  </li>
                );
              })}
              {telegramAllowed && (
                <li className="py-2.5 last:pb-0">
                  <div className="flex items-center justify-between gap-2">
                    <span>Telegram alerts</span>
                    <Status ok={telegramOn}>{telegramOn ? "On" : "Off"}</Status>
                  </div>
                  {!telegramOn && <p className="mt-0.5 text-xs text-muted">Add your bot token and chat id in Your API keys</p>}
                </li>
              )}
            </ul>
          </Card>

          <Card className="p-5">
            <CardTitle icon="refresh">Recent fetches</CardTitle>
            <p className="-mt-2 mb-3 text-xs text-muted">
              Automatic fetch {slotTimesLabel(prefs.fetchIntervalHours)}, India time.{" "}
              {lastAuto && <>Last: {formatDateTime(lastAuto)} · </>}next: {formatDateTime(nextAuto)} (within 10 minutes).
            </p>
            {user.role === "admin" && Object.keys(wakeups).length > 0 && (
              <div className="mb-3 rounded-lg bg-surface-2 p-3 text-xs">
                <p className="mb-1 font-medium">Alarm clocks: last time each woke the app</p>
                <ul className="space-y-0.5 text-muted">
                  {Object.entries(wakeups)
                    .sort((a, b) => b[1].localeCompare(a[1]))
                    .map(([via, at]) => (
                      <li key={via} className="flex justify-between gap-2">
                        <span>{ALARM_LABEL[via] ?? via}</span>
                        <span title={formatDateTime(at)}>{timeAgo(at)}</span>
                      </li>
                    ))}
                </ul>
              </div>
            )}
            {runs.length === 0 ? (
              <p className="text-sm text-muted">Nothing fetched yet. Press “Fetch now”.</p>
            ) : (
              <ul className="space-y-2 text-xs">
                {runs.map((r) => (
                  <li key={r.id} className="flex items-start justify-between gap-2">
                    <span className="text-muted">
                      {formatDateTime(r.startedAt)} · {r.source}
                      {r.userId === "" && " (shared)"}
                    </span>
                    <span className={cx("text-right", r.error ? "text-bad" : "text-good")} title={r.error ?? undefined}>
                      {r.error ? `error: ${r.error.slice(0, 60)}` : r.finishedAt ? `${r.fetched} found, +${r.inserted} new` : "running…"}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card className="p-5">
            <CardTitle icon="lock">Your account</CardTitle>
            <p className="-mt-2 mb-4 text-sm text-muted">
              Signed in as <b className="text-ink">{user.email}</b>
              {user.role === "admin" && " · admin"}. Your jobs, profile, resumes and keys are visible only to you.
            </p>
            <div className="flex flex-wrap gap-2">
              <a href={API.exportData} className={buttonClass("secondary", "sm")}>
                <Icon name="download" className="size-3.5" /> Export my data (JSON)
              </a>
              <RestoreBackup />
              {user.role === "admin" && (
                <a href="/admin" className={buttonClass("secondary", "sm")}>
                  <Icon name="lock" className="size-3.5" /> Admin
                </a>
              )}
              <form action={API.signOut} method="post">
                <button className={buttonClass("ghost", "sm")}>
                  <Icon name="logout" className="size-3.5" /> Sign out
                </button>
              </form>
            </div>
          </Card>
        </div>
      </div>
    </>
  );
}
