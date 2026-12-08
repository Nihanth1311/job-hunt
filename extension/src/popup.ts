/// <reference types="chrome" />
// The extension's menu: link it to your Job Hunt account, switch "Go to the next page by itself",
// and see the applications in progress.

import type { PopupState, ToBackground } from "./messages";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
/** If the background part doesn't answer (it failed to start, or is an older copy), say what to do. */
const NO_ANSWER = "The extension's background part didn't answer. Open chrome://extensions, press the reload arrow on Job Hunt Autofill (if it shows an Errors button, tell us what it says), then try again.";
const send = async (msg: ToBackground): Promise<PopupState> => {
  const answer = (await chrome.runtime.sendMessage(msg).catch(() => null)) as PopupState | null;
  return answer && "settings" in answer ? answer : { settings: null, runs: [], error: NO_ANSWER };
};

const STATUS: Record<string, string> = {
  waiting: "waiting for you or the page",
  filling: "filling",
  needs_you: "needs you",
  review: "ready for you to submit",
  submitted: "submitted",
};

function show(state: PopupState) {
  const s = state.settings;
  $("unlinked").hidden = !!s;
  $("linked").hidden = !s;
  $("error").hidden = !state.error;
  $("error").textContent = state.error ?? "";
  if (!s) return;
  $("account").textContent = s.account ?? "your account";
  $("site").textContent = s.site.replace(/^https?:\/\//, "");
  $<HTMLInputElement>("autoNext").checked = s.autoNext;
  $("runsBox").hidden = !state.runs.length;
  const list = $("runs");
  list.replaceChildren(
    ...state.runs.map((r) => {
      const li = document.createElement("li");
      const a = document.createElement("a");
      a.href = "#";
      a.textContent = `${r.title} at ${r.company}`;
      a.onclick = (e) => {
        e.preventDefault();
        void chrome.tabs.update(r.tabId, { active: true });
      };
      li.append(a, document.createTextNode(` · ${STATUS[r.status ?? ""] ?? r.status ?? "starting"}`));
      return li;
    }),
  );
}

$("link").onclick = async () => {
  // The command from Settings → Laptop helper: "npm run helper -- connect <site> <token>".
  const text = $<HTMLTextAreaElement>("cmd").value;
  const site = text.match(/https?:\/\/[^\s"']+/)?.[0] ?? "";
  const token = text.match(/\bjhh_[A-Za-z0-9_-]+/)?.[0] ?? "";
  $("link").textContent = "Linking… (a sleeping server can take a minute)";
  show(await send({ type: "link", site, token }));
  $("link").textContent = "Link";
};
$("unlink").onclick = async () => show(await send({ type: "unlink" }));
$("fillTab").onclick = async () => {
  // The tab you're looking at: a form you opened yourself, or one the extension lost track of.
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id === undefined) return;
  const answer = (await chrome.runtime.sendMessage({ type: "fillTab", tabId: tab.id } satisfies ToBackground).catch(() => null)) as {
    message?: string;
    error?: string;
  } | null;
  $("fillMsg").hidden = false;
  $("fillMsg").textContent = answer?.message ?? (answer?.error ? `Couldn't: ${answer.error}` : NO_ANSWER);
};
$<HTMLInputElement>("autoNext").onchange = async (e) => show(await send({ type: "autoNext", on: (e.target as HTMLInputElement).checked }));

void send({ type: "settings" }).then(show);
