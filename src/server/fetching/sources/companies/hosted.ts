import "server-only";
import type { RawJob } from "@/shared/core/analyze";
import { htmlToText } from "@/shared/core/text";
import { DETAIL_LIMIT, getJson, getText, inBatches, isRecent, pause, postJson, TECH_TITLE, type Reader } from "./shared";

// Three more hiring platforms, whose sites sit on the company's own address (careers.cisco.com,
// careers.synopsys.com, careers.sap.com). Phenom has a JSON address. TalentBrew and SuccessFactors
// send HTML; each of their job pages states its posting date for search engines, and that is the
// date used.

/** The first group of `re` in `html`, as plain text. */
const pick = (html: string, re: RegExp) => htmlToText(html.match(re)?.[1] ?? "").replace(/\s+/g, " ").trim();

// ---------- Phenom (Cisco, NTT DATA, GE HealthCare…) ----------

interface PhenomJob {
  jobId: string;
  jobSeqNo: string;
  title: string;
  postedDate?: string;
  dateCreated?: string;
  city?: string;
  location?: string;
  multi_location?: string[];
  RemoteType?: string;
  applyUrl?: string;
  description?: string;
}

/** The earlier of "posted" and "first listed": some companies move the posted date to today when they refresh an ad. */
function phenomDate(j: PhenomJob): Date | null {
  const times = [j.postedDate, j.dateCreated].map((d) => new Date(d ?? NaN).getTime()).filter(Number.isFinite);
  return j.postedDate && times.length ? new Date(Math.min(...times)) : null;
}

/** key = the careers site's host. India jobs, newest first, 100 at a time (up to 500), then each wanted job's description. */
export const readPhenom: Reader = async ({ company, known }) => {
  const host = company.key;
  const ask = <T>(body: object) =>
    postJson<T>(`https://${host}/widgets`, { lang: "en_global", deviceType: "desktop", country: "global", siteType: "external", ...body });

  const found: PhenomJob[] = [];
  for (let from = 0; from < 500; from += 100) {
    const data = await ask<{ refineSearch?: { data?: { jobs?: PhenomJob[] } } }>({
      pageName: "search-results",
      ddoKey: "refineSearch",
      from,
      size: 100,
      jobs: true,
      counts: true,
      all_fields: ["country"],
      selected_fields: { country: ["India"] },
      sort: { order: "desc", field: "postedDate" },
      keywords: "",
      global: true,
    });
    const list = data.refineSearch?.data?.jobs;
    if (!list) throw new Error("the site's job search didn't answer");
    found.push(...list);
    if (list.length < 100 || !isRecent(new Date(list[list.length - 1].postedDate ?? NaN))) break;
    await pause(300);
  }

  const wanted = found
    .filter((j) => isRecent(phenomDate(j)) && TECH_TITLE.test(j.title) && !known("phenom", `${company.id}:${j.jobId}`))
    .slice(0, DETAIL_LIMIT);
  const results = await inBatches(wanted, 4, async (j): Promise<RawJob> => {
    const data = await ask<{ jobDetail?: { data?: { job?: PhenomJob } } }>({ pageName: "job", ddoKey: "jobDetail", jobSeqNo: j.jobSeqNo, jobId: j.jobId });
    // Most of these companies take applications on Workday: link there, where autofill and the closed-job check work.
    const workday = j.applyUrl?.match(/^(https:\/\/[^/]+\.myworkdayjobs\.com\/.+?)\/apply\b/)?.[1];
    const url = workday ?? `https://${host}/global/en/job/${encodeURIComponent(j.jobId)}`;
    const location = (j.multi_location?.length ? j.multi_location : [j.location || [j.city, "India"].filter(Boolean).join(", ")]).join(" · ");
    return {
      source: "phenom",
      externalId: `${company.id}:${j.jobId}`,
      title: j.title.trim(),
      company: company.name,
      location,
      isRemote: /remote/i.test(`${j.RemoteType ?? ""} ${location}`),
      url,
      companyUrl: url,
      description: htmlToText(data.jobDetail?.data?.job?.description ?? ""),
      postedAt: phenomDate(j),
    };
  });
  return results.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
};

// ---------- Job pages without a date in the list ----------

interface Listed {
  id: string;
  path: string;
  title: string;
}

/**
 * Open listed jobs (likely newest first) a few at a time until DETAIL_LIMIT recent ones are read, or
 * a whole batch is too old. `read` returns null for a job that is too old.
 */
async function readNewest(jobs: Listed[], read: (job: Listed) => Promise<RawJob | null>): Promise<RawJob[]> {
  const out: RawJob[] = [];
  let failed: unknown;
  for (let i = 0; i < jobs.length && i < 60 && out.length < DETAIL_LIMIT; i += 5) {
    const batch = await Promise.allSettled(jobs.slice(i, i + 5).map(read));
    const answered = batch.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
    failed ??= batch.find((r) => r.status === "rejected")?.reason;
    out.push(...answered.filter((j) => j !== null));
    if (answered.length && answered.every((j) => j === null)) break;
    await pause(300);
  }
  if (!out.length && failed) throw failed;
  return out;
}

// ---------- TalentBrew (Synopsys, Arm, Intuit, UnitedHealth…) ----------

interface JobPosting {
  title?: string;
  datePosted?: string;
  description?: string;
  jobLocationType?: string;
  jobLocation?: Place | Place[];
}
interface Place {
  address?: { addressLocality?: string; addressRegion?: string; addressCountry?: string | { name?: string } };
}

/** key = the careers site's host. 1269750 is India's number in GeoNames, the place list every TalentBrew site uses. */
export const readTalentBrew: Reader = async ({ company, known }) => {
  const host = company.key;
  const India = "1269750";
  const listed = new Map<string, Listed>();
  for (let page = 1; page <= 5; page++) {
    const query = new URLSearchParams({
      ActiveFacetID: India,
      // Without these two, some sites answer with a whole HTML page.
      FacetTerm: India,
      FacetType: "2",
      CurrentPage: String(page),
      RecordsPerPage: "100",
      Distance: "50",
      Keywords: "",
      Location: "",
      SortCriteria: "0",
      SortDirection: "0",
      SearchType: "3",
      ResultsType: "0",
      SearchResultsModuleName: "Search Results",
      SearchFiltersModuleName: "Search Filters",
      "FacetFilters[0].ID": India,
      "FacetFilters[0].FacetType": "2",
      "FacetFilters[0].Display": "India",
      "FacetFilters[0].IsApplied": "true",
      "FacetFilters[0].FieldName": "",
    });
    const { results = "" } = await getJson<{ results?: string }>(`https://${host}/search-jobs/results?${query}`, {
      "x-requested-with": "XMLHttpRequest",
    });
    const before = listed.size;
    for (const m of results.matchAll(/<a\b[^>]*href="([^"]*\/job\/[^"]*\/(\d+))"[^>]*>([^]*?)<\/a>/g)) {
      // The title is the link's heading; some sites have the title alone in the link.
      const title = pick(m[3], /<h\d[^>]*>([^]*?)<\/h\d>/) || pick(m[3], /^([^]*)$/);
      if (title && !listed.has(m[2])) listed.set(m[2], { id: m[2], path: m[1], title });
    }
    if (listed.size - before < 100) break;
    await pause(300);
  }

  // Job numbers go up over time, so the highest are the newest.
  const jobs = [...listed.values()]
    .filter((j) => TECH_TITLE.test(j.title) && !known("talentbrew", `${company.id}:${j.id}`))
    .sort((a, b) => Number(b.id) - Number(a.id));
  return readNewest(jobs, async (j) => {
    const url = new URL(j.path, `https://${host}`).href;
    const html = await getText(url);
    let info: JobPosting | undefined;
    for (const m of html.matchAll(/<script[^>]*application\/ld\+json[^>]*>([^]*?)<\/script>/g)) {
      try {
        const data = JSON.parse(m[1]) as JobPosting & { "@type"?: string };
        if (data["@type"] === "JobPosting") info = data;
      } catch {}
    }
    if (!info) throw new Error("couldn't read the site's job pages");
    const postedAt = new Date(info.datePosted ?? NaN);
    if (!isRecent(postedAt)) return null;
    const location = [info.jobLocation ?? []]
      .flat()
      .map(({ address: a }) =>
        [a?.addressLocality, a?.addressRegion, typeof a?.addressCountry === "string" ? a.addressCountry : a?.addressCountry?.name].filter(Boolean).join(", "),
      )
      .filter(Boolean)
      .join(" · ");
    return {
      source: "talentbrew",
      externalId: `${company.id}:${j.id}`,
      title: j.title,
      company: company.name,
      location: location || "India",
      isRemote: info.jobLocationType === "TELECOMMUTE",
      url,
      companyUrl: url,
      description: htmlToText(info.description ?? ""),
      postedAt,
    };
  });
};

// ---------- SAP SuccessFactors (SAP, Capgemini, EY, NetApp…) ----------

/** key = the careers site's host. India jobs, newest first, up to 5 pages; then each wanted job's page. */
export const readSuccessFactors: Reader = async ({ company, known }) => {
  const host = company.key;
  const listed = new Map<string, Listed & { location: string; date?: string }>();
  for (let page = 0, start = 0; page < 5; page++) {
    const html = await getText(
      `https://${host}/search/?q=&locationsearch=India&sortColumn=referencedate&sortDirection=desc&startrow=${start}`,
    );
    const rows = html.split('class="data-row"').slice(1);
    if (!page && !rows.length) throw new Error("couldn't read the site's job list");
    for (const row of rows) {
      const m = row.match(/<a\b[^>]*href="([^"]*\/job\/[^"]*\/(\d+)\/?)"[^>]*>([^]*?)<\/a>/);
      if (m) listed.set(m[2], { id: m[2], path: m[1], title: pick(m[3], /^([^]*)$/), location: pick(row, /class="jobLocation">([^<]*)/), date: pick(row, /class="jobDate[^>]*>([^<]*)/) });
    }
    start += rows.length;
    const total = Number(html.match(/paginationLabel[^>]*>[^]*?of\s*<b>([\d,.]+)/)?.[1].replace(/\D/g, "") ?? 0);
    if (!rows.length || start >= total) break;
    await pause(400);
  }

  const jobs = [...listed.values()].filter((j) => TECH_TITLE.test(j.title) && !known("successfactors", `${company.id}:${j.id}`));
  return readNewest(jobs, async (j) => {
    const url = new URL(j.path, `https://${host}`).href;
    const html = await getText(url);
    const stated = html.match(/itemprop="datePosted"[^>]*content="([^"]*)"/)?.[1] || listed.get(j.id)!.date; // some give it only in the list
    if (!stated) throw new Error("the site's job pages give no posting date");
    const postedAt = new Date(stated);
    if (!isRecent(postedAt)) return null;
    // The description ends where the page's "apply" and footer parts begin.
    const body = html.slice(html.indexOf('class="jobdescription"')).replace(/^[^>]*>/, "");
    const end = body.search(/class="(?:applylink|jobColumnOne|similarJobs|keywordsearch)|id="footer|<footer/i);
    return {
      source: "successfactors",
      externalId: `${company.id}:${j.id}`,
      title: j.title,
      company: company.name,
      // "Bangalore, KA, IN, 560066" → "Bangalore, KA, India"
      location: listed.get(j.id)!.location.replace(/,\s*IN\b.*$/, ", India") || "India",
      url,
      companyUrl: url,
      description: htmlToText(end > 0 ? body.slice(0, end).replace(/<[^>]*$/, "") : body.slice(0, 40_000)),
      postedAt,
    };
  });
};
