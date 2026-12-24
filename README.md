# Job Hunt HQ

A private, invite-only job search website for a small group. It finds fresh jobs in India, matches them to you, helps you tailor your resume with Claude, and tracks every application.

- **Jobs:** new roles from the last 24 hours, 2 days, 7 days or 30 days, grouped into **Full Stack · Frontend · Backend · DevOps · SDE**. Each job is filtered by your salary floor (default ₹10 LPA) and your experience, then scored against your skills.
- **Resume & Claude:** open a job or paste any job description. The site picks the right resume (a DevOps job gets your DevOps resume), builds a ready-made prompt, and **opens Claude** so you can chat and refine. Paste the final version back to keep it with the job and print it as a PDF.
- **Autofill:** press **Autofill** on a job and a helper on your laptop opens the real application form in Chrome and fills it from your profile and saved answers. Anything it doesn't know comes back to you on the site. You check the form and press Submit yourself.
- **Tracker:** a drag-and-drop board (Saved → Applied → Assessment → Interview → Offer / Rejected), with notes, a timeline and automatic follow-up dates.
- **Alerts:** an optional Telegram bot sends a 9 AM digest and instant alerts for strong matches.
- **Yours only:** runs on your laptop or your own free server. Invite-only Google sign-in, no search-engine indexing, and one-click export of all your data.

Everything runs on free tiers today, and each piece can be swapped for a paid one later without rewriting anything (see [docs/DEPLOY.md](docs/DEPLOY.md#when-you-want-to-scale-or-pay-for-more)).

> **Keep it personal:** use only personal accounts (email, GitHub, API keys, cloud) for this project.

---

## Run it on your laptop

You need [Node.js](https://nodejs.org) 20.9 or newer.

```bash
npm install
npm run dev
```

Open http://localhost:3000. There's nothing else to install: the built-in database is created in `./data` on first run.

Set `ADMIN_EMAIL` (your Gmail) and `SESSION_SECRET` in `.env` first. Until Google sign-in is set up, the sign-in page offers **Continue as admin (this computer only)**, which works only on localhost in development.

Optional one-time privacy setting, which stops Next.js sending anonymous usage stats:

```bash
npx next telemetry disable
```

### First steps in the app

1. **Profile:** add your skills (Frontend / Backend / DevOps / Other) and paste your full resume as the *master resume*.
2. **Profile → Base resumes:** for each role type, press **Copy prompt & open Claude**, chat until you're happy, then paste the result back and save. Do this once per role type.
3. **Jobs → Fetch now.** Company career pages work without any key. Add free keys (below) for many more jobs.
4. On any job, press **Tailor resume**. Choose what you want (tailor, check fit, interview prep, cover letter), then **Copy prompt & open Claude** and press `Ctrl+V` in Claude.

## Sign-in with Google (invite only)

1. Go to [Google Cloud Console → APIs & Services → Credentials](https://console.cloud.google.com/apis/credentials) with your personal Google account. Create a project if asked.
2. **OAuth consent screen:** choose *External*, fill in the app name and your email. You can leave it in *Testing* and add each invited Gmail as a test user, or publish it (only the basic `email profile` scopes are used, so no review is needed).
3. **Create credentials → OAuth client ID → Web application.** Under *Authorised redirect URIs* add:
   - `http://localhost:3000/api/auth/google/callback` (your laptop)
   - `https://<your-domain>/api/auth/google/callback` (once it's online; also set `APP_URL=https://<your-domain>`)
4. Put the client ID and secret in `.env` as `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`, and your Gmail as `ADMIN_EMAIL`. Restart.
5. Sign in. Your first sign-in as admin takes over all existing data. Invite others from **Admin** (sidebar); only invited Gmail addresses get in, up to `MAX_USERS` people (15 by default; `render.yaml` sets 20).

### Gmail: emails move applications along the tracker (optional)

**Settings → Gmail → Connect Gmail** gives the site read-only access to that person's mail. With every automatic fetch it reads new emails and, when one names the company of an Applied / Assessment / Interview application, moves it on: an assessment link (HackerRank, Codility, a take-home…) → **Assessment**, an interview invite or a recruiter asking for a call → **Interview**, a rejection → **Rejected**. Only ever forward. It notes the email on the application's timeline and sends a phone notification. Surveys, "we received your application" receipts and job alerts are ignored. The first check looks back 30 days. Several open applications at one company and an email that doesn't name the job title: left alone and listed in the card. Code: `src/server/services/gmail.ts` and `src/shared/core/application-emails.ts`.

One-time setup in the same Google Cloud project:

1. **APIs & Services → Library → Gmail API → Enable.**
2. **OAuth consent screen → Data access → Add or remove scopes:** add `https://www.googleapis.com/auth/gmail.readonly`.
3. **Credentials → your OAuth client → Authorised redirect URIs:** also add `https://<your-domain>/api/auth/gmail/callback` (and `http://localhost:3000/api/auth/gmail/callback`).
4. Gmail read access is a *restricted* scope. In **Testing**, Google cancels the connection after 7 days (the card then says to connect again) and only listed test users can connect. **Publishing** the app (Audience → Publish app) keeps it connected; without Google's verification, people see an "unverified app" warning (Advanced → Go to Job Hunt) and at most 100 people can connect, which is fine for a private invite-only site.

Each person's jobs, verdicts, profile, resumes, tracker and keys are private to them. Removing someone on **People** signs them out everywhere at once (and can delete their data).

## API keys (each person adds their own)

In **Settings → Your API keys**. Stored encrypted; the site never uses the owner's keys for anyone else.

| What | Where (personal account) |
|---|---|
| Google Jobs via JSearch: LinkedIn, Naukri and Indeed postings | [JSearch on RapidAPI](https://rapidapi.com/letscrape-6bRBa3QguO5/api/jsearch), subscribe to the Basic (free) plan, copy `X-RapidAPI-Key` |
| Telegram alerts (optional) | In Telegram: @BotFather → `/newbot`. Message your bot, then open `https://api.telegram.org/bot<TOKEN>/getUpdates` to find your chat id |

**Company careers sites** (266 companies: Google, Amazon, Microsoft, Apple, IBM, Cisco, Goldman Sachs, JPMorgan, D. E. Shaw, Walmart, SAP, and banks, chip makers and tech firms on Workday, Oracle, Greenhouse and others) need no key. They're fetched once for everyone into a shared pool, then scored for each person. Choose which to follow in **Settings → Companies**.

**LinkedIn & Naukri:** this app never logs in to or scrapes those sites, because that breaks their terms and can get your account restricted. You still get their postings through Google Jobs (JSearch), and you can paste any job you find there into **Resume & Claude → Save to my tracker**.

## How the “Open Claude” button works

The prompt (job + your resume + instructions) is **copied to your clipboard**, and Claude opens in a new tab in your own account, so you can keep chatting and editing. The prompt is never put in the URL, so it doesn't end up in browser history or server logs.

Tip: in Claude, create a **Project** called “Job Hunt”, add your resume as project knowledge, and paste the project's link into **Profile → Where “Open Claude” goes**.

The prompts tell Claude to use **only** what's in your resume and to ask before adding any skill. Interviewers will ask about everything on your resume.

## Autofill (the laptop helper)

Fills application forms in Chrome on your laptop (it needs Google Chrome):

| Site | How it goes |
|---|---|
| **Greenhouse, Lever, Ashby** | One page, filled in one go. |
| **Workday** (most banks and big tech) | It presses Apply and lets Workday read your resume. You sign in or create your account for that company in the Chrome window (it never types passwords or codes). Then it fills every page, presses Save and Continue, and stops at Review. |
| **Any other company careers site** (Oracle, Microsoft, Amazon, Google…) | Guided: you press Apply and Next in Chrome; every form page is filled as soon as it appears. |
| LinkedIn, Naukri, Indeed | Never: their rules forbid automated applying. |

1. **Profile → Application answers:** fill in the questions forms always ask (notice period, CTC, work authorisation, college…). Your name, email, phone, city and links come from *About you*.
2. **Settings → Laptop helper → Link a laptop**, then run the command it shows once, in this folder:
   ```bash
   npm run helper -- connect https://<your-site> jhh_…
   ```
3. Whenever you want to apply: `npm run helper` in this folder, then press **Autofill** on a job (also from your phone; it waits for the helper). A Chrome window opens and fills the form.
4. Questions it can't answer show on the job page. Answer them there and they're typed in; tick *Remember* to reuse an answer on every future form. Things only you can do (a consent box, a missing work-history entry) are listed too: do them in Chrome and press **Carry on**.
5. Check the form in Chrome and press **Submit** yourself. The job moves to **Applied** in your tracker.
6. A site won't let you sign in in the helper's Chrome (Google or Microsoft accounts, "Continue with Google / LinkedIn" buttons on job boards, some company sites)? Stop the helper, run `npm run helper -- signin` (opens Google and LinkedIn) or `npm run helper -- signin <the sign-in page's address>`, sign in in the ordinary Chrome window that opens, and quit it (Cmd+Q). The helper's Chrome is then signed in too; signed in to Google once, every site's "Continue with Google" works there.

### Tailor on my Mac: Claude Code writes the resume until it scores 90

On a job page, step 2 of **Tailor your resume** has **Tailor on my Mac**. The helper writes the resume with Claude Code, using your Claude subscription (no API key, no extra cost; it counts toward your plan's usage limit). The site scores each try with the same screener as the job page and sends the misses back to the same Claude conversation, up to 4 tries, stopping at 90. The best try is saved to the job (it must compile), ready to preview, download or send with Autofill. Skills that aren't in your Profile or in the resume Claude starts from are named as off-limits, so it never invents them.

Once on your Mac:

```bash
curl -fsSL https://claude.ai/install.sh | bash
claude auth login
```

Then keep `npm run helper` running and press the button. It uses Sonnet; `TAILOR_MODEL=opus npm run helper` to use Opus. Code: `helper/tailor.ts`, `src/server/services/tailor.ts`, `src/shared/tailor.ts`.

The helper never presses Submit, never ticks agreements or consent boxes, and never types passwords. It stops by itself after 30 minutes with nothing to do (`HELPER_IDLE_MINUTES` changes that). Its files live in `~/.jobhunt-helper/`, including its own Chrome profile, separate from your everyday Chrome.

## Put it online

See **[docs/DEPLOY.md](docs/DEPLOY.md)**. It covers a free Oracle Cloud server, a free domain, automatic HTTPS and daily backups. Before the site is reachable from the internet, set up Google sign-in (above), `SESSION_SECRET` and `APP_URL`.

## Project layout

Three layers, plus Next.js routing. The full tour is in [docs/HOW-IT-WORKS.md](docs/HOW-IT-WORKS.md).

```
src/
  app/                  Routes only: pages (app/(app)/…/page.tsx) and API endpoints (app/api/…/route.ts)
  client/               Frontend: what you see and click
    api/endpoints.ts      Every API address the screens use
    api/requests.ts       The browser calls to those addresses
    components/           UI, by area: ui/ (building blocks), layout/, jobs/, resumes/, tracker/,
                          settings/, profile/, admin/
  server/               Backend: only ever runs on the server
    actions/              Server actions: what the buttons do
    auth/                 Google sign-in, sessions, encryption
    db/                   Database connection and schema (Drizzle). PGlite locally, Postgres (Neon) live
    services/             Business logic: jobs, applications, accounts, settings, queries
    fetching/             The fetch pipeline: fetcher, scheduler, sources/ (company careers sites, Google Jobs)
    notify/               Phone push and Telegram
  shared/               Used by both sides: pure logic, no database
    core/                 Scoring, experience, skills, role types, prompts, LaTeX, schedule maths
    types.ts              Shared types, including what the server hands to the screens
  proxy.ts              First gate on every request (signed in?)
  instrumentation.ts    Starts the scheduler when the server starts
helper/                 The autofill helper that runs on your laptop (npm run helper); talks to the site only via /api/helper
drizzle/                Database migrations (applied automatically on start)
```

The layer rules are enforced by `npm run lint` (see `eslint.config.mjs`): the frontend reaches the
backend only through `server/actions`, `shared` depends on neither side, and the backend never
imports the frontend.

Add a new job source by implementing `JobSource` in `src/server/fetching/sources/` and listing it in `SOURCES`.

After changing `src/server/db/schema.ts`, run `npm run db:generate` to create a migration.

## Checks

```bash
npm run lint
npm run typecheck
npm run build
```

The same checks run on GitHub Actions for every push (`.github/workflows/ci.yml`).
