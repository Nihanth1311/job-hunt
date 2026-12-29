// Reading emails about your applications: is this a rejection, an assessment to take, or a
// next round (interview, a recruiter asking to talk)? And which of your applications is it about?
// Pure functions (no network, no database), used by the Gmail check in server/services/gmail.ts.
//
// Deliberately cautious: a wrong guess changes a live application (and rejected ones are deleted
// a day later). So an email must clearly read as one of these and name exactly one of your open
// applications; anything unclear is left alone. Surveys, "we received your application" and job
// alerts never count.

/** Phrases recruiters use to say no. Matched against the subject and body, lowercased. */
const REJECTION_PHRASES: RegExp[] = [
  /\b(will|would) not be (continuing|moving ahead|taking (your|this) (application|candidacy))\b/,
  /\bnot (be )?continuing with your (application|candidacy|profile)\b/,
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
  /\bwe (are|will) unable to offer you\b/,
];

/**
 * Phrases that usually mean no but can turn up elsewhere ("unfortunately… we can't reply to every
 * applicant" in a receipt). Trusted less: see rejectionStrength.
 */
const LOOSE_PHRASES: RegExp[] = [
  /\bunfortunately\b[^.]{0,200}\b(not|no|none|won't|will not|don't|do not|doesn't|does not|isn't|aren't|unable|cannot|can't|no longer|other candidates?|another candidate)\b/,
  // "We don't have any relevant opportunities that fit your skills" (JFrog), "no suitable openings at the moment".
  /\b(don't|do not|doesn't|does not) (currently )?have (any )?(relevant|suitable|matching|open|available)? ?(opportunit(y|ies)|positions?|roles?|openings?|vacanc(y|ies))\b[^.]{0,80}\b(fit|match|suit|align)/,
  /\bno (relevant|suitable|matching) (opportunit(y|ies)|positions?|roles?|openings?|vacanc(y|ies))\b/,
  /\bmore closely (match|matches|aligned?)\b/,
  /\bnot (a|the right) (fit|match) (for|at) (this|the) (time|role|position)\b/,
  /\bkeep your (resume|cv|profile|details) on (file|record)\b/,
];

/**
 * "We've received your application and will review it; if you match, we'll be in touch": the
 * receipt companies send minutes after you apply (Apple's "Thanks for your interest in Apple.").
 * Its polite words ("thank you for your interest… at this time… future opportunities") are not a no.
 */
const RECEIPT_LIKE =
  /\b(we('ve| have)? (received|got) your (application|resume|cv)|application (has been |was )?(received|submitted|completed?)\b|(we('ll| will)|team will|recruiters? will) (now )?(carefully )?(review|be reviewing)|look forward to reviewing|if (your|you|there)[^.]{0,120}\b(match|fit|suit|align|qualif\w*|selected|shortlisted|move forward)\b[^.]{0,120}\b(contact|reach out|be in touch|get back|hear from))/;

/** Emails that mention those words but aren't a no to you: job alerts, offers, interview invites. */
const NOT_REJECTION: RegExp[] = [
  /\b(congratulations|pleased to (offer|inform you that you)|offer letter|we('d| would) like to (invite|schedule|move forward with you))\b/,
  /\b(job alert|jobs? (you may|you might) (like|be interested)|recommended jobs|new jobs? for you|unsubscribe from (these|this) (job )?alerts?)\b/,
  // A receipt's fine print: "unfortunately, due to the volume we can't reply to every applicant".
  /\b(due to (the )?(high|large|huge) (volume|number)|(respond|reply) to (every|each|all) (applicant|candidate|application)|only (shortlisted|selected|successful) (candidates|applicants) will be contacted)/,
];

/**
 * Softer signs of a no, for rejections worded in a way none of the phrases above catch
 * ("Unfortunately, at this moment we don't have any relevant opportunities… best of luck").
 * Counted only when the email also has a sad word (NEG_TONE) and isn't an invitation to talk.
 */
const NEG_TONE = /\b(unfortunately|regret(fully)?|sorry|sadly|disappointing)\b/;
const SOFT_SIGNS: RegExp[] = [
  /\b((after|following|upon) (careful|thorough|much|due) (consideration|review|evaluation|deliberation)|carefully (considered|reviewed|evaluated|assessed))\b/,
  /\b(best of luck|good luck|wish(ing)? you (the very best|the best|all the best|success|luck|well)|success in your (job )?(search|career|future)|future (endeavou?rs|career|search))\b/,
  /\b(at (this|the) (time|moment|stage|point)|at present|for now|currently)\b/,
  /\b(future (opportunit(y|ies)|openings?|roles?|positions?|vacanc(y|ies))|keep (you|your (resume|cv|profile|details)) (in mind|on (file|record))|in (our|the) (talent )?(pool|database))\b/,
  /\b(thank(s| you) (so much )?for (your|the) (interest|time|patience|application)|thank(s| you) for (applying|considering)|appreciate (your|the) (interest|time|effort))\b/,
  /\b(not (a |the right )?(fit|match)|(doesn't|don't|does not|do not) (fit|match|align)|other (candidates|applicants|profiles)|different direction|no longer (considering|available|open|hiring)|(role|position|opening) (is|has been) (closed|filled|cancelled|on hold)|relevant opportunit(y|ies))\b/,
];

const flat = (subject: string, body: string) => `${subject}\n${body}`.toLowerCase().replace(/[’‘]/g, "'").replace(/\s+/g, " ");

/** How strongly the email reads as a rejection: the number of distinct clear phrases found (0 = not one). */
export function rejectionScore(subject: string, body: string): number {
  const text = flat(subject, body);
  if (NOT_REJECTION.some((r) => r.test(text))) return 0;
  return REJECTION_PHRASES.filter((r) => r.test(text)).length;
}

/**
 * "explicit": a no in so many words ("decided not to move forward", "not been selected"): always
 * believed. "loose": no-ish words only (JFrog's "unfortunately… we don't have relevant
 * opportunities", or a soft no): believed unless the email reads like a receipt, and moved on its
 * own only when it comes more than 2 days after you applied (server/services/gmail.ts).
 */
export function rejectionStrength(subject: string, body: string): "explicit" | "loose" | null {
  const text = flat(subject, body);
  if (NOT_REJECTION.some((r) => r.test(text))) return null;
  if (REJECTION_PHRASES.some((r) => r.test(text))) return "explicit";
  if (LOOSE_PHRASES.some((r) => r.test(text)) || softRejection(subject, body)) return "loose";
  return null;
}

/** Does the email read like "we received your application, we'll review it"? */
export const receiptLike = (subject: string, body: string) => RECEIPT_LIKE.test(flat(subject, body));

/** A no in softer words: a sad word plus at least two of SOFT_SIGNS. */
export function softRejection(subject: string, body: string): boolean {
  const text = flat(subject, body);
  if (NOT_REJECTION.some((r) => r.test(text)) || !NEG_TONE.test(text)) return false;
  return SOFT_SIGNS.filter((r) => r.test(text)).length >= 2;
}

/** Never an update about your application: feedback surveys, newsletters, job alerts. */
const IGNORE: RegExp[] = [
  /\b(survey|questionnaire|rate your (experience|interview|application)|how (did we do|was your (experience|interview))|share your feedback|give us (your )?feedback|candidate (experience|feedback) (survey|form))\b/,
  /\b(job alert|jobs? (you may|you might) (like|be interested)|recommended jobs|new jobs? for you|unsubscribe from (these|this) (job )?alerts?|weekly digest|newsletter)\b/,
];

/** Online-test sites: an email from or linking to one of them is an assessment. */
const TEST_SITES = /\b(hackerrank|hackerearth|codility|codesignal|mettl|testgorilla|imocha|coderbyte|testdome|glider\.ai|talview|amcat|interviewbit|doselect|hirepro|xobin|vervoe|criteria corp|shl\.com|pymetrics|harver)\b/;
const ASSESSMENT_WORDS = /\b(online assessment|online test|coding (assessment|challenge|test|round|exercise)|technical (assessment|test|challenge)|take[- ]home (assignment|test|challenge|exercise|task)|aptitude test|assessment link|hiring (test|assessment)|skills? (test|assessment)|programming (test|challenge)|\boa\b)/;
const INVITE_TO_DO = /\b(invite[sd]? you to (take|complete|attempt)|please (complete|take|attempt|finish)|you (have been|are|'ve been) invited to|complete (the|this|your) (assessment|test|challenge|assignment)|(start|begin|take) (the|your) (assessment|test|challenge)|link (to|for) (the|your) (assessment|test)|within \d+ (hours|days)|deadline|expires? (on|in))\b/;

/** Video-interview sites, and scheduling links a recruiter sends to book a call. */
const INTERVIEW_SITES = /\b(hirevue|karat|calendly\.com|goodtime\.io|cal\.com|modernloop|yardstik|brighthire)\b/;
const INTERVIEW_PHRASES: RegExp[] = [
  /\b(invite|invitation|invited|inviting) (you )?(to|for) (an? |the |your )?(\w+ )?(interview|phone screen|screening call|call|conversation|chat|discussion|round|meeting)\b/,
  /\binterview (invitation|invite|scheduled|confirmation|details|request)\b/,
  /\b(schedule|set up|arrange|book|line up) (a |an |your |the )?(\w+ )?(time|call|interview|chat|phone screen|conversation|meeting|discussion)\b/,
  /\b(next round|next stage|next step in (the|our) (interview|hiring) process|shortlisted for (the )?(next|interview)|selected for (the )?(next|interview))/,
  /\b(like|happy|pleased|excited|glad) to (move|take|invite) (you |your (application|candidacy|profile) )?(forward|ahead|to the next)/,
  /\b(learn|know|hear|understand) more about (you|your (background|experience|profile))\b/,
  /\b(quick|brief|short|introductory|intro) (call|chat|conversation|discussion)\b/,
  /\bare you (available|free|open) (for|to) (a |an )?(call|chat|talk|discussion|interview|connect)/,
  /\b(what|which) (time|day|slot)s? (works?|suits?|would work)\b/,
  /\b(share|send|let me know) your availability\b/,
  /\b(came across|reviewed|impressed (by|with)) your (profile|resume|cv|application)\b[^.]{0,120}\b(call|chat|talk|discuss|connect|interview)\b/,
];
/** "We received your application… if shortlisted we'll be in touch": not a next round yet. */
const ONLY_RECEIVED = /\b(we('ve| have)? received your application|application (has been )?(received|submitted)|thank(s| you) for (applying|your application|submitting))\b/;
const CONDITIONAL = /\bif (your|you|we|there)[^.]{0,80}\b(will|'ll|may)\b[^.]{0,80}\b(contact|reach out|be in touch|get back|schedule)/;

export type EmailKind = "rejected" | "assessment" | "interview";

/**
 * What this email means for your application, or null for anything else. In order: surveys and
 * alerts never count; a test to take wins (its fine print often says "unfortunately, if you don't
 * finish…"); then a no; then an invitation to talk.
 */
export function classifyEmail(subject: string, body: string, from = ""): EmailKind | null {
  const text = flat(subject, body);
  const sender = from.toLowerCase();
  if (IGNORE.some((r) => r.test(text))) return null;

  const testSite = TEST_SITES.test(sender) || TEST_SITES.test(text);
  if ((testSite || ASSESSMENT_WORDS.test(text)) && INVITE_TO_DO.test(text)) return "assessment";

  const interviewSignals = INTERVIEW_PHRASES.filter((r) => r.test(text)).length + (INTERVIEW_SITES.test(sender) || INTERVIEW_SITES.test(text) ? 1 : 0);
  // An explicit no always counts. "Unfortunately that slot is no longer free, what time works?" is a
  // reschedule: no-ish words lose to an invitation to talk, and to a receipt (see RECEIPT_LIKE).
  const strength = rejectionStrength(subject, body);
  if (strength === "explicit") return "rejected";
  const receipt = RECEIPT_LIKE.test(text);

  if (interviewSignals > 0) {
    // A receipt that only promises to call if you're shortlisted is not an invitation.
    if (ONLY_RECEIVED.test(text) && (CONDITIONAL.test(text) || interviewSignals < 2)) return null;
    return "interview";
  }
  if (strength === "loose" && !receipt) return "rejected";
  return null;
}

/** "We received your application", with no hint of a no in it: not worth asking you about. */
export function isReceipt(subject: string, body: string): boolean {
  const text = flat(subject, body);
  // Any sad word ("unfortunately…") and it is shown to you instead: never dropped unseen.
  return (ONLY_RECEIVED.test(text) || RECEIPT_LIKE.test(text)) && !NEG_TONE.test(text) && !rejectionStrength(subject, body);
}

/** Marketing and news mail: product launches, offers, newsletters, event invites. */
const PROMO = /\b(unsubscribe|view (this email )?in (your )?browser|newsletter|shop (now|the)|buy now|order now|pre-?order|limited time|% off|sale ends|special offer|apple (tv|music|arcade|one|card|pay|store)|update your preferences|manage (your )?(email )?(preferences|subscriptions?)|you('re| are) receiving this (email )?because)\b/;
/** Words an email about one of your applications nearly always has. */
const APPLICATION_WORDS = /\b(your (job )?(application|candidacy|interview|resume|cv|profile)|you applied|applying (for|to)|applied (for|to)|position|role|recruit(er|ing|ment)|hiring (team|manager|process)|candidate|interview|assessment|opening|vacanc(y|ies))\b/;

/**
 * Is this email about an application at all, not the company's newsletter or a sale? Needs an
 * application word; mail that looks like marketing (or comes with an unsubscribe header) needs
 * one that names your application.
 */
export function aboutApplication(subject: string, body: string, listUnsubscribe = ""): boolean {
  const text = flat(subject, body);
  if (!APPLICATION_WORDS.test(text)) return false;
  if (listUnsubscribe || PROMO.test(text)) return /\b(your (job )?(application|candidacy|interview)|you applied|applied (for|to))\b/.test(text);
  return true;
}

/**
 * Was the email sent by the company itself (its name or domain in the From line), not a job
 * board mentioning it? Such an email that classifyEmail can't read is shown to you to decide.
 */
export function sentByCompany(company: string, from: string): boolean {
  return mentionsCompany(company, { from, subject: "", body: "" });
}

/** Where an application stands, for "forward only": an email never moves one back. */
const STAGE: Record<string, number> = { saved: 0, applied: 1, assessment: 2, interview: 3 };

/** The status this email moves an application to, or null when it would not move it forward. */
export function nextStatus(current: string, kind: EmailKind): EmailKind | null {
  if (!(current in STAGE)) return null; // offer, rejected: left alone
  if (kind === "rejected") return current === "saved" ? null : "rejected";
  return STAGE[kind] > STAGE[current] ? kind : null;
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
  status: string;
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
 * Which application this email is about, or null when none or more than one could be.
 * Several open applications at the same company: the one whose title the email names, if
 * exactly one does; otherwise none (it's left for you).
 */
export function matchApplication(email: EmailForMatch, open: OpenApplication[]): { id: string } | { ambiguous: OpenApplication[] } | null {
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
