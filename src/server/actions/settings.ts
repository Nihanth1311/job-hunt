"use server";

// "use server" makes every exported function here a server action: a screen calls it like an
// ordinary function, and Next.js turns that call into a request to the server, runs the function
// there and sends the result back. Each one starts with requireUser() (or requireAdmin()), because
// anyone could send that request by hand: the sign-in check can't be left to the screen.

import { revalidatePath } from "next/cache";
import { invite, removePerson } from "../services/accounts";
import { requireAdmin, requireUser } from "../auth";
import { fillFromPool, sendMorningDigest } from "../fetching/fetcher";
import { COMPANY_BY_ID } from "../fetching/sources/companies/registry";
import { rescoreAll } from "../services/jobs";
import { sendTelegram } from "../notify/telegram";
import { answerGmailReview, checkGmail, disconnectGmail } from "../services/gmail";
import { getPreferences, getSecrets, savePreferences, saveProfile, SECRET_NAMES, setSecret, setTelegramEnabled, telegramEnabled, type SecretName } from "../services/settings";
import { STATUS_LABEL, type Preferences, type Profile } from "@/shared/types";

const refreshAll = () => revalidatePath("/", "layout");

export async function saveProfileAction(profile: Profile) {
  const { id: uid } = await requireUser();
  await saveProfile(uid, profile);
  await rescoreAll(uid);
  refreshAll();
}

export async function savePreferencesAction(prefs: Preferences) {
  const { id: uid } = await requireUser();
  // The company list is saved on its own (below); don't let an older copy of the form undo it.
  const current = await getPreferences(uid);
  await savePreferences(uid, { ...prefs, skippedCompanies: current.skippedCompanies });
  await rescoreAll(uid);
  refreshAll();
}

/** Follow or stop following companies from the built-in list. Newly followed ones fill in from the shared pool. */
export async function setCompaniesFollowed(ids: string[], follow: boolean) {
  const { id: uid } = await requireUser();
  const prefs = await getPreferences(uid);
  const skipped = new Set(prefs.skippedCompanies);
  // Only ids of companies that exist in the built-in list.
  ids = (Array.isArray(ids) ? ids : []).filter((id) => typeof id === "string" && COMPANY_BY_ID.has(id));
  for (const id of ids) {
    if (follow) skipped.delete(id);
    else skipped.add(id);
  }
  await savePreferences(uid, { ...prefs, skippedCompanies: [...skipped] });
  if (follow) await fillFromPool(uid, { companies: ids }); // just these companies, from the whole pool
  revalidatePath("/settings");
}

// ---------- Your API keys ----------

/** Save the keys that were changed. An empty value removes that key. */
export async function saveApiKeys(changes: Partial<Record<SecretName, string>>): Promise<string> {
  const { id: uid } = await requireUser();
  for (const [name, value] of Object.entries(changes)) {
    if (!(SECRET_NAMES as readonly string[]).includes(name) || typeof value !== "string") continue;
    try {
      await setSecret(uid, name as SecretName, value);
    } catch {
      return `That ${name === "jsearchKey" ? "Google Jobs key" : name === "telegramBotToken" ? "Telegram bot token" : "Telegram chat id"} doesn't look right. Copy it again and check for stray spaces.`;
    }
  }
  refreshAll();
  return "Saved.";
}

/** One cheap request to check a Google Jobs (JSearch) key works, and how much of the month's quota is left. */
export async function testJsearchKey(): Promise<string> {
  const { id: uid } = await requireUser();
  const { jsearchKey } = await getSecrets(uid);
  if (!jsearchKey) return "Add a key first.";
  const res = await fetch("https://jsearch.p.rapidapi.com/search-v2?query=software%20engineer%20jobs%20in%20India&country=in&date_posted=today", {
    headers: { "X-RapidAPI-Key": jsearchKey, "X-RapidAPI-Host": "jsearch.p.rapidapi.com" },
    signal: AbortSignal.timeout(60_000),
  }).catch((e: Error) => e);
  if (res instanceof Error) return `Couldn't reach RapidAPI (${res.message}).`;
  if (res.status === 403) return "This key isn't subscribed to JSearch yet. Open JSearch on RapidAPI and subscribe to the free Basic plan.";
  if (res.status === 401) return "RapidAPI doesn't recognise this key. Copy it again from RapidAPI.";
  if (!res.ok) return `RapidAPI answered ${res.status}.`;
  const left = res.headers.get("x-ratelimit-requests-remaining");
  return `Works.${left ? ` ${left} searches left this month.` : ""}`;
}

export async function sendTestNotification(): Promise<string> {
  const { id: uid } = await requireUser();
  try {
    await sendTelegram(await getSecrets(uid), "✅ Job Hunt is connected. Job alerts and your morning digest will arrive here.");
    return "Sent! Check Telegram.";
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}

export async function sendDigestNow(): Promise<string> {
  const { id: uid } = await requireUser();
  try {
    await sendMorningDigest(uid);
    return "Digest sent.";
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}

// ---------- Admin: who can sign in ----------

export async function inviteAction(email: string): Promise<string | null> {
  const admin = await requireAdmin();
  const error = await invite(email, admin.email);
  revalidatePath("/admin");
  return error;
}

export async function removePersonAction(email: string, deleteData: boolean): Promise<void> {
  const admin = await requireAdmin();
  if (email.trim().toLowerCase() === admin.email) return;
  await removePerson(email, deleteData);
  revalidatePath("/admin");
}

/** Admin: show or hide Telegram alerts for everyone. Returns the saved state. */
export async function setTelegramForEveryone(on: boolean): Promise<boolean> {
  await requireAdmin();
  await setTelegramEnabled(Boolean(on));
  refreshAll();
  return telegramEnabled();
}

// ---------- Gmail (rejection emails) ----------

/** Read new mail about your applications now, instead of waiting for the next automatic check. */
export async function checkGmailNow(): Promise<string> {
  const { id: uid } = await requireUser();
  try {
    const r = await checkGmail(uid);
    refreshAll();
    if (!r) return "Gmail isn't connected.";
    if (!r.rejected.length) return r.read ? `Read ${r.read} new email${r.read === 1 ? "" : "s"}; none moved an open application.` : "No new emails about your applications.";
    return `Moved: ${r.rejected.map((x) => `${x.company} → ${STATUS_LABEL[x.to ?? "rejected"]}`).join(", ")}.`;
  } catch (e) {
    refreshAll();
    return e instanceof Error ? e.message : String(e);
  }
}

/** An email on the "Check these" list: Rejected / Assessment / Interview, or leave the application as it is. */
export async function answerGmailReviewAction(messageId: string, to: "rejected" | "assessment" | "interview" | "ignore"): Promise<string> {
  const { id: uid } = await requireUser();
  if (!["rejected", "assessment", "interview", "ignore"].includes(to)) return "Unknown answer.";
  const msg = await answerGmailReview(uid, String(messageId), to);
  refreshAll();
  return msg;
}

export async function disconnectGmailAction(): Promise<void> {
  const { id: uid } = await requireUser();
  await disconnectGmail(uid);
  refreshAll();
}
