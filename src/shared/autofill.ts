// Autofill: the rules both sides share. The site uses them to decide which jobs can be
// autofilled and to describe the answers bank; the laptop helper (helper/) uses them to
// decide what goes in each field of a real application form. Pure logic: no database, no browser.

import { isJobBoard } from "./core/links";
import type { Profile } from "./types";

// ---------- Which forms ----------

/**
 * greenhouse, lever, ashby: one-page forms, filled in one go.
 * workday: an account per company; you sign in, then it fills page after page up to Review.
 * site: any other company careers site; you move through it, each form page is filled as it appears.
 */
export const AUTOFILL_PLATFORMS = ["greenhouse", "lever", "ashby", "workday", "site", "board"] as const;
export type AutofillPlatform = (typeof AUTOFILL_PLATFORMS)[number];

export const PLATFORM_LABEL: Record<AutofillPlatform, string> = {
  greenhouse: "Greenhouse",
  lever: "Lever",
  ashby: "Ashby",
  workday: "Workday",
  site: "company careers site",
  board: "job board",
};

/** Forms the helper moves through page by page. */
export const MULTI_PAGE: AutofillPlatform[] = ["workday", "site", "board"];

export const applyUrlFor = (platform: AutofillPlatform, slug: string, id: string) => {
  const s = encodeURIComponent(slug);
  const i = encodeURIComponent(id);
  // Greenhouse's standalone form. Not job-boards.greenhouse.io/<board>/jobs/<id>: many companies
  // (Rubrik, Stripe, Databricks…) set that address to redirect to their own careers site, where
  // the form is their own build and some sites turn automated browsers away.
  if (platform === "greenhouse") return `https://job-boards.greenhouse.io/embed/job_app?for=${s}&token=${i}`;
  if (platform === "lever") return `https://jobs.lever.co/${s}/${i}/apply`;
  return `https://jobs.ashbyhq.com/${s}/${i}/application`;
};

/**
 * The application form to open for a job, or null when autofill can't do that site.
 * Decided from the job's links, company link first:
 *   1. a Greenhouse, Lever or Ashby address → that board's own application form;
 *   2. a Workday address → opened as it is (the helper presses Apply);
 *   3. any other site that isn't a job board → guided mode;
 *   4. only job-board links (LinkedIn, Naukri, Indeed…) → the board's page, opened for you. Their
 *      terms forbid automating them, so nothing there is pressed or filled: you press Apply, and the
 *      company site it leads to is filled as usual.
 * A board job whose posting lives on the company's own domain (stripe.com/jobs/…) falls under
 * rule 3: the job row doesn't keep the board's name and id, so its form can't be worked out.
 */
export function applyTarget(job: { url: string; companyUrl: string | null }): { platform: AutofillPlatform; url: string } | null {
  const links = [job.companyUrl, job.url].filter((l): l is string => !!l && /^https?:\/\//i.test(l));
  for (const link of links) {
    const found = boardFromUrl(link);
    if (found) return found;
  }
  const workday = links.find((l) => /(^|\.)(myworkdayjobs|myworkdaysite)\.com$/i.test(hostname(l)));
  if (workday) return { platform: "workday", url: workday };
  const site = links.find((l) => !isJobBoard(l));
  if (site) return { platform: "site", url: site };
  const board = links[0];
  return board ? { platform: "board", url: board } : null;
}

const hostname = (link: string) => {
  try {
    return new URL(link).hostname.toLowerCase();
  } catch {
    return "";
  }
};

/**
 * A Greenhouse, Lever or Ashby posting address → its application form. The board name and job id
 * are read from the path (boards.greenhouse.io/<board>/jobs/<id>, jobs.lever.co/<board>/<id>,
 * jobs.ashbyhq.com/<board>/<id>) or, for Greenhouse's embedded form, from ?for=<board>&token=<id>.
 */
function boardFromUrl(link: string | null | undefined): { platform: AutofillPlatform; url: string } | null {
  if (!link) return null;
  let u: URL;
  try {
    u = new URL(link);
  } catch {
    return null;
  }
  const host = u.hostname.toLowerCase();
  const parts = u.pathname.split("/").filter(Boolean);
  if (/(^|\.)greenhouse\.io$/.test(host)) {
    const embed = u.searchParams.get("for") && u.searchParams.get("token");
    if (embed) return { platform: "greenhouse", url: applyUrlFor("greenhouse", u.searchParams.get("for")!, u.searchParams.get("token")!) };
    if (parts.length >= 3 && parts[1] === "jobs") return { platform: "greenhouse", url: applyUrlFor("greenhouse", parts[0], parts[2]) };
  }
  if (/(^|\.)lever\.co$/.test(host) && parts.length >= 2) return { platform: "lever", url: applyUrlFor("lever", parts[0], parts[1]) };
  if (host === "jobs.ashbyhq.com" && parts.length >= 2) return { platform: "ashby", url: applyUrlFor("ashby", parts[0], parts[1]) };
  return null;
}

// ---------- Your answers bank ----------

export interface AnswerField {
  key: string;
  label: string;
  /** Which part of Profile → Application answers it sits in. */
  group: AnswerGroup;
  placeholder?: string;
  /** Shown as a dropdown when set. */
  options?: string[];
  /** The usual answer, used until you change it (shown pre-selected on the Profile page). */
  default?: string;
  /** "date": kept as YYYY-MM-DD and written in whatever format each form wants. "lines": a box with one entry per line. */
  type?: "date" | "lines";
  hint?: string;
  /** Fine to leave empty: Tailor & Apply doesn't wait for it (e.g. no earlier jobs). */
  optional?: boolean;
}

export const ANSWER_GROUPS = ["Auto-apply", "About you", "Usual yes/no questions", "Job conditions", "Work", "Education", "Address", "Diversity"] as const;
export type AnswerGroup = (typeof ANSWER_GROUPS)[number];

const YES_NO = ["Yes", "No"];
const NO_YES = ["No", "Yes"];
const DECLINE = "Prefer not to say";

/** Questions application forms ask again and again. Your contact details come from About you. */
export const ANSWER_FIELDS: AnswerField[] = [
  {
    key: "agreeForMe",
    label: "Tick agreement and consent boxes for you?",
    group: "Auto-apply",
    options: YES_NO,
    hint: "“I certify the information is true”, “I agree to the privacy notice”, signing by typing your name. No: those come to you.",
  },

  { key: "dob", label: "Date of birth", group: "About you", type: "date" },
  { key: "nationality", label: "Nationality", group: "About you", default: "Indian" },
  { key: "languages", label: "Languages you speak", group: "About you", default: "English", placeholder: "English, Hindi, Telugu", hint: "Workday's Languages section gets one entry each, marked fluent." },
  { key: "maritalStatus", label: "Marital status", group: "About you", options: ["Single", "Married", DECLINE] },
  { key: "passport", label: "Have a valid passport?", group: "About you", options: YES_NO },
  { key: "howHeard", label: "How you heard about jobs", group: "About you", default: "Company careers site", hint: "Matched to each form's wording, e.g. “Barclays Careers Website”." },

  { key: "workAuthorization", label: "Authorised to work in India?", group: "Usual yes/no questions", options: YES_NO, default: "Yes" },
  { key: "needsSponsorship", label: "Need visa sponsorship?", group: "Usual yes/no questions", options: NO_YES, default: "No" },
  { key: "workedHereBefore", label: "Worked at the company you're applying to before?", group: "Usual yes/no questions", options: NO_YES, default: "No", hint: "If you have worked at one, Remember a different answer for that company when it asks." },
  { key: "appliedBefore", label: "Applied to the same company before?", group: "Usual yes/no questions", options: NO_YES, default: "No" },
  { key: "relativesHere", label: "Relatives or family working at the company (now or before)?", group: "Usual yes/no questions", options: NO_YES, default: "No" },
  { key: "boundByAgreement", label: "Bound by a non-compete or employment agreement?", group: "Usual yes/no questions", options: NO_YES, default: "No" },
  { key: "governmentOfficial", label: "A government official, or related to one?", group: "Usual yes/no questions", options: NO_YES, default: "No" },
  { key: "criminalRecord", label: "Any criminal conviction?", group: "Usual yes/no questions", options: NO_YES, default: "No" },
  { key: "backgroundCheck", label: "OK with a background check?", group: "Usual yes/no questions", options: YES_NO, default: "Yes" },
  { key: "happyToContinue", label: "“Happy to continue with your application?” (ID match, screening)", group: "Usual yes/no questions", options: YES_NO, default: "Yes" },
  { key: "preventEmployment", label: "Any reason you can't take the job (legal, conflict of interest, contract)?", group: "Usual yes/no questions", options: NO_YES, default: "No" },
  { key: "auditorEmployed", label: "Worked for the company's auditor (e.g. KPMG) in the last 2 years?", group: "Usual yes/no questions", options: NO_YES, default: "No" },
  { key: "regulatoryAction", label: "Ever investigated or disciplined by a regulator?", group: "Usual yes/no questions", options: NO_YES, default: "No" },
  { key: "dismissed", label: "Ever dismissed for misconduct?", group: "Usual yes/no questions", options: NO_YES, default: "No" },
  { key: "needsAdjustment", label: "Need an adjustment (accommodation) during hiring?", group: "Usual yes/no questions", options: YES_NO, hint: "Your own answer: no pre-set." },
  { key: "connectedPerson", label: "Related to a company stakeholder (client, supplier, regulator, PEP)?", group: "Usual yes/no questions", options: NO_YES, default: "No" },
  { key: "armedForces", label: "Served in the armed forces (Army, Navy, Air Force) or defence, or a veteran?", group: "Usual yes/no questions", options: NO_YES, default: "No" },
  { key: "securityClearance", label: "Hold a government security clearance?", group: "Usual yes/no questions", options: NO_YES, default: "No" },
  { key: "otherWork", label: "Any other job, business or freelance work alongside (moonlighting)?", group: "Usual yes/no questions", options: NO_YES, default: "No" },
  { key: "referred", label: "Referred by an employee?", group: "Usual yes/no questions", options: NO_YES, default: "No" },
  { key: "backlogs", label: "Any active backlogs (arrears) in your degree?", group: "Usual yes/no questions", options: NO_YES, default: "No" },
  { key: "careerGap", label: "A gap in your education or career?", group: "Usual yes/no questions", options: NO_YES, default: "No" },

  { key: "willingToRelocate", label: "Willing to relocate?", group: "Job conditions", options: YES_NO },
  { key: "preferredLocations", label: "Cities you'd work in", group: "Job conditions", placeholder: "Hyderabad, Bengaluru, Remote" },
  { key: "openToOffice", label: "OK with hybrid or in-office work?", group: "Job conditions", options: YES_NO },
  { key: "openToShifts", label: "OK with shifts (night or rotational)?", group: "Job conditions", options: YES_NO },
  { key: "weekends", label: "OK working weekends when needed?", group: "Job conditions", options: YES_NO },
  { key: "travel", label: "OK travelling for work?", group: "Job conditions", options: YES_NO },
  { key: "bond", label: "OK signing a service agreement or bond?", group: "Job conditions", options: YES_NO },
  { key: "contractRole", label: "Open to contract or temporary roles?", group: "Job conditions", options: YES_NO },
  { key: "remoteSetup", label: "Own laptop and stable internet (for remote work)?", group: "Job conditions", options: YES_NO, default: "Yes" },
  { key: "salaryRangeOk", label: "OK with the salary range a posting states?", group: "Job conditions", options: YES_NO, default: "Yes" },
  { key: "servingNotice", label: "Serving your notice period now?", group: "Job conditions", options: NO_YES, default: "No" },
  { key: "otherOffers", label: "Holding other job offers?", group: "Job conditions", options: NO_YES, default: "No" },

  { key: "currentCompany", label: "Current company", group: "Work", hint: "Empty if you're not working now.", optional: true },
  { key: "currentTitle", label: "Current job title", group: "Work" },
  { key: "currentSince", label: "Started current job (month and year)", group: "Work", placeholder: "Jul 2023" },
  {
    key: "pastJobs",
    label: "Earlier jobs and internships",
    group: "Work",
    type: "lines",
    placeholder: "Summer Intern | Genpact | May 2025 | Jun 2025",
    hint: "One per line, newest first: title | company | from | to (| city). Workday's Work Experience gets these after your current job.",
    optional: true,
  },
  { key: "industry", label: "Industry you work in", group: "Work", placeholder: "Information Technology" },
  { key: "noticePeriod", label: "Notice period", group: "Work", placeholder: "Immediate, 30 days, 60 days…" },
  { key: "earliestStart", label: "Earliest start date", group: "Work", placeholder: "Immediately, or 1 March 2027" },
  { key: "currentCtc", label: "Current CTC (LPA)", group: "Work", placeholder: "8", hint: "Left blank, salary questions are asked each time." },
  { key: "expectedCtc", label: "Expected CTC (LPA)", group: "Work", placeholder: "12" },

  { key: "college", label: "College or university", group: "Education" },
  { key: "degree", label: "Degree", group: "Education", placeholder: "B.Tech" },
  { key: "discipline", label: "Branch or major", group: "Education", placeholder: "Computer Science" },
  { key: "cgpa", label: "CGPA", group: "Education", placeholder: "8.4" },
  {
    key: "collegeStart",
    label: "Started college (month and year)",
    group: "Education",
    placeholder: "Aug 2022",
    hint: "Education entries on SmartRecruiters and Workday ask for a From date.",
  },
  { key: "graduation", label: "Graduation (month and year)", group: "Education", placeholder: "May 2023" },
  { key: "twelfth", label: "Class 12 percentage", group: "Education", placeholder: "92%" },
  { key: "tenth", label: "Class 10 percentage", group: "Education", placeholder: "95%" },

  { key: "addressLine1", label: "Street address", group: "Address", placeholder: "Flat, street, area", hint: "Workday forms ask for an address." },
  { key: "postalCode", label: "PIN code", group: "Address", placeholder: "500081" },
  { key: "state", label: "State", group: "Address", placeholder: "Telangana" },

  { key: "gender", label: "Gender / gender identity", group: "Diversity", options: ["Male", "Female", "Non-binary", DECLINE] },
  {
    key: "ethnicity",
    label: "Race / ethnicity",
    group: "Diversity",
    options: ["Asian", "White", "Black or African American", "Hispanic or Latino", "Two or more races", DECLINE],
    hint: "Matched to each form's wording, e.g. “Asian (India)”. Empty: the question is left empty.",
  },
  {
    key: "lgbtq",
    label: "Identify as LGBTQ+?",
    group: "Diversity",
    options: ["No", "Yes", DECLINE],
    hint: "Empty: No when your orientation is heterosexual, else “decline”.",
  },
  { key: "orientation", label: "Sexual orientation", group: "Diversity", options: ["Heterosexual / straight", "Gay or lesbian", "Bisexual", DECLINE], hint: "Empty: “decline” is chosen." },
  { key: "disability", label: "Disability", group: "Diversity", options: ["No", "Yes", DECLINE] },
  { key: "category", label: "Category (India)", group: "Diversity", options: ["General", "OBC", "SC", "ST", "EWS", DECLINE] },
];

/**
 * The questions you haven't answered yet. Tailor & Apply waits until this is empty, so every form
 * gets your own answer, never a guess. An answer counts once you've saved it (a pre-set "usual
 * answer" only counts after you've saved it too). Not working now: current title and start date
 * aren't needed.
 */
export function unansweredFields(fields: AnswerFields): AnswerField[] {
  const working = !!fields.currentCompany?.trim();
  return ANSWER_FIELDS.filter((f) => {
    if (f.optional || fields[f.key]?.trim()) return false;
    if (!working && (f.key === "currentTitle" || f.key === "currentSince")) return false;
    return true;
  });
}

const DEFAULTS: Record<string, string> = Object.fromEntries(ANSWER_FIELDS.filter((f) => f.default).map((f) => [f.key, f.default!]));

/** Your answer to one of the questions above: what you saved, else the usual answer. */
export const answerOf = (fields: AnswerFields, key: string): string => fields[key]?.trim() || DEFAULTS[key] || "";

export type AnswerKey = string;
export type AnswerFields = Record<AnswerKey, string>;

export interface AnswerBank {
  fields: AnswerFields;
  /** Answers you gave to other questions, keyed by the question in normal form (see normQuestion). */
  learned: Record<string, string>;
  /** The question as the form worded it, for showing (same keys as learned). */
  labels?: Record<string, string>;
}

/** Your contact details as forms ask for them, from Profile → About you. */
export interface Contact {
  firstName: string;
  lastName: string;
  fullName: string;
  email: string;
  phone: string;
  city: string;
  country: string;
  linkedin: string;
  github: string;
  portfolio: string;
  yearsExperience: string;
}

export function contactFromProfile(p: Profile): Contact {
  const name = p.name.trim().replace(/\s+/g, " ");
  const words = name ? name.split(" ") : [];
  const links = p.links
    .split(/\s+/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => (/^https?:\/\//i.test(l) ? l : `https://${l}`))
    // A LinkedIn or GitHub profile needs no "?isSelfProfile=true" or other tracking bits.
    .map((l) => (/(linkedin|github)\.com/i.test(l) ? l.replace(/[?#].*$/, "") : l));
  const linkedin = links.find((l) => /linkedin\.com/i.test(l)) ?? "";
  const github = links.find((l) => /github\.com/i.test(l)) ?? "";
  const portfolio = links.find((l) => l !== linkedin && l !== github) ?? "";
  return {
    firstName: words[0] ?? "",
    lastName: words.length > 1 ? words[words.length - 1] : "",
    fullName: name,
    email: p.email.trim(),
    phone: p.phone.trim(),
    city: p.location.split(",")[0]?.trim() ?? "",
    country: "India",
    linkedin,
    github,
    portfolio,
    yearsExperience: p.yearsExperience ? String(p.yearsExperience) : "",
  };
}

// ---------- What the helper reports ----------

export type FieldKind = "text" | "textarea" | "number" | "date" | "select" | "radio" | "checkbox" | "combobox" | "file";

/** A question found on the form that the helper couldn't answer. */
export interface AutofillQuestion {
  label: string;
  kind: FieldKind;
  required: boolean;
  options?: string[];
  /** Agreements and consent: always yours to answer, and never remembered. */
  agreement?: boolean;
  /** Something to do yourself in Chrome (attach a file, fill a work-history entry). */
  manual?: boolean;
  /**
   * The form's mark on the box (data-jh), so the extension can read what you type into it and
   * remember it. Used on your laptop only; the site doesn't keep it.
   */
  field?: string;
}

export interface AutofillReport {
  filled?: { label: string; value: string }[];
  questions?: AutofillQuestion[];
  notes?: string[];
  /** The resume file put on the form. */
  resume?: string;
  /** Multi-page forms: the page it's on, and the pages done so far. */
  step?: string;
  pages?: string[];
  at?: string;
}

/**
 * waiting: the helper waits for you in Chrome (sign in, press Apply, move to the next page).
 * needs_you: questions on the site only you can answer. review: filled; check it and submit.
 */
export const RUN_STATUSES = ["queued", "filling", "waiting", "needs_you", "answered", "review", "submitted", "error", "cancelled"] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];
/** The helper still has work to do on these. */
export const ACTIVE_RUN: RunStatus[] = ["queued", "filling", "waiting", "needs_you", "answered", "review"];

/** What the helper gets for one form. */
export interface HelperTask {
  runId: string;
  /** "queued": open and fill the form. "answered": you answered questions; fill those in. */
  status: "queued" | "answered";
  applyUrl: string;
  platform: AutofillPlatform | null;
  job: { title: string; company: string };
  contact: Contact;
  bank: AnswerBank;
  /** Answers for this form only. */
  runAnswers: Record<string, string>;
  resume: { id: string; fileName: string } | null;
}

// ---------- Matching a form's question to an answer ----------

/**
 * A question in a form-independent shape, so an answer given once is found again:
 * "7. Have you worked at Stripe before? *" → "have you worked at {company} before".
 */
export function normQuestion(label: string, company = ""): string {
  let s = label.toLowerCase();
  const co = company.toLowerCase().trim();
  for (const name of new Set([co, co.split(/\s+/)[0]].filter((n) => n.length > 2))) s = s.split(name).join(" {company} ");
  return s
    .replace(/\(required\)|\boptional\b/g, " ")
    .replace(/^\s*\d{1,2}\s*[.)]\s*/, "")
    .replace(/[^a-z0-9{} ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** A rule's way of saying "leave this field empty on purpose" (as opposed to null: "I don't know, ask"). */
export const SKIP = Symbol("skip");
export type Answer = string | typeof SKIP | null;

/** `text`: the question itself (normalised), for rules that compare it with your answers ("located in London?"). */
type Ctx = { contact: Contact; fields: AnswerFields; text: string; company: string };
type Rule = { re: RegExp; pick: (c: Ctx) => Answer; from: "profile" | "bank" };

/** From About you. */
const P = (re: RegExp, pick: keyof Contact | ((c: Ctx) => Answer)): Rule => ({
  re,
  pick: typeof pick === "function" ? pick : (c) => c.contact[pick] || null,
  from: "profile",
});
/** From the answers bank; salary answers given as a plain number get "LPA". */
const B = (re: RegExp, key: string): Rule => ({
  re,
  pick: (c) => {
    const v = answerOf(c.fields, key);
    if (!v) return null;
    return /ctc/i.test(key) && /^\d+(\.\d+)?$/.test(v) ? `${v} LPA` : v;
  },
  from: "bank",
});
const SKIPPED = (re: RegExp): Rule => ({ re, pick: () => SKIP, from: "bank" });

/** "Are you 18 or older?": yes when your date of birth says so, or when it isn't saved. */
function adult(dob: string): string {
  const born = Date.parse(dob);
  if (Number.isNaN(born)) return "Yes";
  return Date.now() - born >= 18 * 365.25 * 86_400_000 ? "Yes" : "No";
}

/** "Are you happy to continue with your application?": answered from your Profile setting, not treated as an agreement. */
const CONTINUE = /(happy|wish|want|like|willing) to (continue|proceed) with (your|the|this) application|(continue|proceed) with (your|the|this) application/;

/**
 * Agreements, consent and attestations: never answered for you. That includes signing by typing
 * your name ("indicate your agreement by typing your full name below"), which would otherwise
 * look like an ordinary "full name" box.
 */
const AGREEMENT =
  /\b(i agree|agree to|do you agree|indicate your agreement|consent|acknowledge|certify|attest|i understand|terms (and|&) conditions|privacy (policy|notice)|declare that|confirm that|e ?signature|sign (here|below)|typ(e|ing) your (full |legal )?name|opt (in|out)|artificial intelligence|use of ai|ai (tools?|notetakers?|note takers?|assisted|powered|based|screening|interview|usage|use|policy|policies)|attestation|processing of (your )?personal (data|information)|data (protection|privacy) (notice|policy|consent)|review the (linked|attached) (document|policy)|i confirm|have read (and understood|the above|this))\b/;

/** An agreement you sign by typing your name. */
const SIGNATURE = /e ?signature|sign (here|below)|typ(e|ing) your (full |legal )?name|full name as (your )?signature/;

/** "Aug 2022" → "August" or "2022" (forms ask for the month and the year in separate boxes). */
function monthOrYear(value: string, part: "month" | "year"): string | null {
  const at = Date.parse(/^\d{4}$/.test(value.trim()) ? `Jan ${value}` : value);
  if (Number.isNaN(at)) return null;
  const d = new Date(at);
  return part === "year" ? String(d.getFullYear()) : d.toLocaleString("en-US", { month: "long" });
}

/** Where you are: your city, state and country, with the usual other names (Bengaluru = Bangalore). */
function yourPlaces(c: Ctx): string[] {
  const ALIAS: Record<string, string[]> = { bengaluru: ["bangalore"], bangalore: ["bengaluru"], gurugram: ["gurgaon"], gurgaon: ["gurugram"], mumbai: ["bombay"], chennai: ["madras"], kolkata: ["calcutta"], india: ["indian"] };
  const own = [c.contact.city, answerOf(c.fields, "state") ?? "", c.contact.country, answerOf(c.fields, "nationality") ?? ""]
    .flatMap((p) => p.split(/[,/]/))
    .map((p) => simple(p))
    .filter((p) => p.length > 1);
  return [...new Set(own.flatMap((p) => [p, ...(ALIAS[p] ?? [])]))];
}

/** "Are you located in the US?" / "based out of Bangalore?": Yes when the place is yours, else No. */
function locatedIn(c: Ctx): Answer {
  const m = c.text.match(/\b(?:located|based|living|live|reside|residing)\b(?: out)?(?: of| in| within| on| at| near)? (?:the )?(.+)$/);
  if (!m) return null;
  const place = m[1].replace(/\b(currently|right now|at the moment|or equivalent|timezone|time zone|area|region)\b/g, " ").trim();
  if (!place) return null;
  const words = ` ${place} `;
  return yourPlaces(c).some((p) => words.includes(` ${p} `)) ? "Yes" : "No";
}

/** "Are you a Singapore citizen?", "citizen or resident of any of: Cuba, Iran…": Yes only when it's your country. */
function citizenOf(c: Ctx): Answer {
  const words = ` ${c.text} `;
  return yourPlaces(c).some((p) => words.includes(` ${p} `)) ? "Yes" : "No";
}

/** Countries forms ask about by name, as normQuestion writes them ("U.S." → "u s"). */
const NAMED_COUNTRY =
  /^(?:the )?(us|u s|usa|u s a|united states(?: of america)?|america|canada|uk|u k|united kingdom|great britain|britain|england|ireland|eu|european union|europe|germany|france|netherlands|australia|new zealand|singapore|japan|china|uae|united arab emirates|dubai|israel|switzerland|poland|spain|italy|sweden|mexico|brazil|india)\b/;

/**
 * Work authorisation or sponsorship for a country the question names ("authorized to work in the
 * US?", "require sponsorship to work in Canada?"). Your saved answers are about your own country,
 * so for another one: not authorised, and you would need sponsorship. Null when no country is named.
 */
function workInCountry(c: Ctx, kind: "authorized" | "sponsorship"): Answer {
  const m = c.text.match(/\bwork (?:in|within|for) (.+)$/);
  const country = m?.[1].match(NAMED_COUNTRY)?.[1];
  if (!country) return null;
  const mine = yourPlaces(c).some((p) => ` ${country} `.includes(` ${p} `) || ` ${p} `.includes(` ${country} `));
  if (mine) return answerOf(c.fields, kind === "authorized" ? "workAuthorization" : "needsSponsorship") ?? null;
  return kind === "authorized" ? "No" : "Yes";
}

/** "Do you have 4+ years of … experience?": Yes when your years reach it, else No. */
function enoughYears(c: Ctx): Answer {
  const need = Number(c.text.match(/(\d+(?:\.\d+)?)\s*\+?\s*(?:or (?:more|greater|above|over) )?years?/)?.[1]);
  const have = Number((c.contact.yearsExperience || "").match(/\d+(\.\d+)?/)?.[0]);
  if (Number.isNaN(need) || Number.isNaN(have)) return null;
  return have >= need ? "Yes" : "No";
}

/** Your phone's country code, "+91": from the number itself, else from your country. */
export function dialCodeOf(contact: Contact): string {
  const own = contact.phone.trim().match(/^(?:\+|00)(\d{1,3})(?=[\s-]|\d{10}$)/)?.[1];
  return `+${own ?? (DIAL[contact.country.toLowerCase()] ?? "91")}`;
}
const DIAL: Record<string, string> = { india: "91", "united states": "1", usa: "1", "united kingdom": "44", singapore: "65", "united arab emirates": "971", canada: "1", australia: "61", germany: "49" };

/** First match wins. Patterns run on normQuestion(label). */
const RULES: Rule[] = [
  // Never filled: hidden traps for bots, and optional fields that are better left empty.
  SKIPPED(/citizenship 2|second (citizenship|nationality)|additional (citizenship|nationality)|other (citizenship|nationality)|alternate phone|alternative phone|secondary phone|other phone|robots only|leave (this|it) (blank|empty)|middle name|address line 2|\bsuffix\b|local (given|family|first|last) name|phone extension/),
  SKIPPED(/twitter|\bx com\b|instagram|facebook|tiktok/),
  // The name to call you by: your first name.
  P(/preferred (first )?name|name you.{0,30}prefer|nickname|what should we call you/, "firstName"),
  P(/\bfirst name|given name/, "firstName"),
  P(/\blast name|surname|family name/, "lastName"),
  P(/^(full |legal |your )?name$|^name (as|in) |full name|legal name|^your name\b/, "fullName"),
  P(/e ?mail/, "email"),
  // "India (+91)": matches a list of countries with codes, or of bare codes ("+91"); a text box gets "+91" (see fill).
  P(/country code|phone code|dial code|calling code|isd code/, (c) => `${c.contact.country} (${dialCodeOf(c.contact)})`),
  P(/device type|phone type/, () => "Mobile"),
  B(/address line 1|street address|^address$|(current|home|residential) address/, "addressLine1"),
  B(/postal|zip|pin ?code/, "postalCode"),
  B(/^(state|province|region)\b|state or province/, "state"),
  P(/phone|mobile|contact number/, "phone"),
  P(/linkedin/, "linkedin"),
  P(/github|open source (projects?|contributions?|work)/, "github"),
  P(/portfolio|personal (website|site)|^website|other website|\bblog\b/, "portfolio"),
  // Diversity questions: your answers when you've given them, else the form's "decline" option.
  P(/hispanic|latin[oa]/, (c) => {
    const e = answerOf(c.fields, "ethnicity");
    return !e ? SKIP : e === DECLINE ? DECLINE : /hispanic|latin/i.test(e) ? "Yes" : "No";
  }),
  // Race and ethnicity: your answer if you gave one; otherwise the question is left empty.
  // In India, "Asian" is "South Asian" where a form tells Asian regions apart (and plain "Asian" still fits).
  P(/\brace\b|ethnic/, (c) => {
    const e = answerOf(c.fields, "ethnicity");
    if (!e) return SKIP;
    return e === "Asian" && /india/i.test(c.contact.country || answerOf(c.fields, "nationality") || "") ? "South Asian" : e;
  }),
  P(/lgbt|queer|sexual (or gender )?minorit|transgender|gender (non ?conforming|minority)/, (c) => {
    const own = answerOf(c.fields, "lgbtq");
    if (own) return own;
    return /heterosexual|straight/i.test(answerOf(c.fields, "orientation")) ? "No" : DECLINE;
  }),
  P(/sexual orientation|\borientation\b|sexuality/, (c) => answerOf(c.fields, "orientation") || DECLINE),
  // Pronouns from your gender: He/Him, She/Her; otherwise the form's "prefer not to say".
  P(/\bpronouns?\b/, (c) => {
    const g = answerOf(c.fields, "gender") ?? "";
    return /^male/i.test(g) ? "He/Him" : /^female/i.test(g) ? "She/Her" : DECLINE;
  }),
  // "I identify as a first-generation professional", "I identify as:": not asked in your Profile.
  P(/^i identify as\b|first generation/, () => DECLINE),
  // Military service, any country's ("protected veteran", "ex-serviceman", "Indian Army").
  B(/\bveteran|\barmy\b|\bnavy\b|air force|armed forces|defen[cs]e (forces|services|personnel)|military|ex ?servicem[ae]n/, "armedForces"),
  // "Do you meet the basic / minimum qualifications?": yes (you apply to jobs that fit). The
  // preferred ones: "Yes – some" where the form offers it.
  P(/(meet|have|possess|satisfy|fulfil+) .{0,30}\b(basic|minimum|required|mandatory) (qualifications|requirements)/, () => "Yes"),
  P(/(meet|have|possess|satisfy|fulfil+) .{0,30}\b(preferred|desired|additional|nice to have) (qualifications|requirements)/, () => "Yes, some"),
  // The usual yes/no questions, worded every way companies word them. Specific before general.
  B(/date of birth|\bdob\b|birth ?date|born on/, "dob"),
  B(/statutory auditor|external auditor|(employed|worked) .{0,60}\b(kpmg|deloitte|pwc|pricewaterhouse|ernst|\bey\b)\b/, "auditorEmployed"),
  B(/\bstakeholder|connected person/, "connectedPerson"),
  B(/conflict of interest/, "preventEmployment"),
  B(/reason .{0,40}prevent|prevent you .{0,40}(taking up|joining|employment|starting)|stop you (from )?(taking|joining)/, "preventEmployment"),
  B(/adjustment|accommodation|accessib|disabilit.{0,30}support/, "needsAdjustment"),
  B(/regulator|regulatory body|disciplined|subject to (an )?investigation/, "regulatoryAction"),
  B(/dismissed|gross misconduct|terminated (for|due)|let go for/, "dismissed"),
  P(/\b18\b.{0,20}(years|older|age)|age of 18|over 18|legal (working )?age|age of majority/, (c) => adult(answerOf(c.fields, "dob"))),
  B(/(been|ever been|were you) employed (by|at|with)|(previously|ever|before|formerly|in the past|prior).{0,40}(work|employ|consult|intern)|(work|employ|consult).{0,90}(before|previously|in the past)|former (employee|worker|intern)|ex employee|rehire/, "workedHereBefore"),
  B(/(previously|ever|already|before) (appl(y|ied)|interviewed)|(appl(y|ied)|interviewed) .{0,40}(before|previously|in the past|last \d+ months)/, "appliedBefore"),
  B(/relative|family member|related to (any|an?) |related by (blood|marriage)|close personal relationship|spouse|immediate family|know (anyone|someone) .{0,20}work/, "relativesHere"),
  B(/\bbond\b|service agreement|minimum (service|commitment) period|lock ?in period/, "bond"),
  B(/non ?compete|non ?solicit|restrictive covenant|employment agreements?|post ?employment restriction|bound by/, "boundByAgreement"),
  B(/moonlight|dual employment|(other|another|second) (job|employment|business)|side (business|job|hustle)|freelanc/, "otherWork"),
  B(/security clearance|clearance level/, "securityClearance"),
  B(/(were|are|have) you (been )?referred|referred by (an?|any) (current )?(employee|staff)|is this (an )?(employee )?referral/, "referred"),
  B(/backlogs?\b|arrears?\b/, "backlogs"),
  B(/\bgap\b|break in (your )?(education|career|employment|studies)/, "careerGap"),
  B(/marital|married/, "maritalStatus"),
  B(/(have|hold|possess) (a |an )?(valid )?passport|passport (holder|available)/, "passport"),
  B(/\bcaste\b|reservation category|social category|category .{0,20}(general|obc|sc|st|ews)|\bobc\b|\bews\b/, "category"),
  B(/government (official|employee|entity)|public official|politically exposed|\bpep\b|public office|government owned/, "governmentOfficial"),
  B(/convicted|criminal|felony|pending (criminal )?charges/, "criminalRecord"),
  B(/background (check|verification|screening)|drug (test|screen)/, "backgroundCheck"),
  B(/\bshifts?\b|night shift|rotational/, "openToShifts"),
  // "Are you currently working at New Relic?": about this company, not whether you have a job.
  P(/(currently|presently|now) (employed|working|work) (at|for|with|by|in) \{company\}|(current|existing) \{company\} (employee|staff)/, (c) => {
    const mine = simple(answerOf(c.fields, "currentCompany") ?? "");
    const here = simple(c.company);
    return mine && here && (mine.includes(here) || here.includes(mine)) ? "Yes" : "No";
  }),
  P(/currently (employed|working)|are you (currently )?employed/, (c) => (answerOf(c.fields, "currentCompany") ? "Yes" : "No")),
  // Workday's "Citizenship Status": the country first, then "Citizen (India)" inside it.
  // "Best describes your current visa status": no visa needed when you're authorised and need no sponsorship.
  P(/(best )?describes? your (current )?(visa|immigration|residency) status|^(your |current )*(visa|immigration|residency) status$/, (c) =>
    /^yes/i.test(answerOf(c.fields, "workAuthorization") ?? "") && !/^yes/i.test(answerOf(c.fields, "needsSponsorship") ?? "") ? "Citizen or otherwise authorized to work without visa" : null,
  ),
  // "SAP's language is English… your level?": Fluent, when English is one of your languages.
  P(/\benglish\b.{0,160}\b(level|proficien\w*|fluen\w*|knowledge|skills?)\b|\b(level|proficiency|fluency|command) (of|in) english\b/, (c) =>
    /english/i.test(answerOf(c.fields, "languages") ?? "") ? "Fluent" : null,
  ),
  P(/citizenship status|citizen(ship)? type/, (c) => {
    const nat = answerOf(c.fields, "nationality") ?? "";
    const country = c.contact.country && (!nat || simple(nat).startsWith(simple(c.contact.country).slice(0, 4))) ? c.contact.country : nat;
    return country ? `Citizen (${country})` : null;
  }),
  // "List any countries of which you are a citizen" (export control): your country.
  P(/countries of which you are a (citizen|national)|list (any |all )?(the )?countries .{0,60}citizen/, "country"),
  P(/^are you an? [a-z]+ (citizen|permanent resident)\b|(citizens?|residents?) (or (permanent )?residents? )?of (any of )?(the following|[a-z]+)/, citizenOf),
  B(/nationality|citizenship/, "nationality"),
  // Languages: the ones you speak; "fluent in French and English?": Yes only if you speak them all.
  P(/fluent in ([a-z ]+)/, (c) => {
    const asked = (c.text.match(/fluent in ([a-z ]+)/)?.[1] ?? "").split(/ and | or |,/).map((l) => l.trim()).filter(Boolean);
    const mine = simple(answerOf(c.fields, "languages") ?? "");
    return asked.length && asked.every((l) => mine.includes(l.split(" ")[0])) ? "Yes" : "No";
  }),
  B(/languages? (skills?|spoken|known|you speak)|which languages|languages? (do you|you can) speak/, "languages"),
  B(/\b10th\b|class (x|10)\b|\bssc\b|secondary school/, "tenth"),
  B(/\b12th\b|class (xii|12)\b|\bhsc\b|intermediate|higher secondary|pre university|\bpuc\b/, "twelfth"),
  B(/industry/, "industry"),
  P(/highest (level of )?(education|educational qualification|qualification|degree)|which stream|education (and|&) (stream|specializ)/, (c) => {
    const [deg, branch, college] = ["degree", "discipline", "college"].map((k) => answerOf(c.fields, k));
    if (!deg) return null;
    return `${deg}${branch ? ` in ${branch}` : ""}${college ? `, ${college}` : ""}`;
  }),
  B(/serving (your |the )?notice|currently (on|in|serving) (your )?notice|already resigned/, "servingNotice"),
  B(/(other|any|another|existing|pending) (job )?offers?|offers? in hand/, "otherOffers"),
  B(/weekends?/, "weekends"),
  B(/contract(ual)? (role|position|basis|job|employment|opportunit)|(temporary|fixed term) (role|position|contract)|open to contract|contract to hire|\bc2h\b/, "contractRole"),
  B(/laptop|own (device|computer|system)|internet (connection|connectivity)|broadband|wi ?fi\b|work from home set ?up/, "remoteSetup"),
  B(/\b(salary|compensation|pay)( range| band)?\b.{0,120}\baligns?\b.{0,30}\bexpectations?|\b(comfortable|okay|ok|fine|happy|agree|acceptable|align)\b.{0,40}\b(salary|compensation|pay|ctc)\b|\b(salary|compensation|pay|ctc) (range|band|bracket)\b.{0,60}\b(acceptable|comfortable|ok with|okay with|fine with|work for you|align with)\b/, "salaryRangeOk"),
  B(/how soon|join us|joining (time|date|period)|when can you join|available to (join|start) \(?in (days|weeks)|days to join|join(ing)? in (how many )?days/, "noticePeriod"),
  // A country named: compared with yours (your saved answers are for your own country).
  { re: /sponsor/, from: "bank", pick: (c) => workInCountry(c, "sponsorship") ?? (answerOf(c.fields, "needsSponsorship") || null) },
  {
    re: /^work authori[sz]ation$|authori[sz]ed to work|legally (eligible|authori[sz]ed|able)|entitled to work|right to work|work permit|eligible to work/,
    from: "bank",
    pick: (c) => workInCountry(c, "authorized") ?? (answerOf(c.fields, "workAuthorization") || null),
  },
  B(/relocat/, "willingToRelocate"),
  B(/\btravel/, "travel"),
  B(/preferred (work |job )?locations?|location preference|which (cities|city|locations?) .{0,30}(prefer|work|open)/, "preferredLocations"),
  B(/hybrid|on ?site|in office|in person|days (a|per|each) week|come (in)?to (the|our) office|work(ing)? from (the|our|one of our) offices?/, "openToOffice"),
  B(/notice period/, "noticePeriod"),
  B(/(current|present).{0,20}(ctc|compensation|salary|pay|package)/, "currentCtc"),
  B(/(expected|desired|expectation).{0,20}(ctc|compensation|salary|pay|package)|(salary|compensation|pay|ctc) (expectations?|requirements?)/, "expectedCtc"),
  P(/^(do|does) you (have|possess) (at least |a minimum of |minimum |over |more than )?\d+(\.\d+)? ?\+? ?(or (more|greater|above|over) )?years?/, enoughYears),
  P(/years of (professional |relevant |work |industry )?experience|how many years|(total|overall|relevant) (work )?experience|experience (in )?years/, "yearsExperience"),
  // Greenhouse's education dates, month and year in separate boxes.
  P(/^(start|end|graduation) (date )?(month|year)$/, (c) => {
    const v = answerOf(c.fields, c.text.startsWith("start") ? "collegeStart" : "graduation");
    return v ? monthOrYear(v, c.text.endsWith("month") ? "month" : "year") : null;
  }),
  B(/start date|when can you (start|join)|earliest .*(start|join)|available to (start|join)|availability/, "earliestStart"),
  B(/how did you (first )?(hear|find|learn|come across|get to know|discover)|how you heard|^source$|where (did|have) you (first )?(hear|find|learn|come across|see|seen)|referral source|how did you get to know/, "howHeard"),
  // Where you'd work from (payroll, tax): your first preferred city, and your country.
  P(/(where|from where) do you (intend|plan|want) (to work|on working)|plan on working from|intend to work from/, (c) => {
    const city = (answerOf(c.fields, "preferredLocations") ?? "").split(/[,;/]/)[0]?.trim() || c.contact.city;
    return [city, c.contact.country].filter(Boolean).join(", ") || null;
  }),
  // "Are you comfortable working from Pune (Baner)?": Yes for your cities, else your relocation answer.
  P(/(comfortable|okay|ok|happy|fine|willing|able|open) (with )?(working|to work|work) (from|in|at|out of) /, (c) => {
    const place = ` ${c.text.replace(/^.*?\b(from|in|at|out of) /, "")} `;
    const mine = [...yourPlaces(c), ...(answerOf(c.fields, "preferredLocations") ?? "").split(/[,;/]/).map((p) => simple(p)).filter(Boolean)];
    if (mine.some((p) => place.includes(` ${p} `))) return "Yes";
    return answerOf(c.fields, "willingToRelocate") || null;
  }),
  // How to reach you: email.
  P(/how (should|would you like|do you prefer) (we|us)( to)? (communicate|contact|reach)|preferred (method|mode|way) of (communication|contact)/, () => "Email"),
  // Marketing and updates you didn't ask for: no.
  P(/stay up to date|newsletter|marketing (emails?|communications?|messages?)|receiv(e|ing) (sms|text messages?|whatsapp|updates|marketing|job alerts)|job alerts/, () => "No"),
  P(/individual contributor/, () => "Yes"),
  B(/current or (previous|most recent) employer|current (company|employer|organi[sz]ation)|(most recent|last) (company|employer)|^(company|employer|organi[sz]ation)( name)?$/, "currentCompany"),
  B(/current or (previous|most recent) (job )?title|current (job )?(title|role|designation|position)|^(job |position )?title$|^designation$/, "currentTitle"),
  // A work-history entry's "I currently work here" box (the first entry is your current job: see fill.ts).
  P(/^(i )?(currently|presently|still) work(ing)? (here|in this (role|position|job))|^i am currently working (here|in this role)/, (c) =>
    answerOf(c.fields, "currentCompany") ? "Yes" : "No",
  ),
  B(/school|university|college|institution/, "college"),
  B(/\bc?gpa\b|grade point|percentage/, "cgpa"),
  // "major" as in your subject, not "limits a major life activity" (a disability question).
  B(/discipline|(^|your |college |university |primary )major\b(?! life)|major (subject|field|area)|field of study|speciali[sz]ation|branch/, "discipline"),
  B(/degree|qualification/, "degree"),
  B(/graduat/, "graduation"),
  // "Are you located in the US?", "based out of Bangalore?", "in a EU timezone?": compared with where you are.
  P(/^(are|do) you (currently )?(located|based|living|live|reside|residing) (in|out of|within|on|at|near)\b/, locatedIn),
  P(/country/, "country"),
  P(/\bcity (and|&|,) state\b|\bcity\/state\b/, (c) => [c.contact.city, answerOf(c.fields, "state")].filter(Boolean).join(", ") || null),
  P(/\bcity\b|location|where are you (currently )?(located|based)|where do you (currently )?(live|reside)/, "city"),
  B(/gender|^sex$|\bsex\b/, "gender"),
  B(/disabilit|\bpwb?d\b|differently abled|handicap/, "disability"),
];

/** US diversity questions (race, veteran, ethnicity): the "decline" option, whatever the form calls it. */
const DECLINE_OPTION = /decline|prefer not|don.?t (wish|want)|do not (wish|want)|not to (say|disclose|answer|identify)|rather not|choose not/i;

export interface Decision {
  value: string | null;
  /** Where the answer came from, shown in the report. */
  from?: "profile" | "bank" | "learned" | "this form";
  skip?: boolean;
  agreement?: boolean;
}

/**
 * The answer for one question, before fitting it to the field's options. Order:
 *   1. what you answered for this form;
 *   2. "happy to continue with your application?" → your Profile setting;
 *   3. agreements and consent → never answered, handed to you;
 *   4. what you taught it (an answer you ticked "remember" on, same or nearly the same wording);
 *   5. the built-in RULES, first match wins.
 * No match → value null, and the question is asked on the site.
 */
export function decide(
  label: string,
  ctx: { contact: Contact; bank: AnswerBank; runAnswers: Record<string, string>; company: string },
): Decision {
  const n = normQuestion(label, ctx.company);
  if (!n) return { value: null, skip: true };
  const own = ctx.runAnswers[n] ?? ctx.runAnswers[label];
  if (own !== undefined) return { value: own, from: "this form" };
  const learned = ctx.bank.learned[n] ?? closest(n, ctx.bank.learned);
  // A long question is mostly background: the rules look at its actual question (the sentence
  // ending in "?", else the last sentence), and only then at the whole text.
  const asks = questionParts(label).map((p) => normQuestion(p, ctx.company)).filter(Boolean);
  if (asks.some((a) => CONTINUE.test(a))) return { value: answerOf(ctx.bank.fields, "happyToContinue") || null, from: "bank" };
  if (asks.some((a) => AGREEMENT.test(a))) {
    // Profile → Auto-apply says yes: tick it, or sign by typing your name where that's how it's done.
    if (answerOf(ctx.bank.fields, "agreeForMe") !== "Yes") return { value: null, agreement: true };
    const signs = asks.some((a) => SIGNATURE.test(a));
    return signs ? { value: ctx.contact.fullName || null, from: "profile" } : { value: "Yes", from: "bank" };
  }
  if (learned !== undefined) return { value: learned, from: "learned" };
  for (const text of [...asks, n]) {
    for (const rule of RULES) {
      if (!rule.re.test(text)) continue;
      const v = rule.pick({ contact: ctx.contact, fields: ctx.bank.fields, text, company: ctx.company });
      if (v === SKIP) return { value: null, skip: true };
      return v === null ? { value: null } : { value: v, from: rule.from };
    }
  }
  return { value: null };
}

/**
 * The parts of a long question that actually ask something: the sentence ending in "?" and the
 * last sentence. "We work from our offices… Are you able to commit to that?" → the last one;
 * "Have you worked at Barclays? If you're an employee, apply internally." → the first one.
 */
function questionParts(label: string): string[] {
  if (label.length < 120) return [label];
  const parts = label.split(/(?<=[.?!])\s+|\n+/).filter((p) => p.trim().length > 3);
  const asked = parts.find((p) => /\?\W*$/.test(p.trim()));
  return [...new Set([asked, parts[0], parts[parts.length - 1]].filter((p): p is string => !!p))];
}

/** A remembered question worded a little differently ("…before?" vs "…previously?"). */
function closest(n: string, learned: Record<string, string>): string | undefined {
  let best: string | undefined;
  let score = 0.88;
  for (const [q, a] of Object.entries(learned)) {
    const s = similarity(n, q);
    if (s >= score) {
      score = s;
      best = a;
    }
  }
  return best;
}

/** Dice coefficient on letter pairs: 1 for the same text, near 0 for unrelated text. */
export function similarity(a: string, b: string): number {
  if (a === b) return 1;
  const pairs = (s: string) => {
    const out = new Map<string, number>();
    for (let i = 0; i < s.length - 1; i++) out.set(s.slice(i, i + 2), (out.get(s.slice(i, i + 2)) ?? 0) + 1);
    return out;
  };
  const pa = pairs(a);
  const pb = pairs(b);
  let both = 0;
  for (const [p, c] of pa) both += Math.min(c, pb.get(p) ?? 0);
  const total = Math.max(a.length - 1, 0) + Math.max(b.length - 1, 0);
  return total ? (2 * both) / total : 0;
}

/** Words most names of colleges and companies share: no help in telling two of them apart. */
const COMMON_WORDS = /\b(the|of|and|for|in|at|university|universities|univ|college|institute|institution|school|academy|technology|technological|engineering|sciences?|management|national|international|state|private|limited|ltd|pvt|inc|llc|corp|corporation|company|co|group|india|indian)\b/g;
const distinctive = (s: string) => s.replace(COMMON_WORDS, " ").replace(/\s+/g, " ").trim();

/** Lowercase, letters, digits and "+" only, single spaces: for comparing an answer with an option. */
const simple = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9+ ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/**
 * The option that says the same as your answer, or null when none does (then the question is
 * asked rather than guessed). "Yes" picks "Yes, I am authorised…"; "30 days" picks "Within 30 days".
 */
export function pickOption(answer: string, options: string[]): string | null {
  const opts = options.filter((o) => o.trim() && !/^(select|choose|please select|no selection|none selected)\b/i.test(o.trim()));
  if (!opts.length) return null;
  const a = simple(answer);
  if (!a) return null;
  const exact = opts.find((o) => simple(o) === a);
  if (exact) return exact;
  if (DECLINE_OPTION.test(answer)) return opts.find((o) => DECLINE_OPTION.test(o)) ?? null;
  const yes = /^(yes|y|true)\b/.test(a);
  const no = /^(no|n|false)\b/.test(a);
  if (yes || no) {
    // "No" is also "I do not require…", "None", "Not applicable"; "Yes" is also "I do", "I am".
    const NO_WORDS = /^(no|none|not|never|n a|i (do|am|have|would|will|shall|does) not|i (don|won|wouldn|haven) t|i m not|i have no|i (have |ve )?never|i neither|do not|does not|will not|(i )?opt out|decline|disagree)\b/;
    const YES_WORDS = /^(yes|i (do|am|have|require|would|will|need|agree|accept|consent|acknowledge|understand|certify|confirm)|i m|agree|accept|acknowledged?|confirm(ed)?|(i )?opt in|consent|allow)\b/;
    const matches = opts.filter((o) => (yes ? YES_WORDS.test(simple(o)) && !NO_WORDS.test(simple(o)) : NO_WORDS.test(simple(o))));
    // Several kinds of yes ("Yes - I am a citizen", "Yes - I have a visa"): a citizen's answer first.
    return matches.find((o) => /citizen/i.test(o)) ?? matches[0] ?? null;
  }
  // A number ("1", "30 days", "2 years"): the option whose range holds it ("1-3 Years", not "11+ Years").
  const n = /^\d+(\.\d+)?( (years?|yrs?|days?|months?|lpa|weeks?))?$/.test(a) ? Number(a.match(/\d+(\.\d+)?/)![0]) : null;
  if (n !== null) {
    const inRange = pickRange(n, opts);
    if (inRange) return inRange;
  }
  // A state named in full where the form lists codes ("Andhra Pradesh" → "AP", never "AN").
  const code = STATE_CODES[a];
  if (code) {
    const coded = opts.find((o) => { const so = simple(o); return so === code || so.startsWith(`${code} `) || so.endsWith(` ${code}`); });
    if (coded) return coded;
  }
  // Starts the same. A short option ("AN", "IT") is never taken because your answer begins with it.
  const starts = n === null ? opts.find((o) => simple(o).startsWith(a) || (simple(o).length >= 4 && a.startsWith(simple(o)))) : undefined;
  if (starts) return starts;
  const inside = opts.filter((o) => simple(o).includes(a) || (simple(o).length >= 4 && a.includes(simple(o))));
  if (inside.length === 1) return inside[0];
  // Numbers in other words: the option holding your number.
  const num = a.match(/\d+(\.\d+)?/)?.[0];
  if (num) {
    const withNum = opts.filter((o) => new RegExp(`(^|[^0-9.])${num.replace(".", "\\.")}([^0-9.]|$)`).test(o));
    if (withNum.length === 1) return withNum[0];
  }
  // Same thing, different words: "Company careers site" is "Barclays Careers Website", "Career Site", "Website"…
  for (const group of SAME_THING) {
    if (!group.test(answer)) continue;
    const match = opts.find((o) => group.test(o));
    if (match) return match;
  }
  // Spelled a little differently ("Osmania Univ."): close letters, counting only the distinctive
  // words. "Test University" and "Post University" share only "University", which says nothing.
  const own = distinctive(a);
  if (!own) return null;
  const scored = opts.map((o) => ({ o, s: similarity(own, distinctive(simple(o))) })).sort((x, y) => y.s - x.s);
  if (scored[0].s >= 0.75) return scored[0].o;
  // A more specific answer than the form's choices ("South Asian" when it offers "Asian (Not Hispanic)"): try its last words.
  const words = a.split(" ");
  return words.length > 1 && words.length <= 4 ? pickOption(words.slice(1).join(" "), opts) : null;
}

/**
 * The option whose range holds n: "0-1 years", "1 to 3", "11+", "less than 1", "Fresher", "30 days"…
 * When n is where two ranges meet ("0-1" and "1-3" for 1), the one starting at n wins.
 */
function pickRange(n: number, opts: string[]): string | null {
  const ranges = opts.map((o) => {
    const t = o.toLowerCase().replace(/,/g, "");
    let m: RegExpMatchArray | null;
    if ((m = t.match(/(\d+(?:\.\d+)?)\s*(?:-|–|to)\s*(\d+(?:\.\d+)?)/))) return { o, lo: +m[1], hi: +m[2] };
    if ((m = t.match(/(\d+(?:\.\d+)?)\s*\+|(?:more than|over|above|at least|greater than)\s*(\d+(?:\.\d+)?)/))) return { o, lo: +(m[1] ?? m[2]), hi: Infinity };
    if ((m = t.match(/(?:less than|under|below|up ?to|within|<)\s*(\d+(?:\.\d+)?)/))) return { o, lo: 0, hi: +m[1], open: !/up ?to|within/.test(t) };
    if (/fresher|no experience|immediate/.test(t)) return { o, lo: 0, hi: 0 };
    if ((m = t.match(/^(\d+(?:\.\d+)?)(?:\s*\w+)?$/))) return { o, lo: +m[1], hi: +m[1] };
    return null;
  }).filter((r): r is { o: string; lo: number; hi: number; open?: boolean } => !!r);
  const holds = ranges.filter((r) => n >= r.lo && (r.open ? n < r.hi : n <= r.hi));
  if (!holds.length) return null;
  // Where two ranges meet ("0-1" and "1-3" for 1 year), the one starting at n: you've done n years.
  const starting = holds.find((r) => r.lo === n && r.hi > n);
  if (starting) return starting.o;
  // Otherwise the tightest ("Within 30 days" rather than "Within 60 days" for 30).
  return holds.sort((x, y) => x.hi - x.lo - (y.hi - y.lo))[0].o;
}

/** India's states and union territories by name, with the codes forms list them by. */
const STATE_CODES: Record<string, string> = {
  "andhra pradesh": "ap", "arunachal pradesh": "ar", assam: "as", bihar: "br", chhattisgarh: "cg", goa: "ga", gujarat: "gj",
  haryana: "hr", "himachal pradesh": "hp", jharkhand: "jh", karnataka: "ka", kerala: "kl", "madhya pradesh": "mp",
  maharashtra: "mh", manipur: "mn", meghalaya: "ml", mizoram: "mz", nagaland: "nl", odisha: "od", orissa: "or", punjab: "pb",
  rajasthan: "rj", sikkim: "sk", "tamil nadu": "tn", telangana: "ts", tripura: "tr", "uttar pradesh": "up", uttarakhand: "uk",
  "west bengal": "wb", "andaman and nicobar islands": "an", chandigarh: "ch", "dadra and nagar haveli and daman and diu": "dh",
  delhi: "dl", "new delhi": "dl", "jammu and kashmir": "jk", ladakh: "la", lakshadweep: "ld", puducherry: "py", pondicherry: "py",
};

/** Answers that forms word differently. Order matters: the more specific groups come first. */
const SAME_THING = [
  /linked ?in/i,
  /naukri/i,
  /indeed/i,
  /glassdoor/i,
  /refer(red|ral)?\b|employee referral/i,
  /careers? (web ?)?(site|page|portal)|company (web ?)?site|corporate (web ?)?site|employer (web ?)?site|\bwebsite\b|job site/i,
  /job (board|portal|site)|online job/i,
  // Recruiting from colleges, not a college's name: "Test University" is not "Aalborg University".
  // Gender in other words: Male = Man, Female = Woman.
  /^(male|man|men)$|^(he him)|\b(male|man)\b(?! ?\w*woman)/i,
  /^(female|woman|women)$|^(she her)|\b(female|woman)\b/i,
  /\bcampus\b|^(university|college)$|\b(university|college)\b.{0,20}\b(recruit|hiring|career|fair|event|placement|drive)/i,
  /\bb\.?\s?(tech|e|sc|com|ca|ba)\b|bachelor|undergraduate|graduate degree/i,
  /\bm\.?\s?(tech|e|sc|ca|ba|s)\b|master|post ?graduate|\bmba\b/i,
  /\bit\b|information technology|software|technology|computer/i,
  /bank|financial services|fintech|finance/i,
  /fluent|native|bilingual|full professional|advanced|expert|excellent|proficient/i,
];

/** Questions about this company in particular ("Why Stripe?"): kept for this form, not remembered by default. */
export function isCompanySpecific(label: string, company: string): boolean {
  const n = normQuestion(label, company);
  return n.includes("{company}") || /^why\b|tell us (why|about)|cover letter|what (excites|interests|draws|attracts) you/.test(n);
}

/** One autofill as the job page shows it. */
export interface AutofillRunView {
  id: string;
  status: RunStatus;
  message: string;
  report: AutofillReport;
  resumeId: string | null;
  updatedAt: string;
  /** Changes whenever the run does, so the page can ask "anything new?" cheaply. */
  version: number;
}

// ---------- Suggestions from your resume ----------

const MONTH = "(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\\.?";
const JOB_WORD = /\b(engineer|developer|analyst|intern|scientist|consultant|manager|associate|architect|designer|lead|administrator|specialist|programmer|sde)\b/i;

/**
 * Best guesses for the Education and Work answers, read from your resume text (plain text or
 * LaTeX). Only suggestions: the Profile page puts them in empty boxes for you to check and save.
 */
export function suggestFromResume(resume: string): Partial<AnswerFields> {
  const text = resume
    .replace(/\\[a-zA-Z]+\*?(\[[^\]]*\])?/g, " ") // LaTeX commands
    .replace(/[{}$\\]/g, " ")
    .replace(/[ \t]+/g, " ");
  const lines = text
    .split(/\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const out: Partial<AnswerFields> = {};

  const collegeLine = lines.find((l) => /\b(university|institute|college|iit|nit|iiit|bits|school of)\b/i.test(l) && l.length < 140);
  if (collegeLine) {
    out.college = collegeLine
      .replace(new RegExp(`${MONTH}\\s*\\d{4}.*$`, "i"), "")
      .replace(/\b(19|20)\d{2}\b.*$/, "")
      .replace(/\s*[|,–—-]\s*$/, "")
      .trim();
  }
  const degree = text.match(/\b(b\.?\s?tech|b\.?\s?e\b|bachelor of [a-z]+|bachelor'?s|m\.?\s?tech|master of [a-z]+|master'?s|b\.?\s?sc|m\.?\s?sc|mca|bca|mba|b\.?com)\b/i);
  if (degree) out.degree = degree[0].replace(/\s+/g, " ").trim();
  const branch = text.match(/\b(computer science( and| &)? engineering|computer science|information technology|electronics( and| &)? communication( engineering)?|electrical( and| &)? electronics( engineering)?|electrical engineering|mechanical engineering|civil engineering|data science|artificial intelligence( and| &)? (machine learning|data science))\b/i);
  if (branch) out.discipline = branch[0].replace(/\s+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()).replace(/\bAnd\b/g, "and");
  const gpa = text.match(/\b(?:c?gpa|cpi)\s*[:\-]?\s*(\d{1,2}(?:\.\d{1,2})?)/i) ?? text.match(/\b(\d\.\d{1,2})\s*\/\s*10\b/);
  if (gpa) out.cgpa = gpa[1];

  // Graduation: the latest month-year (or year) on the college's lines.
  if (collegeLine) {
    const i = lines.indexOf(collegeLine);
    const near = lines.slice(i, i + 3).join(" ");
    const dates = [...near.matchAll(new RegExp(`(${MONTH})\\s*((?:19|20)\\d{2})`, "gi"))];
    const years = [...near.matchAll(/\b((?:19|20)\d{2})\b/g)];
    if (dates.length) {
      const d = dates[dates.length - 1];
      out.graduation = `${d[1].slice(0, 3).replace(/^\w/, (c) => c.toUpperCase())} ${d[d.length - 1]}`;
    } else if (years.length) out.graduation = years[years.length - 1][1];
  }

  // Current job: the line that says "Present" (or the line just before it holds the title or company).
  const nowAt = lines.findIndex((l) => /\b(present|current|till date|to date|now)\b/i.test(l) && /\b(19|20)\d{2}\b/.test(l));
  if (nowAt >= 0) {
    const around = [lines[nowAt], lines[nowAt - 1] ?? "", lines[nowAt + 1] ?? ""];
    const parts = around
      .flatMap((l) => l.split(/\s+[|–—]\s+|\s+-\s+|,\s+|\s+at\s+/i))
      .map((p) => p.replace(new RegExp(`${MONTH}\\s*\\d{4}|\\b(19|20)\\d{2}\\b|present|current|till date|to date`, "gi"), "").replace(/[\s–—-]+$/, "").trim())
      .filter((p) => p.length > 1 && p.length < 70 && !/remote|india|bengaluru|bangalore|hyderabad|pune|chennai|mumbai|delhi|gurgaon|noida/i.test(p));
    const title = parts.find((p) => JOB_WORD.test(p));
    const company = parts.find((p) => p !== title && !JOB_WORD.test(p) && /[A-Za-z]/.test(p));
    if (title) out.currentTitle = title;
    if (company) out.currentCompany = company;
    const since = lines[nowAt].match(new RegExp(`(${MONTH})\\s*((?:19|20)\\d{2})\\s*[-–—to]+\\s*(present|current|now|till date|to date)`, "i"));
    if (since) out.currentSince = `${since[1].slice(0, 3).replace(/^\w/, (ch) => ch.toUpperCase())} ${since[since.length - 2]}`;
  }
  return out;
}
