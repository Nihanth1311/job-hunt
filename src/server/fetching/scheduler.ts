import "server-only";
import { isDue, nextSlot, slotStart } from "@/shared/core/schedule";
import { allUserIds, cleanup, maybeSendMorningDigest, runFetch, unfinishedFetches } from "./fetcher";
import { checkClosedJobs } from "./closed";
import { ensureScored } from "../services/jobs";
import { checkGmail } from "../services/gmail";
import { getPreferences, getState } from "../services/settings";

// The scheduler decides WHEN automatic fetches happen; fetcher.ts does the fetching. It has no
// clock of its own that survives a sleeping server: it is a function, tick(), that anything may
// call ("is anything due?"). Callers: this server's own timer (below) and the outside alarm
// clocks that hit /api/cron/fetch.

/** How often the server's own timer calls tick() while the server is awake. */
const TICK_MS = 10 * 60 * 1000;
const g = globalThis as unknown as {
  /** The setInterval handle: its presence means the timer is already running. */
  __jobHuntScheduler?: NodeJS.Timeout;
  /** The pass in flight, if any. */
  __jobHuntTick?: Promise<void>;
  /** Nothing is due before this time (ms): checks until then don't touch the database. */
  __jobHuntQuietUntil?: number;
  __jobHuntWakeups?: Wakeups;
};

/** When each alarm clock last woke the app, e.g. { github: "…", cronjob: "…", timer: "…" }. Kept in memory. */
export type Wakeups = Record<string, string>;
export const getWakeups = (): Wakeups => g.__jobHuntWakeups ?? {};

/**
 * Every wake-up lands here: the server's own 10-minute timer, cron-job.org, GitHub. `via` says
 * which one, for the "Alarm clocks" list in Settings. Most of them
 * find nothing due and return without touching the database. That matters: Neon's free plan
 * counts the hours the database is awake (100 a month) and only pauses it after 5 quiet minutes,
 * so a database read every 10 minutes would keep it awake all month.
 * One pass at a time: a second wake-up while one is still running just waits for it.
 */
export function tick(via = "timer"): Promise<void> {
  g.__jobHuntWakeups = { ...getWakeups(), [via]: new Date().toISOString() };
  if (Date.now() < (g.__jobHuntQuietUntil ?? 0)) return Promise.resolve();
  g.__jobHuntTick ??= doTick().finally(() => {
    g.__jobHuntTick = undefined;
  });
  return g.__jobHuntTick;
}

/**
 * One pass for everyone: an automatic fetch for each person whose fixed fetch time has come
 * (each fetch ends with their notification), then digests and cleanup. Then remember when the
 * next fixed time is, so checks before it can skip all of this.
 */
async function doTick() {
  try {
    // Look at the database again by 9 am India time at the latest, for the morning digest, and
    // otherwise only at the next fixed fetch time. The server now stays awake all day (keepAwake),
    // so an hourly look would keep Neon's database awake for hours a day for nothing. A schedule
    // changed in this app resets the quiet time at once (scheduleChanged in shared/core/schedule.ts).
    let next = nextDigestCheck();
    for (const userId of await allUserIds()) {
      await ensureScored(userId);
      await unfinishedFetches(userId).catch((e) => console.error("[push]", userId, e));
      const hours = (await getPreferences(userId)).fetchIntervalHours;
      if (isDue(await getState<string>(userId, "lastAutoFetchAt"), hours)) {
        const s = await runFetch(userId);
        console.log(`[scheduler] ${userId}: ${s.inserted} new jobs`);
      }
      await maybeSendMorningDigest(userId).catch((e) => console.error("[digest]", userId, e));
      // Rejection emails: close the applications they're about (services/gmail.ts). Only for people who connected Gmail.
      const mail = await checkGmail(userId).catch(() => null);
      if (mail?.rejected.length) console.log(`[gmail] ${userId}: ${mail.rejected.length} moved to Rejected`);
      next = Math.min(next, nextSlot(hours));
    }
    // Ask careers sites whether some of the jobs in New and Saved have closed (fetching/closed.ts).
    const shut = await checkClosedJobs().catch((e) => (console.error("[closed]", e), null));
    if (shut?.closed) console.log(`[closed] ${shut.closed} of ${shut.checked} jobs checked have closed`);
    await cleanup();
    g.__jobHuntQuietUntil = next;
  } catch (err) {
    console.error("[scheduler]", err);
  }
}

const HOUR = 3_600_000;

/** The next 9:00 am India time (the morning digest goes out on the first pass after it). */
function nextDigestCheck(now = Date.now()): number {
  const nineToday = slotStart(24, now) + 9 * HOUR;
  return nineToday > now ? nineToday : nineToday + 24 * HOUR;
}

/**
 * Keep a free Render server from sleeping: it sleeps after 15 minutes with no incoming requests,
 * and a sleeping server runs no timers, so fetches waited for an alarm clock (GitHub's hourly one
 * really arrives every 6-10 hours) or for you to open the site. A request to its own public
 * address counts as incoming. On only on Render (it sets RENDER=true) unless KEEP_AWAKE=on/off.
 * Uses about 730 of the 750 free instance hours Render gives a workspace each month.
 */
function keepAwake() {
  const setting = process.env.KEEP_AWAKE;
  const url = (process.env.APP_URL ?? "").replace(/\/+$/, "");
  if (setting === "off" || !url || (setting !== "on" && !process.env.RENDER)) return;
  const ping = () =>
    fetch(`${url}/api/ping`, { cache: "no-store", signal: AbortSignal.timeout(30_000) }).catch((e) =>
      console.error("[keep-awake]", e instanceof Error ? e.message : e),
    );
  setInterval(() => void ping(), KEEP_AWAKE_MS);
  console.log("[keep-awake] on");
}

/** Under Render's 15 idle minutes, with room for a slow request. */
const KEEP_AWAKE_MS = 10 * 60 * 1000;

/**
 * Runs inside the web server process: every 10 minutes while the server is awake, and once 20
 * seconds after it starts. On Render it also keeps the server awake (keepAwake). In case it sleeps
 * anyway (a deploy, a restart, Render's own maintenance), external alarm clocks also call /api/cron/fetch: GitHub Actions every hour
 * (.github/workflows/fetch.yml) and cron-job.org on the interval set on that site.
 * All of them are safe together: a person is only fetched once per fixed time.
 * Set SCHEDULER=off to disable it, e.g. on a laptop that shares the live site's database, so it
 * doesn't fetch alongside the live site.
 */
export function startScheduler() {
  if (g.__jobHuntScheduler) return;
  g.__jobHuntScheduler = setInterval(() => void tick("timer"), TICK_MS);
  setTimeout(() => void tick("startup"), 20_000);
  keepAwake();
  console.log("[scheduler] started");
}
