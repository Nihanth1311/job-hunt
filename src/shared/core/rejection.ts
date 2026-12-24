// Reading rejection emails: is this email a "no", and which of your applications is it about?
// Pure functions (no network, no database), used by the Gmail check in server/services/gmail.ts.
//
// Deliberately cautious: a wrong guess moves a live application to Rejected, and rejected
// applications are deleted a day later. So an email must both read like a rejection and name
// exactly one of your open applications; anything unclear is left alone.

/** Phrases recruiters use to say no. Matched against the subject and body, lowercased. */
const REJECTION_PHRASES: RegExp[] = [
  /\bunfortunately\b[^.]{0,200}\b(not|won't|will not|unable|cannot|can't|no longer|other candidates?|another candidate)\b/,
  /\b(decided|chosen|elected|opted) (not )?to (move|go|proceed|continue|pursue)( forward)? with (other|another|different) (candidates?|applicants?|profiles?)/,
  /\b(decided|chosen|elected|opted) not to (move|go|proceed|continue|progress|advance)\b/,
  /\b(will|would|are|have) not (be )?(moving|move|proceed|proceeding|progressing|progress|advancing|taking) (forward|ahead|further)?/,
  /\bnot (be )?(moving|move|proceed|proceeding|progressing|advancing) (forward|ahead|further) with your (application|candidacy|profile)/,
  /\b(regret|sorry) to (inform|let you know|tell you|share)/,
  /\b(you|your (application|profile|candidacy)) (has|have|was|were) not (been )?(selected|shortlisted|successful)/,
  /\bnot (been )?(selected|shortlisted) (for|to)\b/,
  /\bunsuccessful\b/,
  /\bposition has (been|now been) filled\b/,
  /\bpursue (other|another) (candidates?|applicants?)\b/,
  /\bother candidates? whose (experience|qualifications|skills|profiles?)\b/,
  /\bmore closely (match|matches|aligned?)\b/,
  /\bnot (a|the right) (fit|match) (for|at) (this|the) (time|role|position)\b/,
  /\bwe (are|will) unable to offer you\b/,
  /\bkeep your (resume|cv|profile|details) on (file|record)\b/,
];

/** Emails that mention those words but aren't a no to you: job alerts, offers, interview invites. */
const NOT_REJECTION: RegExp[] = [
  /\b(congratulations|pleased to (offer|inform you that you)|offer letter|we('d| would) like to (invite|schedule|move forward with you))\b/,
  /\b(job alert|jobs? (you may|you might) (like|be interested)|recommended jobs|new jobs? for you|unsubscribe from (these|this) (job )?alerts?)\b/,
];

/** How strongly the email reads as a rejection: the number of distinct phrases found (0 = not one). */
export function rejectionScore(subject: string, body: string): number {
  const text = `${subject}\n${body}`.toLowerCase().replace(/[’‘]/g, "'").replace(/\s+/g, " ");
  if (NOT_REJECTION.some((r) => r.test(text))) return 0;
  return REJECTION_PHRASES.filter((r) => r.test(text)).length;
}

/** Words that say what kind of company it is, not which one. Dropped before matching names. */
const COMPANY_NOISE = new Set([
  "inc", "incorporated", "llc", "llp", "ltd", "limited", "pvt", "private", "plc", "corp", "corporation", "co", "company",
  "gmbh", "ag", "sa", "bv", "the", "group", "holdings", "india", "technologies", "technology", "tech", "software",
  "solutions", "services", "systems", "labs", "global", "international", "and", "of",
]);

/** "Acme Technologies Pvt. Ltd." → ["acme"]: the words that name the company. */
export function companyWords(company: string): string[] {
  return company
    .toLowerCase()
    .replace(/&/g, " and ")
    .split(/[^a-z0-9]+/)
    .filter((w) => w && !COMPANY_NOISE.has(w));
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Does this email name the company? Its words must appear together, as whole words, in the
 * sender's name or address or in the subject or body. A one-word name shorter than 3 letters
 * ("HP" is fine as "hp", but "a" is not) would match too much and is never matched.
 */
export function mentionsCompany(company: string, email: { from: string; subject: string; body: string }): boolean {
  const words = companyWords(company);
  if (!words.length || words.join("").length < 2) return false;
  const name = new RegExp(`\\b${words.map(escape).join("[^a-z0-9]{0,3}")}\\b`);
  // The address's domain without dots and dashes catches "careers@acmecorp.com" for "Acme Corp".
  const squashed = words.join("");
  const domain = (email.from.toLowerCase().match(/@([a-z0-9.-]+)/)?.[1] ?? "").replace(/[^a-z0-9]/g, "");
  const text = `${email.from}\n${email.subject}\n${email.body}`.toLowerCase();
  return name.test(text) || (squashed.length >= 4 && domain.includes(squashed));
}

/** Does the email name this job title (most of its words, in order)? Used to tell two applications at one company apart. */
export function mentionsTitle(title: string, text: string): boolean {
  const words = title.toLowerCase().split(/[^a-z0-9+#]+/).filter((w) => w.length > 1);
  if (!words.length) return false;
  const t = text.toLowerCase();
  return new RegExp(words.map(escape).join("[^a-z0-9+#]{1,4}")).test(t);
}

export interface OpenApplication {
  id: string;
  company: string;
  title: string;
  /** When you applied (or added it): an email from before then can't be about it. */
  since: Date;
}

export interface EmailForMatch {
  from: string;
  subject: string;
  body: string;
  date: Date;
}

/**
 * Which application this rejection is about, or null when none or more than one could be.
 * Several open applications at the same company: the one whose title the email names, if
 * exactly one does; otherwise none (it's left for you).
 */
export function matchRejection(email: EmailForMatch, open: OpenApplication[]): { id: string } | { ambiguous: OpenApplication[] } | null {
  const candidates = open.filter((a) => email.date.getTime() >= a.since.getTime() - 86_400_000 && mentionsCompany(a.company, email));
  if (!candidates.length) return null;
  // A longer company name that matched beats a shorter one inside it ("Amazon Web Services" over "Amazon").
  const longest = Math.max(...candidates.map((a) => companyWords(a.company).length));
  const best = candidates.filter((a) => companyWords(a.company).length === longest);
  if (best.length === 1) return { id: best[0].id };
  const byTitle = best.filter((a) => mentionsTitle(a.title, `${email.subject}\n${email.body}`));
  if (byTitle.length === 1) return { id: byTitle[0].id };
  return { ambiguous: best };
}
