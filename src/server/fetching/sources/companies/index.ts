import "server-only";
import { sql } from "drizzle-orm";
import type { RawJob } from "@/shared/core/analyze";
import { getDb, schema } from "../../../db";
import { getPreferences, getState, GLOBAL, setState } from "../../../services/settings";
import type { Preferences } from "@/shared/types";
import { ashbyBoard, greenhouseBoard, leverBoard } from "../careers";
import type { JobSource } from "..";
import { readAmazon, readGoogle } from "./bigtech";
import { readEightfold, readOracle, readSmartRecruiters } from "./platforms";
import { COMPANIES, type Company, type Platform } from "./registry";
import { readPhenom, readSuccessFactors, readTalentBrew } from "./hosted";
import { inPool, isRecent, TECH_TITLE, type Reader } from "./shared";
import { readApple, readAtlassian, readDeShaw, readEightfoldOld, readIbm } from "./sites";
import { readWorkday } from "./workday";

// Jobs straight from big companies' own careers sites. Rules that keep the feed honest:
//   - the date is the company's own posting date, never "when we first saw it";
//   - older than 30 days → left out, and so is a job with no date, except at the companies marked
//     UNDATED, whose sites never give one: the app says when it first saw those ("seen 2d ago");
//   - only roles in India with a software / data / cloud / test title.
//
// How it's organised: registry.ts lists the companies and which hiring platform each one's
// careers site runs on. Each platform has one "reader" (READERS below) that knows that
// platform's public JSON addresses. So adding a company on a known platform is one line in the
// registry; a new platform needs a new reader.

/** Greenhouse, Lever and Ashby readers already exist for "Career pages"; reuse them with the registry's name. */
const board =
  (load: (slug: string) => Promise<RawJob[]>): Reader =>
  async ({ company }) =>
    (await load(company.key)).map((j) => ({ ...j, company: company.name }));

const READERS: Record<Platform, Reader> = {
  workday: readWorkday,
  amazon: readAmazon,
  google: readGoogle,
  oracle: readOracle,
  eightfold: readEightfold,
  smartrecruiters: readSmartRecruiters,
  phenom: readPhenom,
  talentbrew: readTalentBrew,
  successfactors: readSuccessFactors,
  "eightfold-old": readEightfoldOld,
  apple: readApple,
  ibm: readIbm,
  deshaw: readDeShaw,
  atlassian: readAtlassian,
  greenhouse: board(greenhouseBoard),
  lever: board(leverBoard),
  ashby: board(ashbyBoard),
};

/** Careers sites that never say when a job was posted. */
const UNDATED = new Set<Platform>(["deshaw", "atlassian"]);

/** How many companies are read at once. A platform goes in the first lane that names it; the last takes the rest. */
const LANES: { platforms?: Platform[]; atOnce: number }[] = [
  // All of a platform's sites share one rate limit.
  { platforms: ["workday"], atOnce: 4 },
  { platforms: ["eightfold", "eightfold-old"], atOnce: 2 },
  // These boards send every job in the world with its full text (up to 90 MB in memory each), and the
  // free server has 512 MB in all.
  { platforms: ["greenhouse", "lever", "ashby"], atOnce: 2 },
  { atOnce: 4 },
];

/** How each company's last check went, for the Companies list in Settings. */
export interface CompanyHealth {
  at: string;
  ok: boolean;
  /** Recent India tech jobs this check returned that weren't in the shared pool yet. */
  added: number;
  error?: string;
}
export type HealthMap = Record<string, CompanyHealth>;

/** Everyone follows every company unless they switched it off: only the "skipped" ids are stored. */
export const followedCompanies = (prefs: Preferences): Company[] =>
  COMPANIES.filter((co) => !prefs.skippedCompanies.includes(co.id));

export const getCompanyHealth = async (): Promise<HealthMap> => (await getState<HealthMap>(GLOBAL, "companyHealth")) ?? {};

/** Companies at least one person follows: the shared fetch reads each of these once. */
async function followedByAnyone(): Promise<Company[]> {
  const db = await getDb();
  const users = await db.select({ id: schema.users.id }).from(schema.users);
  const ids = new Set<string>();
  for (const u of users) for (const co of followedCompanies(await getPreferences(u.id))) ids.add(co.id);
  return COMPANIES.filter((co) => ids.has(co.id));
}

export const companies: JobSource = {
  id: "companies",
  label: "Company careers sites",
  scope: "shared",
  configured: () => true,
  async fetch({ save }) {
    const list = await followedByAnyone();
    if (!list.length) return [];
    const db = await getDb();
    // Jobs already in the shared pool don't need their pages fetched again.
    // One saved with only part of its description is read again, in case the full text is there now.
    const pool = await db
      .select({ key: schema.rawJobs.sourceKey, preview: sql<boolean>`coalesce((${schema.rawJobs.data}->>'descriptionIsPreview')::boolean, false)` })
      .from(schema.rawJobs);
    const have = new Map(pool.map((r) => [r.key, r.preview ? "preview" : "full"]));
    const known = (source: string, externalId: string) => have.get(`${source}:${externalId}`) === "full";
    /** New to the pool, or the full text of a job the pool has only a preview of. */
    const adds = (j: RawJob) => {
      const saved = have.get(`${j.source}:${j.externalId}`);
      return !saved || (saved === "preview" && !j.descriptionIsPreview);
    };

    const health = await getCompanyHealth();
    const at = new Date().toISOString();
    // Each group of platforms is a lane of its own, several companies at a time (LANES). One company
    // failing (site down, layout changed) never stops the others: each result is collected as
    // "fulfilled" or "rejected".
    const read = async (company: Company) => {
      const raw = await READERS[company.platform]({ company, known });
      const jobs = raw
        .filter((j) => (isRecent(j.postedAt) || (!j.postedAt && UNDATED.has(company.platform))) && TECH_TITLE.test(j.title) && adds(j))
        .map((j) => ({ ...j, companyId: company.id }));
      // Saved company by company: a deploy or restart halfway loses only the companies not read yet.
      await save?.(jobs);
      return jobs;
    };
    const lanes = new Map<number, Company[]>();
    for (const co of list) {
      const lane = LANES.findIndex((l) => !l.platforms || l.platforms.includes(co.platform));
      lanes.set(lane, [...(lanes.get(lane) ?? []), co]);
    }
    const order = [...lanes.values()].flat();
    const results = (await Promise.all([...lanes].map(([lane, cos]) => inPool(cos, LANES[lane].atOnce, read)))).flat();

    // Gather the jobs, and note how each company's check went (shown in Settings → Companies).
    const jobs: RawJob[] = [];
    results.forEach((r, i) => {
      const co = order[i];
      if (r.status === "fulfilled") {
        jobs.push(...r.value);
        health[co.id] = { at, ok: true, added: r.value.length };
      } else {
        const error = r.reason instanceof Error ? r.reason.message : String(r.reason);
        health[co.id] = { at, ok: false, added: 0, error: error.slice(0, 160) };
        console.warn(`[companies] ${co.name}: ${error}`);
      }
    });
    await setState(GLOBAL, "companyHealth", health);

    if (!jobs.length && results.every((r) => r.status === "rejected")) throw new Error("No company site answered");
    return jobs;
  },
};
