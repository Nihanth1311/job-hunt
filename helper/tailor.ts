// "Tailor with Claude on my Mac": the helper writes the resume with Claude Code, the command-line
// Claude that comes with your Claude subscription (no API key). For each run the site sends the
// job page's tailoring prompt; Claude Code writes the resume; the site scores it and either says
// "done" or sends the points to fix, which go back to the same Claude conversation (so it doesn't
// read the whole prompt again). Claude Code runs with no tools: it only writes text.

import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { TailorReply, TailorTask } from "../src/shared/tailor";
import type { Site } from "./api";

/** Longest one try may take (a long resume on a busy day is a few minutes). */
const TRY_TIMEOUT_MS = 10 * 60_000;
/** Sonnet writes these as well as Opus (tested 92-100 on both) and uses less of your plan. TAILOR_MODEL=opus to change. */
const MODEL = process.env.TAILOR_MODEL || "sonnet";
/** An empty folder to run in, so Claude Code doesn't read this project's own instructions. */
const WORK_DIR = path.join(os.tmpdir(), "jobhunt-tailor");

/** Where Claude Code is: CLAUDE_BIN, then your PATH, then where its installers put it, then the copy inside the Claude app. */
export function findClaude(): string | null {
  const home = os.homedir();
  const candidates = [
    process.env.CLAUDE_BIN,
    ...(process.env.PATH ?? "").split(path.delimiter).map((d) => d && path.join(d, process.platform === "win32" ? "claude.exe" : "claude")),
    path.join(home, ".local/bin/claude"),
    path.join(home, ".claude/local/claude"),
    "/opt/homebrew/bin/claude",
    "/usr/local/bin/claude",
    path.join(home, "Library/Application Support/Claude/claude-code-fixed/a/claude.app/Contents/MacOS/claude"),
  ];
  return candidates.find((p) => p && fs.existsSync(p)) ?? null;
}

interface Answer {
  text: string;
  session: string | null;
}

/** One Claude Code request in print mode. A session id continues that conversation. */
function ask(bin: string, prompt: string, session: string | null): Promise<Answer> {
  fs.mkdirSync(WORK_DIR, { recursive: true });
  const args = ["-p", "--output-format", "json", "--tools", "", "--strict-mcp-config", "--model", MODEL];
  if (session) args.push("--resume", session);
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { cwd: WORK_DIR, stdio: ["pipe", "pipe", "pipe"] });
    let out = "";
    let err = "";
    const timer = setTimeout(() => {
      child.kill("SIGTERM");
      reject(new Error("Claude Code took more than 10 minutes"));
    }, TRY_TIMEOUT_MS);
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on("close", () => {
      clearTimeout(timer);
      let body: { result?: string; is_error?: boolean; session_id?: string } | null = null;
      try {
        body = JSON.parse(out);
      } catch {
        return reject(new Error(plain(err || out) || "Claude Code gave no answer"));
      }
      if (body?.is_error || !body?.result) return reject(new Error(plain(body?.result ?? err) || "Claude Code gave no answer"));
      resolve({ text: body.result, session: body.session_id ?? null });
    });
    child.stdin.end(prompt);
  });
}

/** Claude Code's errors, said plainly. */
function plain(message: string): string {
  const m = message.trim().split("\n")[0].slice(0, 300);
  if (/authenticat|auth login|not logged in|log ?in/i.test(m)) return 'Claude Code isn\'t signed in on this Mac. In Terminal run "claude auth login" once, then press the button again.';
  if (/usage limit|rate limit|limit reached|out of (extra )?usage/i.test(m)) return "Your Claude plan's usage limit is reached for now. Try again after it resets.";
  return m;
}

/**
 * Write one resume: the first try from the site's prompt, then fixes until the site says done.
 * Everything Claude Code says goes to the site, which decides; the helper only carries messages.
 */
export async function tailor(site: Site, task: TailorTask, log: (...a: unknown[]) => void): Promise<void> {
  const label = `${task.job.title} at ${task.job.company}`;
  const bin = findClaude();
  if (!bin) {
    log(`${label}: Claude Code isn't installed on this Mac.`);
    await site.tailorReport(task.runId, { error: 'Claude Code isn\'t installed on this Mac. Install it (see Settings → Laptop helper), run "claude auth login" once, then press the button again.' });
    return;
  }
  let session: string | null = null;
  let message = task.prompt;
  let attempt = task.attempt;
  for (;;) {
    log(`${label}: Claude is writing try ${attempt}…`);
    let reply: TailorReply | null;
    try {
      let answer: Answer;
      try {
        answer = await ask(bin, message, session);
      } catch (e) {
        // A conversation that can't be continued: start again with the whole prompt and the fixes.
        if (!session || /signed in|usage limit/.test((e as Error).message)) throw e;
        answer = await ask(bin, `${task.prompt}\n\n${message}`, null);
      }
      session = answer.session;
      reply = await site.tailorReport(task.runId, { reply: answer.text });
    } catch (e) {
      const why = (e as Error).message;
      log(`${label}: stopped (${why})`);
      await site.tailorReport(task.runId, { error: why }).catch(() => null);
      return;
    }
    if (!reply) return log(`${label}: the site no longer has this request.`);
    if (reply.done) return log(`${label}: ${reply.message}`);
    message = reply.feedback;
    attempt = reply.attempt;
  }
}
