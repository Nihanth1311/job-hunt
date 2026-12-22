import "server-only";
import type { RawJob } from "@/shared/core/analyze";
import { htmlToText } from "@/shared/core/text";
import { DETAIL_LIMIT, getJson, getText, inBatches, isRecent, pause, postJson, TECH_TITLE, type Reader } from "./shared";

// Employers with a careers site of their own (like Amazon and Google in bigtech.ts), one reader each.

/** The value of a JSON array that starts at `from` in a page's text: reads to its matching "]". */
function jsonArrayAt(text: string, from: number): unknown[] {
  let depth = 0;
  let quoted = false;
  for (let i = from; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === "\\") i++;
      else if (ch === '"') quoted = false;
    } else if (ch === '"') quoted = true;
    else if (ch === "[") depth++;
    else if (ch === "]" && --depth === 0) return JSON.parse(text.slice(from, i + 1)) as unknown[];
  }
  throw new Error("the page's job list is cut off");
}

// ---------- Apple (jobs.apple.com) ----------

interface AppleJob {
  id: string;
  positionId: string;
  postingTitle: string;
  transformedPostingTitle?: string;
  postDateInGMT?: string;
  jobSummary?: string;
  homeOffice?: boolean;
  locations?: { name?: string; city?: string; countryName?: string }[];
}
interface AppleDetail {
  jobSummary?: string;
  description?: string;
  responsibilities?: string;
  minimumQualifications?: string;
  preferredQualifications?: string;
}

/** Apple's pages carry their data as JSON inside a JSON string, for the browser to start from. */
function appleData<T>(html: string): T {
  const m = html.match(/__staticRouterHydrationData\s*=\s*JSON\.parse\(("(?:[^"\\]|\\.)*")\)/);
  if (!m) throw new Error("couldn't read Apple's page (its layout may have changed)");
  return (JSON.parse(JSON.parse(m[1]) as string) as { loaderData: T }).loaderData;
}

/** India roles, newest first, 20 a page. "PIPE-" entries are always-open pools whose date is always today: left out. */
export const readApple: Reader = async ({ company, known }) => {
  const found: AppleJob[] = [];
  for (let page = 1; page <= 10; page++) {
    const html = await getText(`https://jobs.apple.com/en-in/search?location=india-INDC&sort=newest&page=${page}`);
    const list = appleData<{ search?: { searchResults?: AppleJob[] } }>(html).search?.searchResults ?? [];
    const dated = list.filter((j) => !j.id.startsWith("PIPE-"));
    found.push(...dated.filter((j) => isRecent(new Date(j.postDateInGMT ?? NaN))));
    if (list.length < 20 || dated.some((j) => !isRecent(new Date(j.postDateInGMT ?? NaN)))) break;
    await pause(400);
  }
  const wanted = found.filter((j) => TECH_TITLE.test(j.postingTitle) && !known("apple", j.positionId)).slice(0, DETAIL_LIMIT);
  const results = await inBatches(wanted, 3, async (j): Promise<RawJob> => {
    const url = `https://jobs.apple.com/en-in/details/${j.positionId}/${j.transformedPostingTitle ?? ""}`;
    const d = appleData<{ jobDetails?: { jobsData?: AppleDetail } }>(await getText(url)).jobDetails?.jobsData ?? {};
    return {
      source: "apple",
      externalId: j.positionId,
      title: j.postingTitle.trim(),
      company: company.name,
      location: (j.locations ?? []).map((l) => [l.city || l.name, l.countryName].filter(Boolean).join(", ")).join(" · ") || "India",
      isRemote: Boolean(j.homeOffice),
      url,
      companyUrl: url,
      description: [
        d.jobSummary ?? j.jobSummary,
        d.description,
        d.responsibilities && `Responsibilities\n${d.responsibilities}`,
        d.minimumQualifications && `Minimum qualifications\n${d.minimumQualifications}`,
        d.preferredQualifications && `Preferred qualifications\n${d.preferredQualifications}`,
      ]
        .map((s) => htmlToText(s ?? ""))
        .filter(Boolean)
        .join("\n\n"),
      postedAt: new Date(j.postDateInGMT!),
    };
  });
  return results.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
};

// ---------- IBM (careers.ibm.com) ----------

interface IbmHit {
  _source: {
    title: string;
    url: string;
    description?: string;
    dcdate?: string;
    /** Work type (Hybrid, Remote…) and place ("Bangalore, IN"). */
    field_keyword_17?: string;
    field_keyword_19?: string;
  };
}

/** India roles, newest first. IBM's search gives only the start of each description, so these are marked as previews. */
export const readIbm: Reader = async ({ company }) => {
  const jobs: RawJob[] = [];
  for (let from = 0; from < 500; from += 100) {
    const data = await postJson<{ hits?: { hits?: IbmHit[] } }>("https://www-api.ibm.com/search/api/v2", {
      appId: "careers",
      scopes: ["careers2"],
      query: { bool: { must: [] } },
      post_filter: { term: { field_keyword_05: "India" } },
      size: 100,
      from,
      sort: [{ dcdate: "desc" }],
      lang: "zz",
      localeSelector: {},
      _source: ["title", "url", "description", "dcdate", "field_keyword_17", "field_keyword_19"],
    });
    const list = data.hits?.hits ?? [];
    if (!from && !list.length) throw new Error("IBM's search returned no jobs");
    for (const { _source: j } of list) {
      const postedAt = new Date(j.dcdate ?? NaN);
      const id = j.url.match(/jobId=(\d+)/)?.[1];
      if (!id || !isRecent(postedAt)) continue;
      const place = (j.field_keyword_19 ?? "").replace(/,\s*IN$/, "");
      jobs.push({
        source: "ibm",
        externalId: id,
        title: j.title.trim(),
        company: company.name,
        location: place ? `${place}, India` : "India",
        isRemote: /remote/i.test(j.field_keyword_17 ?? ""),
        url: j.url,
        companyUrl: j.url,
        description: htmlToText(j.description ?? ""),
        descriptionIsPreview: true,
        postedAt,
      });
    }
    if (list.length < 100 || list.some((h) => !isRecent(new Date(h._source.dcdate ?? NaN)))) break;
    await pause(400);
  }
  return jobs;
};

// ---------- D. E. Shaw India (deshawindia.com) ----------

interface ShawJob {
  id: number;
  displayName: string;
  office?: { name: string }[];
  data: {
    jobUrl: string;
    activeOnJobsListing?: boolean;
    jobDescription?: Record<string, string | string[] | null>;
    jobMetadata?: { isExploratory?: boolean };
  };
}

/**
 * Every open role, from the data inside the listing page. No posting date: the "datePosted" on its
 * job pages is the moment you load the page, so it is ignored and the app says when it first saw the
 * job. "All positions in…" entries are general pools, not jobs. `internalJobs` in the same data
 * isn't shown on the site, so it is never read.
 */
export const readDeShaw: Reader = async ({ company }) => {
  const html = await getText("https://www.deshawindia.com/careers/work-with-us");
  const m = html.match(/id="__NEXT_DATA__"[^>]*>([^]*?)<\/script>/);
  const list = m && (JSON.parse(m[1]) as { props?: { pageProps?: { regularJobs?: ShawJob[] } } }).props?.pageProps?.regularJobs;
  if (!list?.length) throw new Error("couldn't read D. E. Shaw's jobs page (its layout may have changed)");
  return list
    .filter((j) => j.data.activeOnJobsListing && !j.data.jobMetadata?.isExploratory)
    .map((j): RawJob => {
      const url = `https://www.deshawindia.com/careers/${j.data.jobUrl.toLowerCase()}`;
      const d = j.data.jobDescription ?? {};
      return {
        source: "deshaw",
        externalId: String(j.id),
        title: j.displayName.trim(),
        company: company.name,
        location: [...(j.office ?? []).map((o) => o.name), "India"].join(", "),
        url,
        companyUrl: url,
        description: [d.websiteDescription, d.responsibilities ?? d.responsibilitiesHtml, d.peopleWeAreLookingFor ?? d.peopleWeAreLookingForHtml]
          .map((v) => htmlToText(Array.isArray(v) ? v.join("\n") : (v ?? "")))
          .filter(Boolean)
          .join("\n\n"),
        postedAt: null,
      };
    });
};

// ---------- Atlassian (atlassian.com/company/careers) ----------

interface AtlassianJob {
  fields: { id: string; title: string; category?: string; locations?: string[] };
}

/** Every open role in India, from the data inside the listing page: title and place only, with no date and no description. */
export const readAtlassian: Reader = async ({ company }) => {
  const html = await getText("https://www.atlassian.com/company/careers/all-jobs");
  const start = html.indexOf('"value":[', html.indexOf('"careersGallery"'));
  if (!html.includes('"careersGallery"') || start < 0) throw new Error("couldn't read Atlassian's jobs page (its layout may have changed)");
  return (jsonArrayAt(html, start + '"value":'.length) as AtlassianJob[]).flatMap(({ fields: j }): RawJob[] => {
    const places = (j.locations ?? []).filter((l) => /india/i.test(l));
    if (!places.length) return [];
    const url = `https://www.atlassian.com/company/careers/details/${j.id}`;
    return [
      {
        source: "atlassian",
        externalId: j.id,
        title: j.title.trim(),
        company: company.name,
        location: places.every((p) => /remote/i.test(p)) ? "Remote, India" : "Bengaluru, India",
        isRemote: places.some((p) => /remote/i.test(p)),
        url,
        companyUrl: url,
        description: j.category ? `Team: ${j.category}` : "",
        descriptionIsPreview: true,
        postedAt: null,
      },
    ];
  });
};

// ---------- HSBC and Netflix (an older Eightfold site) ----------

interface OldEightfoldJob {
  id: number;
  name: string;
  locations?: string[];
  t_create?: number;
  work_location_option?: string;
  job_description?: string;
  canonicalPositionUrl?: string;
}

/** key = "host|domain". The older address of Eightfold sites whose newer one (platforms.ts) is switched off. */
export const readEightfoldOld: Reader = async ({ company, known }) => {
  const [host, domain] = company.key.split("|");
  const found: OldEightfoldJob[] = [];
  for (let start = 0; start < 200; start += 10) {
    const data = await getJson<{ positions?: OldEightfoldJob[] }>(
      `https://${host}/api/apply/v2/jobs?domain=${domain}&location=India&start=${start}&num=10&sort_by=timestamp`,
    );
    const list = data.positions ?? [];
    found.push(...list);
    if (list.length < 10 || list.every((p) => !isRecent(new Date((p.t_create ?? NaN) * 1000)))) break;
    await pause(300);
  }
  const wanted = found
    .filter((p) => isRecent(new Date((p.t_create ?? NaN) * 1000)) && TECH_TITLE.test(p.name))
    .filter((p) => (p.locations ?? []).some((l) => /india/i.test(l)))
    .filter((p) => !known("eightfold", `${company.id}:${p.id}`))
    .slice(0, DETAIL_LIMIT);
  const results = await inBatches(wanted, 3, async (p): Promise<RawJob> => {
    const d = await getJson<OldEightfoldJob>(`https://${host}/api/apply/v2/jobs/${p.id}?domain=${domain}`);
    const url = p.canonicalPositionUrl ?? `https://${host}/careers/job/${p.id}`;
    const location = (p.locations ?? []).join(" · ");
    return {
      source: "eightfold",
      externalId: `${company.id}:${p.id}`,
      title: p.name.trim(),
      company: company.name,
      location,
      isRemote: /remote/i.test(`${p.work_location_option ?? ""} ${location}`),
      url,
      companyUrl: url,
      description: htmlToText(d.job_description ?? ""),
      postedAt: new Date(p.t_create! * 1000),
    };
  });
  return results.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
};
