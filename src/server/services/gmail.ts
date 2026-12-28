import "server-only";
import { and, eq, inArray } from "drizzle-orm";
import { decrypt, encrypt } from "../auth/crypto";
import { getDb, schema } from "../db";
import { sendPush } from "../notify/push";
import { addEvent, setApplicationStatus } from "./applications";
import { getState, setState } from "./settings";
import { htmlToText } from "@/shared/core/text";
import { classifyEmail, companyWords, isReceipt, matchApplication, nextStatus, rejectionStrength, sentByCompany, type EmailKind, type OpenApplication } from "@/shared/core/application-emails";
import { STATUS_LABEL } from "@/shared/types";

// Gmail: read your inbox for news about your applications and move them along the tracker:
// a rejection → Rejected, a test to take (HackerRank, Codility…) → Assessment, an invitation to
// talk (interview, a recruiter asking for a call) → Interview. Only ever forward.
//
// Connecting (Settings → Gmail) goes through Google's consent screen asking for read-only mail
// access (routes under /api/auth/gmail). Google hands back a refresh token, kept here encrypted in
// user_secrets like the other keys. On each scheduler pass, checkGmail() trades it for a short-lived
// access token, searches for new emails that might be one of those, and for each one that names exactly
// one of your open applications (shared/core/application-emails.ts), moves that application on,
// notes the email on its timeline and sends you a notification. Nothing is ever sent, changed or
// deleted in Gmail.

const SECRET = "gmailRefreshToken";
const API = "https://gmail.googleapis.com/gmail/v1/users/me";
/** Looked back this far the first time, so rejections already in your inbox count too. */
const FIRST_LOOKBACK_DAYS = 30;
/** Each later check overlaps the last by this much (mail can arrive with an older date). */
const OVERLAP_MS = 2 * 86_400_000;
/** Most emails read in one check. */
const MAX_MESSAGES = 100;
/** Message ids already read, so an overlapping check doesn't read them twice. */
const SEEN_KEEP = 800;

/** Applications an email can be about: still open, not yet an offer. (Saved ones: you haven't applied yet.) */
const OPEN_STATUSES = ["applied", "assessment", "interview"] as const;

/** Gmail's own search narrows the inbox to emails that might be about an application before any are read. */
const SEARCH_WORDS = [
  // next steps
  "assessment", "hackerrank", "hackerearth", "codility", "codesignal", "mettl", "testgorilla", "imocha", '"coding test"',
  '"coding challenge"', '"online test"', '"take-home"', "interview", "calendly", "hirevue", "karat", '"next round"', '"phone screen"',
  '"your availability"', '"quick call"', '"know more about you"', '"learn more about you"', '"schedule a call"',
  // a no
  "unfortunately", '"regret to inform"', '"move forward"', '"moving forward"', '"other candidates"', '"not been selected"',
  '"not selected"', "unsuccessful", '"not to proceed"', '"not proceed"', '"position has been filled"', '"pursue other"',
  '"more closely"', '"not be progressing"', '"not progress"', '"not be continuing"', '"relevant opportunities"',
];

export interface GmailRejection {
  at: string;
  /** The status it was moved to (missing on entries from before assessments and interviews counted: rejected). */
  to?: EmailKind;
  applicationId: string;
  company: string;
  title: string;
  subject: string;
}

/** Bumped when the kinds of email read change, so the next check reads the last 30 days again. */
const READER_VERSION = 4;

/** An email from a company you applied to that the reader couldn't make sense of: you decide. */
export interface GmailReview {
  messageId: string;
  at: string;
  applicationId: string;
  company: string;
  title: string;
  subject: string;
  from: string;
  /** The first lines of the email, so you can decide without opening Gmail. */
  snippet: string;
}
const REVIEW_KEEP = 20;
/** A no in soft words only moves an application on its own when it comes this long after you applied. */
const SOFT_TRUST_AFTER_MS = 2 * 86_400_000;

export interface GmailStatus {
  email: string;
  /** READER_VERSION of the last check (missing: rejections only). */
  version?: number;
  connectedAt: string;
  lastCheckAt?: string;
  /** Set when the last check failed; cleared by the next one that works. */
  error?: string;
  /** Emails about more than one open application at a company: left for you. */
  unsure?: { at: string; subject: string; company: string }[];
  /** Emails from a company you applied to that weren't clearly a no, a test or an invite. */
  review?: GmailReview[];
  recent: GmailRejection[];
}

export const getGmailStatus = (userId: string) => getState<GmailStatus>(userId, "gmail");

/** After "Connect Gmail": keep the refresh token encrypted, and start fresh. */
export async function saveGmailConnection(userId: string, email: string, refreshToken: string): Promise<void> {
  const db = await getDb();
  const sealed = encrypt(refreshToken);
  await db
    .insert(schema.userSecrets)
    .values({ userId, name: SECRET, value: sealed, updatedAt: new Date() })
    .onConflictDoUpdate({ target: [schema.userSecrets.userId, schema.userSecrets.name], set: { value: sealed, updatedAt: new Date() } });
  const old = await getGmailStatus(userId);
  await setState(userId, "gmail", { email, connectedAt: new Date().toISOString(), recent: old?.recent ?? [] } satisfies GmailStatus);
}

async function refreshToken(userId: string): Promise<string | null> {
  const db = await getDb();
  const [row] = await db
    .select()
    .from(schema.userSecrets)
    .where(and(eq(schema.userSecrets.userId, userId), eq(schema.userSecrets.name, SECRET)));
  return row ? decrypt(row.value) : null;
}

/** Forget the token here and ask Google to cancel it too. */
export async function disconnectGmail(userId: string): Promise<void> {
  const token = await refreshToken(userId);
  if (token) {
    await fetch("https://oauth2.googleapis.com/revoke", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token }),
      signal: AbortSignal.timeout(15_000),
    }).catch(() => undefined);
  }
  const db = await getDb();
  await db.delete(schema.userSecrets).where(and(eq(schema.userSecrets.userId, userId), eq(schema.userSecrets.name, SECRET)));
  await db
    .delete(schema.settings)
    .where(and(eq(schema.settings.userId, userId), inArray(schema.settings.key, ["state:gmail", "state:gmailSeen"])));
}

/** Thrown when Google no longer accepts the token: you must connect again. */
class GmailRevoked extends Error {}

async function accessToken(refresh: string): Promise<string> {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: process.env.GOOGLE_CLIENT_ID!,
      client_secret: process.env.GOOGLE_CLIENT_SECRET!,
      refresh_token: refresh,
      grant_type: "refresh_token",
    }),
    signal: AbortSignal.timeout(15_000),
  });
  if (res.status === 400 || res.status === 401) throw new GmailRevoked("Google no longer accepts this connection. Connect Gmail again.");
  if (!res.ok) throw new Error(`Google answered ${res.status} when renewing access`);
  return ((await res.json()) as { access_token: string }).access_token;
}

async function gmail<T>(token: string, path: string): Promise<T> {
  const res = await fetch(`${API}${path}`, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20_000) });
  if (res.status === 401 || res.status === 403) throw new GmailRevoked("Gmail refused access. Connect Gmail again.");
  if (!res.ok) throw new Error(`Gmail answered ${res.status}`);
  return (await res.json()) as T;
}

interface Part {
  mimeType?: string;
  headers?: { name: string; value: string }[];
  body?: { data?: string };
  parts?: Part[];
}
interface Message {
  id: string;
  internalDate: string;
  payload: Part;
}

/** The email's text: the plain-text part if there is one, else the HTML part made readable. */
function bodyText(p: Part): string {
  const all: Part[] = [];
  const walk = (x: Part) => (all.push(x), x.parts?.forEach(walk));
  walk(p);
  const decode = (x?: Part) => (x?.body?.data ? Buffer.from(x.body.data, "base64url").toString("utf8") : "");
  const plain = decode(all.find((x) => x.mimeType === "text/plain" && x.body?.data));
  if (plain.trim()) return plain;
  return htmlToText(decode(all.find((x) => x.mimeType === "text/html" && x.body?.data)));
}

const header = (p: Part, name: string) => p.headers?.find((h) => h.name.toLowerCase() === name)?.value ?? "";

export interface GmailCheckResult {
  read: number;
  rejected: GmailRejection[];
}

/**
 * Read new mail and close the applications it rejects. Safe to call often: each email is read
 * once. Does nothing for someone who hasn't connected Gmail.
 */
export async function checkGmail(userId: string): Promise<GmailCheckResult | null> {
  const status = await getGmailStatus(userId);
  const refresh = status && (await refreshToken(userId));
  if (!status || !refresh) return null;
  if (!process.env.GOOGLE_CLIENT_ID || !process.env.GOOGLE_CLIENT_SECRET) return null;

  const startedAt = new Date();
  try {
    const result = await runCheck(userId, status, refresh);
    const recent = [...result.rejected, ...status.recent].slice(0, 20);
    await setState(userId, "gmail", { ...status, recent, unsure: result.unsure, review: result.review, lastCheckAt: startedAt.toISOString(), version: READER_VERSION, error: undefined });
    return { read: result.read, rejected: result.rejected };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[gmail]", userId, message);
    // Tell the person once, when a working connection first stops working.
    if (e instanceof GmailRevoked && !status.error) {
      await sendPush(userId, { title: "Gmail disconnected", body: "Job Hunt can't read your rejection emails any more. Connect Gmail again in Settings.", url: "/settings#gmail" }).catch(() => 0);
    }
    await setState(userId, "gmail", { ...status, error: message.slice(0, 200) });
    throw e;
  }
}

async function runCheck(userId: string, status: GmailStatus, refresh: string) {
  const token = await accessToken(refresh);
  const db = await getDb();
  const open: OpenApplication[] = (
    await db
      .select()
      .from(schema.applications)
      .where(and(eq(schema.applications.userId, userId), inArray(schema.applications.status, [...OPEN_STATUSES])))
  ).map((a) => ({ id: a.id, status: a.status, company: a.company, title: a.title, since: a.appliedAt ?? a.createdAt }));
  if (!open.length) return { read: 0, rejected: [], unsure: status.unsure ?? [], review: status.review ?? [] };

  const from = status.lastCheckAt && status.version === READER_VERSION
    ? new Date(new Date(status.lastCheckAt).getTime() - OVERLAP_MS)
    : new Date(Date.now() - FIRST_LOOKBACK_DAYS * 86_400_000);
  const q = `after:${Math.floor(from.getTime() / 1000)} -in:sent -in:chats -in:drafts {${[...SEARCH_WORDS, ...fromCompanies(open)].join(" ")}}`;
  const list = await gmail<{ messages?: { id: string }[] }>(token, `/messages?maxResults=${MAX_MESSAGES}&q=${encodeURIComponent(q)}`);

  // A newer reader reads every email again: one it skipped before may now count.
  const seen = new Set(status.version === READER_VERSION ? ((await getState<string[]>(userId, "gmailSeen")) ?? []) : []);
  const fresh = (list.messages ?? []).filter((m) => !seen.has(m.id));
  const rejected: GmailRejection[] = [];
  const unsure = [...(status.unsure ?? [])];
  const review = [...(status.review ?? [])];
  const asked: GmailReview[] = [];

  // Oldest first, so the timeline reads in order.
  const messages: Message[] = [];
  for (const m of fresh) messages.push(await gmail<Message>(token, `/messages/${m.id}?format=full`));
  messages.sort((a, b) => Number(a.internalDate) - Number(b.internalDate));

  for (const msg of messages) {
    seen.add(msg.id);
    const subject = header(msg.payload, "subject");
    const email = { from: header(msg.payload, "from"), subject, body: bodyText(msg.payload).slice(0, 8000), date: new Date(Number(msg.internalDate)) };
    let kind = classifyEmail(email.subject, email.body, email.from);
    // A no in soft words within 2 days of applying is more likely the "thanks for applying" receipt
    // than a real no (Apple, Dec 2026): you decide, the application isn't moved.
    if (kind === "rejected" && rejectionStrength(email.subject, email.body) !== "explicit") {
      const one = matchApplication(email, open);
      const app = one && "id" in one ? open.find((a) => a.id === one.id) : undefined;
      if (app && email.date.getTime() - app.since.getTime() < SOFT_TRUST_AFTER_MS) kind = null;
    }
    if (!kind) {
      // Not clearly a no, a test or an invite, but sent by a company you applied to: never dropped
      // silently. It goes on the "Check these" list (Settings → Gmail) with buttons, and you're told.
      const one = matchApplication(email, open);
      const app = one && "id" in one ? open.find((a) => a.id === one.id) : undefined;
      if (app && sentByCompany(app.company, email.from) && !isReceipt(email.subject, email.body) && !review.some((r) => r.messageId === msg.id)) {
        const item: GmailReview = {
          messageId: msg.id,
          at: email.date.toISOString(),
          applicationId: app.id,
          company: app.company,
          title: app.title,
          subject: subject.slice(0, 200),
          from: email.from.slice(0, 120),
          snippet: email.body.replace(/\s+/g, " ").trim().slice(0, 400),
        };
        review.unshift(item);
        asked.push(item);
      }
      continue;
    }
    // Matched against every open application, even ones this email can't move: a reminder about a
    // test you're already at Assessment for must find that application, not another one there.
    const match = matchApplication(email, open);
    if (!match) continue;
    if ("ambiguous" in match) {
      if (match.ambiguous.some((a) => nextStatus(a.status, kind))) {
        unsure.unshift({ at: email.date.toISOString(), subject: subject.slice(0, 200), company: match.ambiguous[0].company });
      }
      continue;
    }
    const app = open.find((a) => a.id === match.id)!;
    const to = nextStatus(app.status, kind);
    if (!to) continue; // already there or further along
    app.status = to;
    await setApplicationStatus(userId, app.id, to);
    const what = to === "rejected" ? "Rejection email" : to === "assessment" ? "Assessment email" : "Next-round email";
    await addEvent(app.id, "note", `${what} (${email.date.toISOString().slice(0, 10)}): “${subject}” from ${email.from}. Moved to ${STATUS_LABEL[to]} automatically.`);
    rejected.push({ at: email.date.toISOString(), to, applicationId: app.id, company: app.company, title: app.title, subject: subject.slice(0, 200) });
  }

  await setState(userId, "gmailSeen", [...seen].slice(-SEEN_KEEP));
  if (asked.length) {
    await sendPush(userId, {
      title: asked.length > 1 ? `${asked.length} emails to check` : `Email from ${asked[0].company}: check it`,
      body: `Job Hunt couldn't tell what ${asked.length > 1 ? "these say" : `“${asked[0].subject}” says`}. One tap in Settings → Gmail moves the application.`,
      url: "/settings#gmail",
    }).catch(() => 0);
  }
  if (rejected.length) {
    const lines = rejected.map((r) => `${r.company} → ${STATUS_LABEL[r.to ?? "rejected"]}`).join(", ");
    const one = rejected[0];
    await sendPush(userId, {
      title:
        rejected.length > 1
          ? `${rejected.length} application updates from Gmail`
          : one.to === "assessment"
            ? `Assessment: ${one.company}`
            : one.to === "interview"
              ? `Next round: ${one.company}`
              : `Rejected: ${one.company}`,
      body: `From your email: ${lines}. Wrong? Open the tracker and change it.`,
      url: rejected.length === 1 ? `/tracker/${one.applicationId}` : "/tracker",
    }).catch(() => 0);
  }
  // An application that has moved on since (you changed it, or a later email did) needs no answer.
  const stillOpen = new Set(open.map((a) => a.id));
  return { read: messages.length, rejected, unsure: unsure.slice(0, 10), review: review.filter((r) => stillOpen.has(r.applicationId)).slice(0, REVIEW_KEEP) };
}

/**
 * Gmail search terms for "sent by one of the companies you applied to", so their emails are read
 * whatever words they use: from:jfrog matches no-reply@jfrog.com and "JFrog Careers".
 */
function fromCompanies(open: OpenApplication[]): string[] {
  const terms = new Set<string>();
  for (const a of open) {
    const words = companyWords(a.company).filter((w) => /^[a-z0-9]+$/.test(w));
    if (!words.length || words.join("").length < 3) continue;
    terms.add(`from:${words.join("")}`);
    if (words.length > 1) terms.add(`from:"${words.join(" ")}"`);
    if (terms.size >= 120) break;
  }
  return [...terms];
}

/** Your answer for an email on the "Check these" list: move the application, or leave it. */
export async function answerGmailReview(userId: string, messageId: string, to: EmailKind | "ignore"): Promise<string> {
  const status = await getGmailStatus(userId);
  const item = status?.review?.find((r) => r.messageId === messageId);
  if (!status || !item) return "Already handled.";
  const review = status.review!.filter((r) => r.messageId !== messageId);
  let recent = status.recent;
  if (to !== "ignore") {
    await setApplicationStatus(userId, item.applicationId, to);
    await addEvent(item.applicationId, "note", `Email (${item.at.slice(0, 10)}): “${item.subject}” from ${item.from}. You marked it ${STATUS_LABEL[to]}.`);
    recent = [{ at: item.at, to, applicationId: item.applicationId, company: item.company, title: item.title, subject: item.subject }, ...recent].slice(0, 20);
  }
  await setState(userId, "gmail", { ...status, review, recent });
  return to === "ignore" ? `Left ${item.company} as it is.` : `${item.company} → ${STATUS_LABEL[to]}.`;
}
