import "server-only";
import { and, eq, gte, inArray, isNull, lt, notInArray, or, sql } from "drizzle-orm";
import { CLOSED, isJobBoard } from "@/shared/core/links";
import { htmlToText } from "@/shared/core/text";
import { getDb, schema } from "../db";
import { RETIRED_SOURCES } from "./sources";

// Jobs close long before they leave the feed: a check of the company-site links behind one feed
// found most of them closed (Qualcomm, Oracle, Roche, Citi, Mastercard). So after each fetch pass
// the scheduler asks the careers site whether a few of the jobs in New and Saved are still open.
//
// Where the hiring system has a public JSON address for one job (the same one its careers page
// calls), that answers: Workday 404s a closed posting, Oracle finds no requisition, Greenhouse,
// Lever and SmartRecruiters 404, Ashby leaves it off the board. Any other careers page is fetched
// and its text tested against CLOSED. Job boards (LinkedIn, Naukri…) are never fetched: their terms
// forbid automated access.
//
// Requests name themselves ("job-hunt-closed-check"), and never pass for a browser.
// Only a clear answer closes a job. A 429, a 403, a timeout or a page that says nothing counts as
// "can't tell", and the job stays.

export type Verdict = "closed" | "open" | "unknown";

/** Jobs looked at per pass, and how long before one found open is asked again. */
const PER_PASS = 40;
const RECHECK_HOURS = 12;
/** Gap between two requests to the same site. Workday answers 429 when asked quickly. */
const GAP_MS = 1500;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function get(url: string, accept = "application/json"): Promise<Response | null> {
  try {
    return await fetch(url, {
      // Named as what it is. Workday answers 429 to Node's default agent, shared by many scripts.
      headers: { accept, "accept-language": "en-IN,en;q=0.9", "user-agent": "job-hunt-closed-check/1.0" },
      signal: AbortSignal.timeout(15_000),
      cache: "no-store",
      redirect: "follow",
    });
  } catch {
    return null;
  }
}

/** 404 = closed, 200 = open, anything else (429, 403, 5xx, no answer) = can't tell. */
async function byStatus(url: string): Promise<Verdict> {
  const res = await get(url);
  await res?.body?.cancel().catch(() => undefined);
  if (!res) return "unknown";
  if (res.status === 404 || res.status === 410) return "closed";
  return res.ok ? "open" : "unknown";
}

/** Ashby boards, read once per pass: one request answers for every job at that company. */
type AshbyCache = Map<string, Promise<Set<string> | null>>;

/**
 * Is the job at `url` still open? Asks the hiring system's own JSON address for that one job
 * when the address is one we know, else reads the page. Never asks a job board.
 */
export async function checkJob(url: string, ashby: AshbyCache = new Map()): Promise<Verdict> {
  if (!/^https?:\/\//i.test(url) || isJobBoard(url)) return "unknown";
  let m: RegExpMatchArray | null;

  // Workday: https://<tenant>.wdN.myworkdayjobs.com/[en-US/]<Site>/job/<place>/<slug>_<id>[/apply…]
  if ((m = url.match(/^https:\/\/(([^./]+)\.wd\d+\.myworkdayjobs\.com)\/(?:[a-z]{2}-[A-Z]{2}\/)?([^/?#]+)(\/job\/[^/?#]+\/[^/?#]+)/))) {
    return byStatus(`https://${m[1]}/wday/cxs/${m[2]}/${m[3]}${m[4]}`);
  }
  // Oracle Recruiting Cloud: …oraclecloud.com/hcmUI/CandidateExperience/<lang>/sites/<site>/job/<id>
  if ((m = url.match(/^https:\/\/([^/]+\.oraclecloud\.com)\/hcmUI\/CandidateExperience\/[^/]+\/sites\/([^/?#]+)\/job\/(\d+)/i))) {
    const res = await get(
      `https://${m[1]}/hcmRestApi/resources/latest/recruitingCEJobRequisitionDetails?expand=all&onlyData=true&finder=ById;Id=%22${m[3]}%22,siteNumber=${m[2]}`,
    );
    if (!res?.ok) return "unknown";
    const body = (await res.json().catch(() => null)) as { count?: number } | null;
    return typeof body?.count !== "number" ? "unknown" : body.count === 0 ? "closed" : "open";
  }
  // Greenhouse: boards.greenhouse.io/<board>/jobs/<id> (or job-boards.greenhouse.io, .eu)
  if ((m = url.match(/^https:\/\/(?:job-)?boards(?:\.eu)?\.greenhouse\.io\/([^/?#]+)\/jobs\/(\d+)/i))) {
    return byStatus(`https://boards-api.greenhouse.io/v1/boards/${m[1]}/jobs/${m[2]}`);
  }
  // Lever: jobs.lever.co/<site>/<uuid>
  if ((m = url.match(/^https:\/\/jobs(\.eu)?\.lever\.co\/([^/?#]+)\/([0-9a-f-]{36})/i))) {
    return byStatus(`https://api${m[1] ?? ""}.lever.co/v0/postings/${m[2]}/${m[3]}`);
  }
  // SmartRecruiters: jobs.smartrecruiters.com/<Company>/<id>[-slug]
  if ((m = url.match(/^https:\/\/jobs\.smartrecruiters\.com\/([^/?#]+)\/(\d+)/i))) {
    return byStatus(`https://api.smartrecruiters.com/v1/companies/${m[1]}/postings/${m[2]}`);
  }
  // Ashby: jobs.ashbyhq.com/<org>/<uuid>
  if ((m = url.match(/^https:\/\/jobs\.ashbyhq\.com\/([^/?#]+)\/([0-9a-f-]{36})/i))) {
    const org = m[1].toLowerCase();
    if (!ashby.has(org)) {
      ashby.set(
        org,
        get(`https://api.ashbyhq.com/posting-api/job-board/${m[1]}`).then(async (res) => {
          if (!res?.ok) return null;
          const body = (await res.json().catch(() => null)) as { jobs?: { id: string }[] } | null;
          return Array.isArray(body?.jobs) ? new Set(body.jobs.map((j) => j.id.toLowerCase())) : null;
        }),
      );
    }
    const ids = await ashby.get(org)!;
    return ids ? (ids.has(m[2].toLowerCase()) ? "open" : "closed") : "unknown";
  }

  // Any other careers page: gone (404/410), or saying so in its own words.
  const res = await get(url, "text/html,application/xhtml+xml");
  if (!res) return "unknown";
  if (res.status === 404 || res.status === 410) {
    await res.body?.cancel().catch(() => undefined);
    return "closed";
  }
  if (!res.ok) {
    await res.body?.cancel().catch(() => undefined);
    return "unknown";
  }
  const text = htmlToText((await res.text().catch(() => "")).slice(0, 400_000)).slice(0, 6000);
  if (CLOSED.test(text)) return "closed";
  // Pages that build themselves in the browser (Eightfold, Amazon…) send little text: can't tell.
  return text.length > 400 ? "open" : "unknown";
}

/**
 * One pass, for everyone: up to PER_PASS job addresses from New (last 30 days) and Saved, those not
 * asked about for longest first, one site at a time per host with a pause between requests. Every
 * person's copy of a closed job is marked closed. Called by the scheduler after its fetches, so the
 * database is only read when it is awake anyway.
 */
export async function checkClosedJobs(perPass = PER_PASS): Promise<{ checked: number; closed: number }> {
  const db = await getDb();
  const j = schema.jobs;
  const link = sql<string>`coalesce(${j.companyUrl}, ${j.url})`;
  const rows = await db
    .select({ id: j.id, link })
    .from(j)
    .where(
      and(
        isNull(j.closedAt),
        notInArray(j.source, RETIRED_SOURCES),
        or(and(eq(j.status, "new"), gte(j.firstSeenAt, new Date(Date.now() - 30 * 86_400_000))), eq(j.status, "saved")),
        or(isNull(j.openCheckedAt), lt(j.openCheckedAt, new Date(Date.now() - RECHECK_HOURS * 3_600_000))),
        sql`coalesce(${j.companyUrl}, ${j.url}) <> ''`,
      ),
    )
    .orderBy(sql`${j.openCheckedAt} asc nulls first`, sql`${j.firstSeenAt} desc`)
    .limit(perPass * 10);

  // The same job is in several people's feeds: ask once per address.
  const byLink = new Map<string, string[]>();
  for (const r of rows) {
    if (!byLink.has(r.link) && byLink.size >= perPass) continue;
    byLink.set(r.link, [...(byLink.get(r.link) ?? []), r.id]);
  }

  // One queue per hiring system or site (its last two name parts: every company on Workday shares
  // myworkdayjobs.com's rate limit), run side by side; within a queue, one request at a time.
  const hosts = new Map<string, string[]>();
  for (const link of byLink.keys()) {
    const site = (() => {
      try {
        return new URL(link).hostname.split(".").slice(-2).join(".");
      } catch {
        return "";
      }
    })();
    hosts.set(site, [...(hosts.get(site) ?? []), link]);
  }
  const ashby: AshbyCache = new Map();
  const verdicts = new Map<string, Verdict>();
  await Promise.all(
    [...hosts.values()].map(async (links) => {
      let refused = 0;
      for (const [i, link] of links.entries()) {
        // A site that keeps refusing (rate limit, bot wall) is left for the next pass.
        if (refused >= 2) break;
        if (i) await sleep(GAP_MS);
        const v = await checkJob(link, ashby);
        verdicts.set(link, v);
        refused = v === "unknown" ? refused + 1 : 0;
      }
    }),
  );

  const closedIds: string[] = [];
  const askedIds: string[] = [];
  for (const [link, ids] of byLink) {
    const v = verdicts.get(link);
    if (v === "closed") closedIds.push(...ids);
    else if (v) askedIds.push(...ids);
  }
  const now = new Date();
  for (let i = 0; i < closedIds.length; i += 500) {
    await db.update(j).set({ closedAt: now }).where(inArray(j.id, closedIds.slice(i, i + 500)));
  }
  for (let i = 0; i < askedIds.length; i += 500) {
    await db.update(j).set({ openCheckedAt: now }).where(inArray(j.id, askedIds.slice(i, i + 500)));
  }
  const closedLinks = [...verdicts.values()].filter((v) => v === "closed").length;
  return { checked: verdicts.size, closed: closedLinks };
}
