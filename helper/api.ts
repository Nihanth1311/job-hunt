// Talking to your Job Hunt site. Every request carries this laptop's token; the site answers
// only the /api/helper/ addresses with it.

import type { AutofillReport, HelperTask, RunStatus } from "../src/shared/autofill";
import type { TailorReply, TailorTask } from "../src/shared/tailor";
import type { Config } from "./config";

/** The site answered 401: this laptop's token no longer works. The helper stops instead of trying again. */
export class LinkError extends Error {}

/**
 * The requests the helper makes: hello and next (GET /api/helper/next), report (POST …/runs/<id>),
 * resume (GET …/runs/<id>/resume), and tailorReport (POST …/tailor/<id>) for resumes written with Claude Code.
 */
export class Site {
  constructor(private readonly config: Config) {}

  private async call(path: string, init: RequestInit = {}, timeoutMs = 30_000): Promise<Response> {
    const res = await fetch(new URL(path, this.config.site), {
      ...init,
      headers: { ...init.headers, authorization: `Bearer ${this.config.token}`, "user-agent": "jobhunt-helper" },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (res.status === 401) throw new LinkError("This laptop isn't linked to your account any more. Link it again in Settings → Laptop helper.");
    return res;
  }

  /**
   * First contact. A free Render server may be asleep and take a minute to wake, so this waits
   * longer and tries a few times.
   */
  async hello(): Promise<{ account: string; task: HelperTask | null; cancel: string[]; tailor: TailorTask | null }> {
    let last: unknown;
    for (let i = 0; i < 4; i++) {
      try {
        const res = await this.call("/api/helper/next?first=1&mac=1", {}, 90_000);
        if (!res.ok) throw new Error(`the site answered ${res.status}`);
        const body = (await res.json()) as { account: string; task: HelperTask | null; cancel: string[]; tailor?: TailorTask | null };
        return { ...body, tailor: body.tailor ?? null };
      } catch (e) {
        if (e instanceof LinkError) throw e;
        last = e;
        await new Promise((r) => setTimeout(r, 5000));
      }
    }
    throw new Error(`Can't reach ${this.config.site} (${last instanceof Error ? last.message : String(last)}).`);
  }

  /** Anything to do? Cheap for the site: it answers from memory when nothing changed. */
  async next(): Promise<{ task: HelperTask | null; cancel: string[]; tailor: TailorTask | null }> {
    const res = await this.call("/api/helper/next?mac=1");
    if (res.status === 204) return { task: null, cancel: [], tailor: null };
    if (!res.ok) throw new Error(`the site answered ${res.status}`);
    const body = (await res.json()) as { task: HelperTask | null; cancel?: string[]; tailor?: TailorTask | null };
    return { task: body.task, cancel: body.cancel ?? [], tailor: body.tailor ?? null };
  }

  /** One try of a resume written with Claude Code (its reply, or why it failed). The site answers done, or what to fix next. */
  async tailorReport(runId: string, body: { reply?: string; error?: string }): Promise<TailorReply | null> {
    // Scoring and the LaTeX check can take a minute on a sleepy server.
    const res = await this.call(`/api/helper/tailor/${encodeURIComponent(runId)}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }, 120_000);
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`the site answered ${res.status}`);
    return (await res.json()) as TailorReply;
  }

  /** Tell the site how a form went. Returns the run's status afterwards ("cancelled": close the tab). */
  async report(runId: string, status: RunStatus, message: string, report: AutofillReport = {}): Promise<RunStatus | null> {
    const res = await this.call(`/api/helper/runs/${encodeURIComponent(runId)}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ status, message, report }),
    });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`the site answered ${res.status}`);
    return ((await res.json()) as { status: RunStatus }).status;
  }

  /** Download the resume PDF chosen for this form. */
  async resume(runId: string): Promise<Buffer> {
    const res = await this.call(`/api/helper/runs/${encodeURIComponent(runId)}/resume`, {}, 120_000);
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(body.error ?? `Couldn't download the resume (${res.status}).`);
    }
    return Buffer.from(await res.arrayBuffer());
  }
}
