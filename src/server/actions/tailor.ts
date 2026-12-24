"use server";

// "Tailor with Claude on my Mac" from the job page (services/tailor.ts does the work).

import { revalidatePath } from "next/cache";
import { requireUser } from "../auth";
import { macHelperOnline } from "../services/autofill";
import { cancelTailor, latestTailor, queueTailor } from "../services/tailor";
import type { TailorRunView } from "@/shared/tailor";

export async function startMacTailor(jobId: string, track: string): Promise<{ run: TailorRunView; online: boolean } | { error: string }> {
  const { id: uid } = await requireUser();
  if (typeof jobId !== "string" || typeof track !== "string") return { error: "Bad request." };
  const out = await queueTailor(uid, jobId, track);
  if ("error" in out) return out;
  return { run: out, online: macHelperOnline(uid) };
}

/** Asked every few seconds by the job page while a run is going. */
export async function macTailorStatus(jobId: string): Promise<{ run: TailorRunView | null; online: boolean }> {
  const { id: uid } = await requireUser();
  const run = typeof jobId === "string" ? await latestTailor(uid, jobId) : null;
  return { run, online: macHelperOnline(uid) };
}

export async function cancelMacTailor(jobId: string, runId: string): Promise<void> {
  const { id: uid } = await requireUser();
  if (typeof runId === "string") await cancelTailor(uid, runId);
  if (typeof jobId === "string") revalidatePath(`/jobs/${jobId}`);
}

/** Once a run has saved its resume: show it in the job page's list of versions. */
export async function refreshJobPage(jobId: string): Promise<void> {
  await requireUser();
  if (typeof jobId === "string") revalidatePath(`/jobs/${jobId}`);
}
