// Words and shapes the whole app shares. Two lists look alike but mean different things:
//   Track:    which of YOUR base resumes to use (one per role type you apply as).
//   Category: what kind of role a JOB is. It has three more values than Track: "sde" (general
//             software roles), "internship" and "other" (not a role this app matches you to).

export const TRACKS = ["frontend", "backend", "fullstack", "devops", "data", "security"] as const;
export type Track = (typeof TRACKS)[number];

export const TRACK_LABEL: Record<Track, string> = {
  frontend: "Frontend",
  backend: "Backend",
  fullstack: "Full Stack",
  devops: "DevOps",
  data: "Data Science",
  security: "Cybersecurity",
};

/** The job title you present yourself as on that track's resume. */
export const TRACK_TITLE: Record<Track, string> = {
  frontend: "Frontend Developer",
  backend: "Backend Developer",
  fullstack: "Full Stack Developer",
  devops: "DevOps Engineer",
  data: "Data Scientist",
  security: "Cybersecurity Engineer",
};

/** Short names for resume titles: "FE · Stripe · Frontend Engineer". */
export const TRACK_SHORT: Record<Track, string> = {
  frontend: "FE",
  backend: "BE",
  fullstack: "FS",
  devops: "DevOps",
  data: "DS",
  security: "Sec",
};

/**
 * A resume's name: role type, then company and job title when it was made for a job
 * ("FE · Stripe · Frontend Engineer"), else what it is ("BE · Base"). The company and title are
 * written into the name, so it still says what it was for after the job itself is deleted.
 */
export function resumeName(track: string, job?: { company: string; title: string } | null, otherwise = "Base"): string {
  const short = TRACK_SHORT[track as Track] ?? track;
  if (job?.company) return [short, job.company.trim(), job.title.trim().slice(0, 70)].filter(Boolean).join(" · ");
  return `${short} · ${otherwise.trim() || "Base"}`;
}

/**
 * What a saved resume is: the PDF you uploaded, LaTeX we compile to a PDF, or plain text. The
 * screens offer Print for a text resume; when one is chosen for autofill it's laid out as LaTeX
 * and compiled too (getResumePdf).
 */
export type ResumeKind = "upload" | "latex" | "text";

export const CATEGORIES = ["fullstack", "frontend", "backend", "devops", "data", "security", "sde", "internship", "other"] as const;
export type Category = (typeof CATEGORIES)[number];

export const CATEGORY_LABEL: Record<Category, string> = {
  fullstack: "Full Stack",
  frontend: "Frontend",
  backend: "Backend",
  devops: "DevOps",
  data: "Data Science",
  security: "Cybersecurity",
  sde: "SDE",
  internship: "Internship",
  other: "Other",
};

/** A job's pay against your salary floor: at or above it, maybe (the range reaches it), below it, or not stated. */
export type SalaryBucket = "meets" | "possible" | "below" | "unknown";

export const APP_STATUSES = [
  "saved",
  "applied",
  "assessment",
  "interview",
  "offer",
  "rejected",
] as const;
export type AppStatus = (typeof APP_STATUSES)[number];

export const STATUS_LABEL: Record<AppStatus, string> = {
  saved: "Saved",
  applied: "Applied",
  assessment: "Assessment",
  interview: "Interview",
  offer: "Offer",
  rejected: "Rejected",
};

export const SKILL_GROUPS = ["frontend", "backend", "devops", "data", "security", "other"] as const;
export type SkillGroup = (typeof SKILL_GROUPS)[number];

export interface Profile {
  name: string;
  email: string;
  phone: string;
  location: string;
  /** One link per line (LinkedIn, GitHub, portfolio). */
  links: string;
  yearsExperience: number;
  skills: Record<SkillGroup, string[]>;
  /** Your full, honest resume. Every tailored version is built from this. */
  masterResume: string;
  /** Private context for Claude only. Never shown on any resume. */
  claudeNotes: string;
  /** Old notes on what you did in each role. No longer shown or sent to Claude; kept so a save doesn't erase them. */
  workNotes: string;
  /** Facts every resume must get exactly right (roles and dates): they override any resume text. */
  resumeFacts: string;
  /** Where the "Open Claude" buttons go: a Claude Project link or claude.ai/new. */
  claudeUrl: string;
}

export interface Preferences {
  salaryFloorLpa: number;
  maxExperience: number;
  showUnknownSalary: boolean;
  /** Preferred cities. Empty = anywhere in India. */
  locations: string[];
  searchQueries: string[];
  /** Extra company career pages beyond the built-in list, e.g. "lever:meesho". */
  careerPages: string[];
  /** Companies from the built-in list you've switched off (ids from server/fetching/sources/companies/registry.ts). */
  skippedCompanies: string[];
  fetchIntervalHours: number;
  jsearchQueriesPerDay: number;
  morningDigest: boolean;
  /** Send an instant Telegram alert for new jobs scoring at least this. 0 = off. */
  instantAlertScore: number;
}

export const DEFAULT_PROFILE: Profile = {
  name: "",
  email: "",
  phone: "",
  location: "",
  links: "",
  yearsExperience: 1,
  skills: { frontend: [], backend: [], devops: [], data: [], security: [], other: [] },
  masterResume: "",
  claudeNotes: "",
  workNotes: "",
  resumeFacts: "",
  claudeUrl: "https://claude.ai/new",
};

export const DEFAULT_PREFERENCES: Preferences = {
  salaryFloorLpa: 10,
  maxExperience: 2,
  showUnknownSalary: true,
  locations: [],
  searchQueries: [
    "software engineer",
    "full stack developer",
    "frontend developer",
    "backend developer",
    "devops engineer",
  ],
  // Empty by default: the built-in company list (server/fetching/sources/companies/registry.ts) covers the usual ones.
  careerPages: [],
  skippedCompanies: [],
  fetchIntervalHours: 3,
  // 5 searches a day ≈ 150 requests a month, inside the JSearch free plan (200).
  jsearchQueriesPerDay: 5,
  morningDigest: true,
  instantAlertScore: 80,
};

// ---------- What the server hands to the screens ----------
// Defined here (not next to the server code that fills them) so the frontend never imports a
// backend file. The server imports these same types.

/** One source's part in a fetch (company careers sites, Google Jobs, …). */
export interface SourceResult {
  id: string;
  label: string;
  status: "ok" | "error" | "skipped";
  fetched: number;
  inserted: number;
  message?: string;
}

/** What one fetch did, for the "Fetch now" panel. */
export interface FetchSummary {
  startedAt: string;
  inserted: number;
  sources: SourceResult[];
  /** Stopped early with "Cancel"; jobs added before that are kept. */
  cancelled?: boolean;
}

/** The outcome of someone's last "Fetch now", kept so the app can show it after they come back. */
export interface ManualFetchResult {
  startedAt: string;
  finishedAt: string;
  summary?: FetchSummary;
  error?: string;
}

/** Answer to "is my fetch running, and how did the last one end?" (GET /api/fetch). */
export interface FetchStatus {
  /** Their fetch is running right now; when it started. */
  running: string | null;
  last: ManualFetchResult | null;
}

/** "ready": only jobs you can apply to now. "worth": anything not ruled out (ready + worth checking). */
export type PushMode = "ready" | "worth";

/** One phone notification the server sent, for Settings → Recently sent. */
export interface PushLogEntry {
  at: string;
  title: string;
  /** Devices Apple/Google accepted it for, out of `of`. */
  sent: number;
  of: number;
  problems: string[];
}

// Rows from the database, as the screens receive them. `export type` is erased when the app is
// built, so this brings no server code into the browser; it only names the shapes.
export type { Application, ApplicationEvent, Job, ResumeVersion } from "@/server/db/schema";
import type { Job } from "@/server/db/schema";

/**
 * A job as the Jobs list receives it: everything except the description (the bulk of the data;
 * the card loads it when "Details" is opened), plus whether there is one.
 */
export type JobListItem = Omit<Job, "description"> & { hasDescription: boolean };
