# How Job Hunt works

A guided tour of this project: what each part does, why it's built that way, and the ideas
behind it. Read it top to bottom once, then use it as a map. File links open the real code.

For the two big flows step by step (one fetch from alarm to notification, and one code change
from `git push` to live, including what a build is), see [END-TO-END.md](END-TO-END.md).

At the end there's a **learning journal**: every meaningful change, the problem behind it, and
the lesson. It grows as the project does.

---

## 1. The big picture

```
                 ┌──────────────── Your phone / laptop ────────────────┐
                 │  Browser or Home Screen app (React UI)               │
                 │  Service worker (shows notifications)                │
                 └───────────────▲───────────────────┬─────────────────┘
                                 │ pages, data        │ clicks, forms
                                 │                    ▼
 GitHub Actions ──hourly──▶  ┌────────────────────────────────────────┐
 (the alarm clock)           │  Next.js server on Render              │
                             │  · renders pages (server components)   │
                             │  · handles actions & API routes        │
                             │  · fetches jobs, scores them           │
                             │  · sends push notifications            │
                             └───────┬──────────────┬────────────┬────┘
                                     │              │            │
                     ┌───────────────▼──┐  ┌────────▼───────┐  ┌─▼──────────────────┐
                     │ Neon (Postgres)  │  │ Job sources    │  │ Apple / Google     │
                     │ all the data     │  │ 266 careers    │  │ push services      │
                     └──────────────────┘  │ sites, JSearch │  │ (deliver to phone) │
                                           └────────────────┘  └────────────────────┘
```

In one sentence: **a Next.js app on Render, storing everything in a Postgres database on Neon,
woken every hour by GitHub to collect jobs from company careers sites, score them for each
person, and notify their phones.**

Everything runs on free plans. See [§10](#10-hosting-and-what-it-costs).

---

## 2. The building blocks (the "stack") and why each one

| Piece | What it is | Why we use it |
|---|---|---|
| **Next.js 16** | A React framework: UI *and* server in one project | One codebase, one deploy. Pages are built on the server, so they load fast and secrets never reach the browser. |
| **React** | The UI library | You already know it from frontend work. |
| **TypeScript** | JavaScript with types | Catches mistakes before running. If a function wants a `userId: string`, passing a number fails at build time. |
| **Tailwind CSS** | Styling with small utility classes (`px-4`, `text-muted`) | Fast to write and consistent. Our colours are *tokens* in [globals.css](../src/app/globals.css), so light and dark mode are one switch. |
| **PostgreSQL** | A relational database | Reliable, free on Neon, and good at the filtering and sorting a job list needs. |
| **Drizzle ORM** | Writes SQL from TypeScript | Type-safe queries: a typo in a column name is a build error, not a 3 am crash. |
| **PGlite** | Postgres compiled to WebAssembly, runs inside Node | Lets the app run on a laptop with zero setup. Same queries as real Postgres. |
| **Render** | Hosting that runs our server | Free plan, deploys automatically when you `git push`. |
| **Neon** | Hosted Postgres | Free plan, Singapore region (close to India). |
| **GitHub Actions** | Runs scripts on a schedule | Our hourly alarm clock (Render's free server sleeps, so it can't set its own). |
| **web-push** | Library that sends phone notifications | Standard Web Push, no third-party account needed. |

> **Concept: server vs client.** In Next.js, most components run *on the server*: they read
> the database directly and send finished HTML. Files that start with `"use client"` run *in the
> browser*: they handle clicks, typing and live updates. Rule of thumb: server for data, client
> for interaction. Example: [settings/page.tsx](../src/app/(app)/settings/page.tsx) (server)
> reads your keys and passes masked versions to
> [api-keys-card.tsx](../src/client/components/settings/api-keys-card.tsx) (client) to show and edit.

---

## 3. Folder map

The code is split into **three layers**, plus the routing folder Next.js requires:

```
job-hunt-hq/
├─ src/
│  ├─ app/                    ← ROUTES ONLY: which URL shows what (Next.js requires this folder)
│  │  ├─ (app)/               ← signed-in pages; (app) groups them under one layout
│  │  │  ├─ page.tsx          ← "/"  Today
│  │  │  ├─ jobs/             ← "/jobs" list and "/jobs/[id]" job page
│  │  │  ├─ tracker/ resumes/ profile/ settings/ admin/
│  │  │  └─ layout.tsx        ← nav bar, sign-in check, re-scoring check
│  │  ├─ login/               ← the only page you can see signed out
│  │  ├─ api/                 ← API endpoints (thin: they hand the work to server/)
│  │  ├─ manifest.ts          ← makes the site installable as a phone app
│  │  └─ layout.tsx           ← <html>, fonts, theme
│  │
│  ├─ client/                 ← FRONTEND: what you see and click
│  │  ├─ api/
│  │  │  ├─ endpoints.ts      ← every API address the screens use, in one list
│  │  │  └─ requests.ts       ← the browser's calls to them: startFetch(), getFetchStatus()…
│  │  └─ components/
│  │     ├─ ui/               ← building blocks, one per file: button, card, badge, icon…
│  │     ├─ layout/           ← nav bar, avatar, theme switch
│  │     ├─ feedback/         ← the progress bar shown while a switch saves
│  │     ├─ jobs/ resumes/ tracker/ settings/ profile/ admin/   ← each screen's parts
│  │
│  ├─ server/                 ← BACKEND: only ever runs on the server
│  │  ├─ actions/             ← server actions: what the buttons do (the frontend's only door in)
│  │  ├─ auth/                ← Google sign-in, sessions, encryption
│  │  ├─ db/                  ← database connection + table definitions (schema.ts)
│  │  ├─ services/            ← business logic: jobs, applications, accounts, settings, queries
│  │  ├─ fetching/            ← fetcher.ts, scheduler.ts, and sources/ (one reader per site type)
│  │  └─ notify/              ← phone push + Telegram
│  │
│  ├─ shared/                 ← USED BY BOTH: pure logic, no database, no browser-only code
│  │  ├─ core/                ← scoring, experience, skills, role types, prompts, schedule maths
│  │  └─ types.ts             ← shared types, incl. what the server hands to the screens
│  │
│  ├─ proxy.ts                ← first gate on every request (signed in?)  ┐ Next.js wants these
│  └─ instrumentation.ts      ← starts the scheduler with the server      ┘ two at the top of src/
├─ helper/                    ← the autofill helper that runs on your laptop (npm run helper)
├─ drizzle/                   ← database migrations (numbered SQL files)
├─ public/sw.js               ← the service worker (notifications)
├─ .github/workflows/         ← the hourly GitHub alarm clock
├─ Dockerfile, render.yaml    ← how Render builds and runs the app
└─ .env                       ← your secrets (never committed)
```

**Who may use whom:**

```
   app/  ──────────►  client/  server/  shared/      (the glue: may use all three)
   client/ ─────────►  shared/,  and server/actions only
   server/ ─────────►  shared/                        (never client/)
   shared/ ─────────►  nothing (only type names from server/db/schema, which vanish at build time)
```

These rules aren't just written down: they're in `eslint.config.mjs`, so `npm run lint` fails
if, say, a component imports the database. Every backend file also starts with
`import "server-only"`, so Next.js refuses to build if one ever ends up in the browser. (Two
exceptions: the action files, whose `"use server"` already means server-only, and `db/schema.ts`,
which the migration tool reads outside Next.js.)

> **Concept: separation of concerns.** Each layer has one job. `client/` decides how things
> *look*; `server/` decides what *happens* (database, other websites, secrets); `shared/core/`
> is pure logic with no database or network: "given this job text and this profile, what's the
> score?". That makes it easy to test and lets it run on both sides: the same `analyzeJob`
> scores jobs on the server during a fetch *and* in your browser on "Add a job".

> **Concept: one list of endpoints.** `client/api/endpoints.ts` names every API address once.
> If an address changes, there's one line to edit, and searching for `API.fetch` finds every
> place that uses it. Most buttons don't need an address at all: they call server actions,
> which Next.js turns into requests behind the scenes.

---

## 4. Following one request

What happens when you open `/jobs` on your phone:

1. **[proxy.ts](../src/proxy.ts)** runs first. No `jh_session` cookie → redirect to `/login`.
   It only checks that the cookie *exists*; it's a cheap first gate.
2. **[(app)/layout.tsx](../src/app/(app)/layout.tsx)** calls `requireUser()`, which looks the
   session up in the database ([auth/index.ts](../src/server/auth/index.ts)). A fake or deleted
   session → back to login. This is the real check.
3. **[jobs/page.tsx](../src/app/(app)/jobs/page.tsx)** reads the filters from the URL
   (`?fit=ready&sort=recent`) and asks [queries.ts](../src/server/services/queries.ts) for *your* jobs.
   Every query includes `WHERE user_id = you`.
4. The server sends finished HTML. Your phone shows it. Buttons like **Save** call *server
   actions* in [server/actions/](../src/server/actions/), which check who you are again before changing
   anything.

> **Concept: never trust the client.** Anything from the browser can be faked. That's why every
> action and API route calls `requireUser()` itself, even though the page already did, and why
> every query is scoped to the signed-in user's id. We tested this: opening a friend's job or
> resume returns 404.

---

## 5. Where jobs come from (the fetch)

Three steps, in [fetcher.ts](../src/server/fetching/fetcher.ts):

```
 1. Shared pool (once, for everyone)       2. Your feed                3. Your own sources
 ─────────────────────────────────        ──────────────────         ───────────────────
 266 company careers sites ─▶ raw_jobs ──▶ copy companies you  ──▶   Google Jobs (JSearch)
 (Amazon, Google, Workday,                 follow, score each        with YOUR key,
  Oracle, Greenhouse…)                     against YOUR profile      extra career pages
```

**Step 1, the shared pool.** Careers sites are checked *once* for everyone and stored in
`raw_jobs`. Fifteen people don't mean fifteen times the traffic to Amazon. Each kind of site has
a reader in [sources/companies/](../src/server/fetching/sources/companies/):

- **Workday** (most big companies): a JSON endpoint the careers page itself uses, with an India
  filter. [workday.ts](../src/server/fetching/sources/companies/workday.ts)
- **Amazon, Google**: their own formats. Google's job data is inside the page's HTML.
  [bigtech.ts](../src/server/fetching/sources/companies/bigtech.ts)
- **Apple, IBM, D. E. Shaw, Atlassian**: one reader each.
  [sites.ts](../src/server/fetching/sources/companies/sites.ts)
- **Phenom, TalentBrew, SuccessFactors**: platforms that sit on the company's own address
  (careers.cisco.com, careers.synopsys.com, careers.sap.com).
  [hosted.ts](../src/server/fetching/sources/companies/hosted.ts)
- **Oracle, Eightfold, SmartRecruiters, Greenhouse, Lever, Ashby**: each its own small reader.

These are the same public feeds your browser loads on a careers page, so they're free. The
trade-off: they're unofficial, so a company can change them. **Settings → Companies** shows
which ones are answering.

**Step 2, your feed.** `fillFromPool` copies jobs from companies you follow into `jobs` with your
`user_id`, scored for *your* profile. Same job, different score per person.

**Step 3, your own sources.** Google Jobs via JSearch uses *your* RapidAPI key (200 free
requests a month), so one person can't use up another's quota.

**Honest dates.** We dropped Adzuna because its "posted" dates were re-listing dates: it said
"1 day ago" for jobs open for 30+ days. Company sites give the real posting date, and jobs older
than 30 days are skipped and cleaned up.

> **Concept: deduplication.** The same job can show up from two sources. Each job gets a
> `dedupe_key` (company + title + city, normalised), and the database has a unique index on
> `(user_id, dedupe_key)`, so a second copy is refused at the database level, not just in code.

---

## 6. Scoring: fit, check, no

All in [shared/core/](../src/shared/core/), pure functions:

- **[skills.ts](../src/shared/core/skills.ts)**: a dictionary of ~90 skills with the spellings
  JDs use ("k8s" → Kubernetes, "reactjs" → React), grouped into Frontend, Backend, DevOps, Data,
  Security and Other.
- **[experience.ts](../src/shared/core/experience.ts)**: finds "2-4 years", "0–2 yrs",
  "freshers welcome", "Senior …" and turns them into a range.
- **[classify.ts](../src/shared/core/classify.ts)**: works out the role type from the title, or
  from the description's skills if the title is vague.
- **[analyze.ts](../src/shared/core/analyze.ts)**: puts it together.

```
score = 55% skills you match  + 25% experience fits  + 10% salary  + 10% is a tech role
```

Plus the rules that matter more than the number (`judgeFit`):

- **no**: not a tech role, internship, campus hiring, too senior, or pays below your floor
- **check**: something's unknown (experience not stated, only a preview, few skills match)
- **fit**: everything checked and OK

New users score **0** until they add skills: with nothing to compare, any number would be made
up.

> **Concept: versioned re-scoring.** When the rules change, old scores in the database are
> stale. `SCORING_VERSION` in [jobs.ts](../src/server/services/jobs.ts) is a number we bump; each person's
> feed is re-scored once, the next time they open the app.

---

## 7. Accounts and security

- **Sign-in** is Google OAuth (authorization code + PKCE) in
  [auth/google.ts](../src/server/auth/google.ts). Google proves who you are; we never see a password.
- **Invite-only**: an admin adds emails on the Admin page, so only those can get in. At most `MAX_USERS` people (15 by default, 20 on Render).
- **Sessions**: a random token in an `httpOnly` cookie, which JavaScript can't read, so a
  malicious script can't steal it. The database stores only its **SHA-256 hash**, so a leaked
  database can't be used to sign in.
- **Your API keys** are encrypted with **AES-256-GCM** before they're stored
  ([auth/crypto.ts](../src/server/auth/crypto.ts)). The key comes from `SESSION_SECRET`, which lives
  only in `.env` and on Render.
- **Secrets never go to git**: `.gitignore` excludes `.env`. Only `.env.example` (no real
  values) is committed.

> **Concept: hashing vs encryption.** *Hashing* is one-way: we can check a session token
> matches but can never get it back. *Encryption* is two-way: we need your JSearch key back to
> use it, so it's encrypted, not hashed.

---

## 8. Running on a schedule

Render's free server **sleeps after 15 minutes** without visitors, so it can't run its own timer.

```
Alarm clocks (any of them can wake the app; extra wake-ups are harmless)
  · cron-job.org, every 30 min ─┐
  · GitHub Actions, hourly     ─┼─▶ GET /api/cron/fetch?from=…  (with a secret header)
  · the server's own timer,    ─┘     └─▶ answers "202 started" at once, then in the background:
    every 10 min while awake                scheduler.tick(): for each person
                                              · is their "Check for new jobs every N hours" up?
                                                  → fetch → notify (every time, day and night)
                                              · morning digest due? → send
```

Why three? GitHub's scheduled runs are "best effort" and can be hours late. See the journal
entry below. **Settings → Recent fetches** shows when each alarm clock last arrived.

- **Answer first, work after** (`after()` in [cron route](../src/app/api/cron/fetch/route.ts)):
  GitHub bills by the minute it waits, so we reply in milliseconds and work in the background.
- **Fixed clock times**: "every 3 hours" means at 12, 3, 6 and 9 o'clock India time, for
  everyone ([core/schedule.ts](../src/shared/core/schedule.ts)). Everyone on the same period is
  fetched in one pass, and you know when to expect your notification.
- **Most checks don't touch the database**: after a pass, the scheduler remembers when the next
  fixed time is, and checks before then return immediately (it still looks once an hour, to
  pick up changes). That matters because Neon's free plan counts the hours the database is
  awake (100 a month) and only pauses it after 5 quiet minutes.
- **"Fetch now" doesn't move your schedule**: automatic fetches track `lastAutoFetchAt`
  separately.

---

## 9. Phone notifications (Web Push)

```
 Your phone                           Our server                    Apple / Google
 ──────────                           ──────────                    ──────────────
 1. Turn on switch  ── subscription ─▶ saved in DB (pushSubs)
                                       … later, a fetch finds jobs …
                                     2. encrypt + sign message ───▶ 3. push service
 4. service worker (sw.js) ◀───────────────────────────────────────── delivers it
    shows the notification
```

- **Subscription**: when you flip the switch, the phone creates a unique address (an
  *endpoint* at Apple or Google) plus encryption keys, and we store them. Code:
  [push-card.tsx](../src/client/components/settings/push-card.tsx) → [server/actions/push.ts](../src/server/actions/push.ts).
- **VAPID keys**: our server's own key pair that proves "this push really is from Job Hunt". Made
  automatically on first use and stored encrypted, so there was nothing for you to set up.
  [notify/push.ts](../src/server/notify/push.ts)
- **Service worker** ([public/sw.js](../public/sw.js)): a small script the phone keeps even when
  the app is closed. It wakes for a push, shows the notification, and opens the right page on tap.
- **Why the Home Screen app?** Apple only allows web notifications for sites installed to the
  Home Screen. That needs a *web app manifest* ([manifest.ts](../src/app/manifest.ts)) and an
  icon, which is why the old bookmark didn't work and the new orange "JH" icon does.
- **Text**: only the counts, e.g. "10 jobs ready, 5 to look into". Tap it to see the jobs.
- **Rules**: every automatic fetch → a notification, day and night, even "No new jobs for you", so
  you know it ran. Your own "Fetch now" → always tells you it finished or failed, and only you.

---

## 9½. Autofill: the laptop helper

A website can't control your browser, so filling forms needs a program on your laptop. It lives in
[helper/](../helper/) and runs with `npm run helper`.

```
 Job page                     Your site (Render)                 Your laptop
 ────────                     ──────────────────                 ───────────
 Autofill + resume  ───────▶  autofill_runs: queued
                              "anything for me?" ◀── every 3-8 s ── helper
                              hands over the job, your answers ──▶ opens Chrome, fills the form
 "Needs your answer"  ◀─────  report: filled / questions ◀──────── (never presses Submit)
 you answer  ───────────────▶ status: answered ──────────────────▶ types them in
                              status: submitted ◀───────────────── sees "Thanks for applying"
 Tracker: Applied
```

- **Linking a laptop** ([helper-card.tsx](../src/client/components/settings/helper-card.tsx)):
  Settings makes a random token, shown once; the database keeps only its SHA-256, like a session.
  The token only opens the `/api/helper/` addresses ([api/helper](../src/app/api/helper/)), and
  unlinking or removing the person stops it at once.
- **The answers** ([shared/autofill.ts](../src/shared/autofill.ts)): your contact details, the
  answers bank (Profile → Application answers) and answers you taught it. A form's question is
  reduced to a plain form ("7. Have you worked at Stripe before? *" → "have you worked at {company}
  before"), so an answer given once is found again on another company's form. Long questions are
  matched on their last sentence, the actual question.
- **Reading a form** ([helper/scan.ts](../helper/scan.ts)): one script finds every question on
  the page, its label, whether it's required and its choices. The three sites build forms
  differently (Greenhouse uses custom dropdowns, Lever wraps fields in labels, Ashby has Yes/No
  buttons), and the script handles each.
- **Filling** ([helper/fill.ts](../helper/fill.ts)): the resume first (Lever reads it and fills
  name and email itself), then each question, then a second look for questions that appeared
  after an answer. A field that already holds something is never overwritten. An answer that
  doesn't match any of a dropdown's choices is asked, not guessed.
- **Never answered for you:** agreements and consent ("I acknowledge…"), anything it isn't
  sure of, and Submit.
- **Forms of several pages** ([helper/multipage.ts](../helper/multipage.ts)). *Workday*: it
  presses Apply, picks "Use My Last Application" or "Autofill with Resume", and waits while you
  sign in (a password box on the page means "your turn"). Then, page by page: fill, press Save and
  Continue, check the page really changed (or read Workday's error), until the button would
  submit. Work-history and education entries are left to Workday's resume reader; required
  ones still empty are listed for you. *Any other company site* (guided): you press Apply and
  Next; each time the page changes into a form (at least three fields, so a job page's search
  box doesn't count), it's filled. Going back to look at an earlier page never pushes you forward.

> **Concept: polling, made cheap.** The helper asks the site for work every few seconds. If each
> question read the database, Neon could never pause (see §8). So the site remembers in memory
> whether anything was queued or answered for you ([services/autofill.ts](../src/server/services/autofill.ts)),
> and most questions are answered in about 2 ms without touching the database. The job page does
> the same: each run has a version number, and "anything new?" is answered from memory when it
> hasn't changed. The helper also stops after 30 idle minutes.

## 10. Hosting and what it costs

| Service | Free plan | Our usage |
|---|---|---|
| Render | 750 server-hours a month, sleeps when idle | ~250 h (awake ~15–20 min each hour) |
| Neon | 0.5 GB storage | well under |
| GitHub Actions (private repo) | 2,000 minutes a month | ~720 (hourly, under a minute each) |
| Company careers sites | free, public | no keys |
| JSearch | 200 requests a month **per person** | ~150 with 5 searches a day |

**Deploying** is `git push`. Render sees the new commit, builds the
[Dockerfile](../Dockerfile), and swaps the new version in. **Your laptop and the live site share
one database** (Neon): `DATABASE_URL` in `.env` points there, with `SCHEDULER=off` locally so
your laptop doesn't run fetches too.

> **Concept: migrations.** The database's shape (tables, columns) changes over time. Each change
> is a numbered SQL file in [drizzle/](../drizzle/) (`0000_init.sql` … `0008_autofill.sql`).
> On start, the app applies any it hasn't run yet, so the live database always matches the code.

---

## 11. Learning journal

Newest first. Each entry: what changed, the problem behind it, and the lesson.

### Work history, education, and "1 year" is not "11+"
**Problem:** on a real Workday form, "How many years of relevant experience?" got "11+ Years" for
someone with 1 year (the answer "1" was taken as the start of "11+"), and the Work Experience and
Education entries stayed empty because they were left to Workday's resume reader.
**Change:** a number picks the option whose range holds it, the tightest one, and where two ranges
meet ("0-1", "1-3") the one starting at your number. The first Work Experience entry is filled with
your current job (title, company, city, "I currently work here", start date) and the first
Education entry with your degree (school, "B.Tech" matched to "Bachelor's Degree", field of study
in Workday's search box, GPA). New answers: when you started your current job, your industry,
"Identify as LGBTQ+?" (No when your orientation is heterosexual); "highest education and
stream?" is written from your degree; "how soon can you join?" uses your notice period.
**Lesson:** "starts with" is a fine way to match words and a wrong way to match numbers.

### The careers page that opens Workday in a new tab
**Problem:** PUMA's careers page has an "Apply now" button that opens Workday in a *new tab*. The
helper only watched the tab it had opened, so after you signed in on Workday it kept looking at
the careers page, and "Carry on" brought that page back to the front.
**Change:** when the form's tab opens another tab, the helper moves to the new one (the old tab is
closed when the run ends), and once a guided company site has handed over to Workday it works the
Workday way: it waits for your sign-in, then fills and presses Save and Continue up to Submit.
**Lesson:** follow the user, not the URL you started from.

### Workday's lists load late, and My Experience starts empty
**Problem:** "How did you hear about us?" got "Company careers site" typed into it, which found
nothing: Workday fetches that list after the click, the helper looked after 0.4 s, saw no list
and searched instead. And My Experience often opens with Work Experience, Education and Languages
empty, just an "Add" button each, so there was nothing for the helper to fill.
**Change:** it waits for Workday's lists (and for the second level after choosing a category,
then takes whatever that offers), and searches only when there is no list. On My Experience it
presses Add for your current job, your degree and each language in the new "Languages you speak"
answer, then fills those entries.
**Lesson:** "nothing there" and "nothing there *yet*" look the same unless you wait.

### Answers Workday filled in itself
**Problem:** "Will you require visa sponsorship?" showed "Yes" although the answer is No: Workday
had filled it ("Use My Last Application" / the resume reader), and the helper never touches a
filled box.
**Change:** the first time the helper is on a page, a pre-filled choice (dropdown, radio) that
differs from your Profile answer is replaced with yours. On later visits nothing filled is
touched, so your own edits stay; typed text and "prefer not to say" never replace anything.
**Lesson:** "don't overwrite" protects the user's edits, not the site's guesses; tell them apart.

### Workday's date boxes take no clicks
**Problem:** Date of Birth stayed empty on real Workday forms. Its Month, Day and Year boxes sit
under the "MM / DD / YYYY" text you see, which takes the click, so the helper's click timed out.
**Change:** the boxes are focused and typed into directly, read back afterwards, and if they're
still empty the whole date is typed from the first box (Workday moves along by itself). Also,
race and ethnicity are now left empty unless you've given an answer (no more "prefer not to
say" chosen for you), and a question left empty on purpose that turns out required comes to you.
**Lesson:** a stand-in page proves the logic, not the real page's quirks: copy the quirks in.

### "Copy & open Claude" starts from the role's base resume
**Problem:** every Claude message carried the master resume, whatever the role, so a DevOps
application started from the same resume as a frontend one; and an older resume could bring
wrong dates back.
**Change** ([prompts.ts](../src/shared/core/prompts.ts)): the message starts from your base resume
for the role you pick (an uploaded PDF's text included; the job page offers the PDF to attach),
and the master resume only when that role has none. A new Profile box, "Facts every resume must
get right", holds your exact titles and dates, and the prompt says they override the resume.
Every resume Claude writes is now held to one page, compact; Education second last and
Achievements always last; every link a clickable `\href`.
**Lesson:** "one source of truth" is per question: the latest facts live in one place, the
wording for a role in another.

### Resumes in the Tech Interview Handbook format
**Change** ([latex.ts](../src/shared/core/latex.ts), [prompts.ts](../src/shared/core/prompts.ts)):
every resume Claude writes now follows [techinterviewhandbook.org/resume](https://www.techinterviewhandbook.org/resume/).
One page, 0.5in margins, Helvetica (Arial's twin) at 10pt or more, no page header or footer.
Name and contact line (phone, location, email, LinkedIn, then GitHub) at the top, then a
headline under 10 words and a summary under 50. Sections titled Skills ("Category: a | b"),
Work Experience ("Company, Location | Title | MM/YYYY - MM/YYYY", a scope line, then
"**Summary**: action that resulted in outcome" bullets), Education (GPA only above 3.5/4 or
8.75/10), Projects (at least 2, linked) and an optional "Awards and Accolades"
("Year | Result | Award"). The sections go in our own order, not the handbook's: name and
contact line, summary, Work Experience, Projects, Skills, Education, awards.
A first version cut bullets and warned hard against keyword-stuffing, and resume scores fell
(45, capped): the current job no longer named the job's skills, so the score counted it as
unrelated experience. The handbook also says to repeat key skills naturally in Work Experience,
so the prompt now asks for that: the job's scope line names its must-have skills, and the
current role has 4-6 bullets.
**Lesson:** put the format in the template's commands (`\resumeJob`, `\resumeAward`), not only in
the prompt's words: Claude can't drift from a layout it fills in.

### Caterpillar's sponsorship, relatives and citizenship questions
**Problem:** Caterpillar asked three questions and the helper missed all of them:
- "Are you related by blood or by marriage or do you have a close personal relationship…": no
  rule recognised this wording.
- "Citizenship Status": a two-level Workday list, India → "Citizen (India)". The helper answered
  "Indian", which matches neither level.
- Sponsorship: the rule already gave "No", but none of the options matched it. Options like
  "I will not require…" didn't count as a "No".

**Change:**
- The relatives rule now also matches "related by blood/marriage" and "close personal relationship".
- "Citizenship Status" is answered "Citizen (<your country>)". This picks the country first,
  then the citizen choice inside it.
- "No" now also matches options starting "I will not…", "I won't…", "Do not…" or "Never…".

### Every job in Workday's Work Experience, links in Websites
**Problem:** only Work Experience 1 came from your Profile. The rest came from Workday's resume
reader, which got them half right: Genpact with no company and no To date, the Solytics
internship with no To date. The Websites section was left at its Add button. The LinkedIn link
also kept `?isSelfProfile=true` from the address bar.
**Change:**
- New Profile answer **Earlier jobs and internships**, one per line: `title | company | from | to (| city)`.
- Each Work Experience entry is matched to one of your jobs (the current one, then these) by
  company or start month, otherwise in order. Missing entries are added with Add. On the first
  visit, what Workday guessed is replaced: title, company, dates, and "I currently work here".
  The role description is left alone.
- Websites gets one entry per link (LinkedIn, GitHub, portfolio), skipping links already there.
- LinkedIn and GitHub links lose anything after `?` or `#`.

**Lesson:** a site's resume reader is a first draft. Where your Profile knows better, correct it,
but only on the first visit.

### Sites that won't let you sign in in the helper's Chrome
**Problem:** some sign-in pages (Google and Microsoft accounts, some company sites such as
Qualcomm's) refuse a browser that a program controls, so you couldn't sign in there at all.
**Change:** `npm run helper -- signin <address>` opens *ordinary* Chrome on the helper's own
profile; you sign in yourself and quit it, and the helper's Chrome then has that session. For the
session to carry over, the helper's Chrome now keeps cookies in the Mac keychain like normal
Chrome (Playwright's default is a fake keychain, which can't read them). The helper's Chrome is
not disguised; the sign-in just happens in a browser nothing is controlling.
**Lesson:** when a site refuses automation, hand that step to the person, not to a workaround.

### Job boards that ask you to sign in before the form
**Problem:** OnlyFrontendJobs (Capco's React role) opens on a sign-in screen. The helper took its
email box for the application, filled it, and "Continue with Google / LinkedIn" failed: Google
refuses a browser that reports `navigator.webdriver`, and the helper's profile had never signed in
to Google.
**Change:** a single-page job whose first page is a sign-in screen is handled like a guided site:
the helper waits while you sign in and fills the form once it appears. Its message names the fix
for "Continue with …" buttons, and `npm run helper -- signin` with no address opens Google and
LinkedIn (it takes several addresses), so one sign-in covers every site that uses them.
**Lesson:** same as above. Sign in once in ordinary Chrome; never disguise the helper's.

### Resume names, every resume in one list, rejected jobs cleared
**What:** resumes are named "role type · company · job title" ("FE · Stripe · Frontend Engineer",
"BE · Base"); a one-off migration ([0009_rename_resumes.sql](../drizzle/0009_rename_resumes.sql))
renamed the existing ones and `resumeName()` names new ones. The Resumes page lists every resume,
older base versions included, with Preview and Delete. Rejected applications are deleted for good
a day after moving to Rejected, with their timeline and job; their resumes stay.
**Design choice:** the company and title are written into the resume's name rather than looked
up from its job, because the job can be deleted (rejected cleanup, the 30-day cleanup) while the
resume stays.
**Lesson:** when one piece of data outlives another, copy what it needs to stay meaningful.

### Autofill answers the usual questions too
**Problem:** on a real Barclays application, autofill left date of birth, "How did you hear about
us?" and simple yes/no questions ("worked at Barclays before?", "relatives here?") for you.
**Change:** Profile → Application answers has more questions, grouped, with the usual yes/no
answers pre-set (worked here before: No; relatives: No; non-compete: No; background check: Yes…)
so you only change what's different for you; a **Fill from my resume** button suggests college,
degree, branch, CGPA, graduation and current job from your resume. The helper now fills date
fields (Workday's separate Month/Day/Year boxes, "DD/MM/YYYY" boxes, calendar pickers), lists
with a second level ("Website" → "Barclays Careers Website"), and answers worded differently from
yours ("Company careers site" = "Career Site" = "Corporate Website"). Long questions are matched
on the sentence that actually asks ("Have you worked at Barclays? If you're an employee, apply
internally." is about the first sentence).
**Then, from a real Barclays form:** ten screening questions (statutory auditor, anything
preventing you joining, adjustments, regulator, dismissal, "happy to continue?", connected
persons) became Profile questions too: the usual ones pre-set (No to all the "anything to declare?"
ones), and the personal one (adjustments) left for you to set once. "Are you happy to continue with your application?"
is answered from your setting rather than treated as an agreement. Yes/No options worded as
sentences ("I do not require sponsorship") are understood, and with several kinds of yes, a
citizen's is chosen. Workday dropdowns had shown up on the site as just "Select One Required":
the widget's own caption had been taken for the question; the question box's heading comes first
now. **Resumes:** role resumes saved as text (Markdown from Claude) couldn't be uploaded, so
Autofill left them out; now any text resume is laid out in the LaTeX style and made into a PDF
the first time it's needed, and kept.
**Lesson:** a form's question is rarely worded like yours. Match meaning (groups of words that
say the same thing) rather than exact text, and give people sensible defaults instead of a blank
form to fill.

### Application answers become a questionnaire you finish once
**Why:** the next step is Tailor & Apply, which fills a form and submits it without you. Then a
pre-set "usual answer" you never looked at would go out under your name.
**Change:** Profile → Application answers is a questionnaire with a progress line ("42 of 64
answered"). Nothing counts until you've saved it; **Fill the usual answers** puts the usual ones in
for you to check, and **Show only unanswered** lists what's left. `unansweredFields()` is what Tailor
& Apply will check before starting. New questions: armed forces / veteran / ex-serviceman, security
clearance, other work (moonlighting), referred by an employee, active backlogs, a gap in education or
career, marital status, passport, category (General/OBC/SC/ST/EWS), and a new **Job conditions**
group (weekends, travel, bond, contract roles, laptop and internet, the posting's salary range,
serving notice, other offers, cities you'd work in). A new **Auto-apply** setting, "Tick agreement
and consent boxes for you?", lets autofill tick "I certify…" boxes and sign by typing your name; on
No they still come to you. US "protected veteran" questions now use your armed-forces answer instead
of always declining.
**Lesson:** a default is fine while a person checks every form. Once nobody checks, each answer has
to be one the person actually gave.

### Autofill on real forms: Apply pressed for you, web components, cookie banners, robot checks
**Found by** running the helper on the feed's jobs (SAP, Amazon, Qualcomm, Salesforce, two job
boards) and reading each form in Chrome:
- **Every non-Workday job stopped at "press Apply".** Now the helper presses the job page's Apply
  (Apply now, Apply on company site, I'm interested…) on any site, but only before any form page has
  been filled, so a final "Apply" that sends the application is never pressed. A form that opens in
  a new tab is followed.
- **SmartRecruiters (SAP's form) showed 0 boxes.** Its fields are web components, inside shadow roots
  that `document.querySelectorAll` doesn't enter. The form reader now walks into every open shadow
  root, finds labels in the field's own root, and reads a dropdown choice's words from its host
  (they're drawn through a `<slot>`). A choice Playwright can't confirm it clicked is pressed from
  inside the page. The resume first goes to SmartRecruiters' Easy Apply box, which fills its required
  Experience and Education from it, then into the Resume box.
- **A cookie banner covered SAP's Apply button** (in the helper's fresh Chrome profile). The helper
  presses the banner's refuse button (Deny All, Reject all, Necessary only), never Accept. If
  something still covers Apply, it opens the link directly.
- **Phone with a country-code picker:** the number goes in without "+91".
- **Robot checks** (SmartRecruiters' slider, drawn in a DataDome frame, after several runs in a few
  minutes) are recognised by their words or their frame's address, and the helper asks you to do them.
  It never does them itself. A stuck run also says which page it's on and how many boxes it sees.
**Lesson:** a form reader built on `document.querySelectorAll` silently misses whole sites. Test
against real forms, not only the ones you've seen. Also, a site's bot protection reacts to how
*often* you test, so test each site sparingly.

### A Chrome extension, for sites that turn the helper away
**Problem:** sites with bot protection (SmartRecruiters' DataDome, Amazon and others) show
"temporarily restricted" to the helper's Chrome even after you pass their check, because a
browser a program controls says so. Disguising it is off the table: that would be getting around
the site's protection.
**Change:** `extension/` is a Chrome extension for your own Chrome (`npm run extension`, then
chrome://extensions → Developer mode → Load unpacked → `extension/dist`). You link it from its menu
with the same command as the laptop helper (Settings → Laptop helper → Link a laptop). Pressing
Autofill in Job Hunt then opens the job in a tab of your Chrome. The extension:
- presses the job page's Apply, but only before any form page is filled;
- fills each page;
- presses Next, Continue or Save and Continue when **Go to the next page by itself** is on, nothing
  required is empty and the form shows no errors;
- stops at the page whose button would submit. Submit is always yours.
It uses the same runs and /api/helper routes as the helper, so nothing changed on the server. It
only asks for work while a Job Hunt tab is open, a form is in progress, or you pressed Autofill in
the last 10 minutes, so the free server and database still get to sleep.
- **One filler for both.** `helper/fill.ts` now talks to a `Driver` (`helper/driver.ts`): Playwright
  for the helper (`pw-driver.ts`), and in-page code for the extension (`extension/src/dom-driver.ts`).
  The in-page one sets values through the browser's own setter plus the input/change events typing
  makes, and clicks with the full pointer-down/up/click sequence that dropdowns listen for. The form
  reader's page scripts become real functions at build time (`page-scripts.gen.ts`), because an
  extension can't run text as code.
- **Tested** with made-up details on Stripe's Greenhouse form (16 filled, including searchable
  dropdowns and the resume), Palantir's Lever form and Ramp's Ashby form. It stopped at Submit each
  time.
- **Found on the way:** "Test University" was matched to "Aalborg University" (a "campus/university"
  rule meant for *How did you hear about us?*, and a closeness score that counted the shared
  "University"). Now generic words don't count, and a college not in the list is left for you. "How
  do you pronounce your name?" no longer gets the *pronouns* answer.
- **Tested end to end** before merging: the built extension in a throwaway Chromium, a stand-in
  for the /api/helper routes, and a fake application. The fake application had a cookie banner, an
  Apply button that opens a new tab, a page that moves on by reloading, a page that moves on without
  reloading, and a last page with Submit. The extension linked from its menu and picked up Autofill.
  It refused cookies, followed the new tab, and filled both pages (radio button, list, resume). It
  pressed Next and Continue and stopped at Submit. Turned off, it waited, and filled the next page
  once you pressed Next. Cancelling on Job Hunt closed the tab.
- **Found by that test:** the form reader kept its mark counter on `<body>` as `data-jh-next`, the
  same mark as the Next button. "Click `[data-jh-next]`" found `<body>` first, and the reset that
  happened along the way could give two boxes the same mark. The counter is now `data-jh-count`.
  Also, a report that failed for a moment no longer ends the run, and a tab the run moved away from
  lets it go.
**Lesson:** when a check is about *who* is at the keyboard, run the tool where the person is,
instead of hiding what the tool is. And give each mark one meaning: two jobs on one name work only
while the steps happen in the right order.

### SmartRecruiters: Experience and Education from your Profile, not its resume reader
**Problem:** on SAP's form (the first real run of the extension) Education was nonsense. VIT had
no dates, "Sri Chaitanya Junior College" had VIT's years, and there was an entry called "Vellore,
India". Experience had a product name ("MRM Vault") as the company. All of it came from
SmartRecruiters' Easy Apply box, which the filler had been giving the resume to.
**Change:** the resume no longer goes to that box. `helper/smartrecruiters.ts` reads the two
sections (`SR_JS`), removes whatever is already listed on the first visit, and adds each of your
jobs (current, then Earlier jobs) and your college through the Add dialog. It types into its search
boxes and picks the matching suggestion, and types dates as `2022-08-01`, which its month picker
takes. A dialog that won't save is cancelled and listed for you. Also:
- a new question, **Started college (month and year)**, for the From date those dialogs (and
  Workday's) ask for;
- a job's office location is only what you wrote for that job, never your home city;
- the Next finder reads buttons inside web components, which is where SAP's Next is.
**Tested** in the real form, with the Profile's answers: it removed 7 guessed entries and saved
"Associate Software Engineer, 2026 – Present (current), Solytics-partners" and "Vellore Institute of
Technology, B.Tech, Computer Science, 2026". It found Next. The earlier end-to-end and Greenhouse
tests still pass.
**Lesson:** a site's own "we'll read your resume" feature is a guess you didn't make. Fill from
what the person actually wrote.

### SmartRecruiters' second page, and an extension that forgot after a reload
**Problem:** on SAP's "Preliminary questions" page the extension filled nothing, for two reasons:
- **Its questions were invisible to the form reader.** The Yes/No questions are `spl-radio`
  elements with `role="radio"` and `label="Yes"`, not `<input type=radio>`. Each search box's
  `<label>` holds only "*", and the question is text placed in a component around it.
- **Reloading the extension (to update it) cleared its runs**, which lived in session storage.
  Chrome also doesn't restart a content script in tabs that are already open.
**Change:**
- **Radio groups:** the reader handles ARIA radio groups that aren't inputs. The question is the
  group's own text without the choices, and each choice's words are its `aria-label` or `label`.
- **Labels:** a field whose label is empty or only "*" takes its question from the text held by a
  component around it.
- **New rules:** visa status ("Citizen or otherwise authorized to work without visa", when you're
  authorised and need no sponsorship) and English level (Fluent).
- **Runs survive a reload:** they're kept in local storage, and the extension restarts itself in
  their tabs after a reload.
- **"Fill this page"** in the menu fills the open tab with the next Autofill or Carry on you press
  in Job Hunt, for forms you opened yourself or ones the extension lost track of.
**Tested:**
- On a stand-in page built like SAP's (custom radio groups, a label of only "*"), it answered Yes,
  No, Male and the visa status, pressed Next and stopped at Submit, both normally and through
  "Fill this page".
- The automated test browser blocks an extension that reloads itself, so the reload path wasn't
  tested there.
**Lesson:** "it did nothing" has two suspects: it couldn't see the page, or it no longer knew
which application the page belonged to. Here both were true.

### A faster extension: waiting for things, not for fixed times
**Problem:** it felt slow to start a form and slow to notice a submitted one. The time went into
fixed waits:
- asking Job Hunt for the run at 1.5 s, 4 s, 8 s (the first ask usually came before the run was
  queued);
- 1.5 s before looking at a new page, then a full re-read of the form every 2 s;
- 5 s (2.5 s) after attaching the resume;
- 1.2 s and 1.5 s after typing into a search box;
- 2.5 s after every dropdown pick, for a second-level list that usually doesn't exist.
**Change:**
- It asks Job Hunt at 0.6, 1.2, 1.9, 2.7… s after you press Autofill.
- It looks at a page at once, then every 0.6 s with a light check (step, address, number of boxes),
  and 0.25 s after the page changes (MutationObserver).
- After an upload it waits until the form stops changing (0.5–2.5 s); Workday keeps its 5 s.
- Suggestions and lists are taken as soon as they appear.
- It waits for a second-level list only when the list is still open after the pick.
- More "you applied" wordings count as submitted.
**Measured** on the test application (two pages plus a review page, stand-in Job Hunt): pressing
Autofill to stopped-at-Submit went from 15.5 s to 4.0 s, and Submit to Job Hunt knowing went from
1.6 s to 0.2 s. The SAP-style page went from 8.5 s to 3.5 s. Stripe's Greenhouse form still fills
the same 16 boxes.
**Lesson:** a fixed wait is either too long (slow) or too short (flaky). Wait for the thing itself,
with a limit.

### Keka: "Skill already added", again and again
**Problem:** on Aecor Digital's Keka form a "Skill already added" alert kept coming back. Attaching
the resume makes Keka read it and add Experience entries and skills to the page. That change made
the (now quicker) extension fill the page again, and Keka's resume box didn't look filled, so the
resume went on again. Keka read it again and tried to add the same skills: a loop.
**Change:**
- Each page (address and step) keeps a memory of the boxes handled and whether the resume went on,
  in the extension and the laptop helper. A page that changes after filling is filled only where
  it's new: nothing is typed or attached twice.
- A file box holding a file (`input.files`) counts as filled.
- Captcha boxes are always left to you.
- "Available To Join (in days)" gets your notice period.
**Tested** on a stand-in page that adds entries and a skill on each upload and raises the same alert
on a second one: one upload, no alert, 60 days filled, captcha left empty. Same with the helper.
**Lesson:** "look again when the page changes" needs "and don't redo what's done", or the page's
own reaction to you becomes the next trigger.

### Autofill for jobs found on job boards (LinkedIn, Naukri, Shine…)
**Problem:** a job known only by its LinkedIn (or Naukri, Shine…) link had no Autofill. You opened
LinkedIn, pressed Apply, landed on the company's site, and filled it all by hand.
**Change:** such jobs get Autofill too (a new kind, `board`). It opens the board's page and does
nothing there: the boards' terms forbid automating them, so no button is pressed and nothing is
filled, not even a cookie banner or LinkedIn's Easy Apply. Job Hunt shows "press Apply there
yourself". The company site that Apply opens is filled and moved through as usual, in the new tab
or the same one. If a new tab opened from the board isn't the form and you close it, the run goes
back to the board's tab. The laptop helper follows the same rule. SimplyHired's India site and
HireDoor joined the job-board list: they were being treated as company sites, so their Apply
buttons got pressed.
**Tested** with a stand-in board page served as `hiredoor.in`: nothing pressed on it (Apply clicked
0 times, cookie banner untouched). Once Apply was pressed by hand, the company form in the new tab
was filled through both pages and stopped at Submit.
**Lesson:** "we may not automate that site" doesn't mean "no help with that job". It means the
person does the one step on that site, and the help starts where the site ends.

### Autofill for Workday and every other company site
**Problem:** most companies followed here (46 of 94) use Workday, and autofill only knew
one-page forms, so in practice it couldn't apply to a single job in the feed.
**Change:** Workday is filled page by page (Apply → resume → sign-in by you → My Information →
My Experience → Application Questions → Voluntary Disclosures → stops at Review), and any other
company careers site in a guided mode where you press Next. Only job boards (LinkedIn, Naukri,
Indeed) stay out, because their rules forbid it. The job list got an Autofill button, and the job
page a **Carry on** button for when you've done something yourself in Chrome.
**Tested** on a stand-in Workday application built like the real one (Workday's sites were down
for maintenance that day): 16 fields filled, including its search-as-you-type "How did you hear
about us" box, its button dropdowns and "decline" for the diversity questions; it stopped for a
missing school entry, an AI-consent question and the terms box, carried on after each, and stopped
at Review. The guided mode left a job-alert box alone, filled both pages and stopped at Submit.
**Bugs found:** a dropdown with no label of its own took the page's first label ("First name")
and asked a nonsense question; "Total experience (years)" wasn't known as years of experience.
**Lessons:** a feature that covers the minority of real cases isn't done; count what users
actually meet. When a site is down, a faithful stand-in still tests the logic, but say plainly
what remains to check on the real thing. And it's better to stop and say "tick this in Chrome"
than to press Next into an error the user then has to decode.

### Autofill: a helper on your laptop fills the forms
**What:** press Autofill on a job; a helper on your laptop opens the Greenhouse, Lever or Ashby
form in Chrome, fills it from your profile and answers bank, uploads the chosen resume, and sends
back the questions it can't answer. You answer on the site (from your phone too), it types them
in, and you submit. The tracker updates itself. See [§9½](#9-autofill-the-laptop-helper).
**Why a laptop program:** a website can't control your browser. Running Chrome on Render's free
server isn't possible either (not enough memory), and job sites trust home connections more.
**Design choices:** the helper calls the site, never the other way round, so it works behind any
home router and the site stays the one place your data lives. It never clicks Submit: a wrong
answer goes to a real recruiter under your name, so the last look is yours.
**Tested** against live GitLab (Greenhouse), Meesho (Lever) and Sarvam (Ashby) forms with test
details and no submitting: 11, 13 and 5 fields filled; the questions sent back were the right
ones (company-specific, or things you hadn't saved). Answering on the site filled them in;
"I submitted it" moved the job to Applied; Cancel closed the tab. **Bug found:** "I don't wish to
answer" wasn't seen as a decline option, because the rule expected "dont" without the apostrophe.
**Lessons:** look at the real pages before writing the code that reads them: each site built its
dropdowns differently, and one hid a list of 240 countries that a careless search would have read
as the answer choices. And when something checks every few seconds, make the common answer
("nothing new") cost nothing.

### Tailoring: every role gets job-aligned bullets
**Problem:** the tailoring prompt said experience bullets may only describe work already on the
resume, so job skills went into Projects only. A screen that reads the Experience section found
none of the job's core skills, and the resume was dropped at the first step.
**Change** ([prompts.ts](../src/shared/core/prompts.ts), Step 2 "FIRST"): before anything else,
Claude adds 1-2 job-aligned bullets to the current job, 1 to the internship that led into it, and
rewords other internships toward the job at beginner level ("gained exposure to…"). They go
first in each role (the top of a role is what gets read), use the job's exact keywords, carry no
invented numbers, and are listed in a "% Experience bullets added" line so you can prepare to
talk about each one. Company, title and dates never change.
**Design choice:** the rules name kinds of role ("the internship that led into your current
job"), not companies, because every invited user shares this prompt.
**Lesson:** a rule like "only describe real work" can quietly defeat the goal (passing the
screen). Check what each rule costs, and keep the trade-off visible to the person taking the risk.


### Tailoring: bullets come from what you did
**Problem:** the rule above made Claude write bullets for tools you may never have used, and name every
job skill in the current role. The resumes read as generic lists of tools and could not be defended
in an interview.
**Change:** Profile has a **What you did in each role** box (`workNotes`). The prompt finds everything
there, on the resume and in the skills list that matches the job, leads each role with it, and frames
it as strongly as it honestly can. A full-time job proves skills, the internship before it shows range,
and other internships stay at exposure level. A must-have with no evidence is listed under "Gaps to
close", with a question to jog your memory and a small real task that would earn it.

### Resume score: rated like an ATS and a recruiter
**What:** on a job's page, a resume gets a score (0-100) as you paste it, with the breakdown,
the must-have skills colour-coded, your experience against the job's, and recruiter-style tips.
**Why it changed:** the first version only counted keywords. Screening software and recruiters
look at more: *must-haves* weigh more than nice-to-haves, a skill **used in a job** beats one
only **listed**, recent work counts more, and years of experience are their own check.
**The formula** ([resume-score.ts](../src/shared/core/resume-score.ts)), out of 100:
- **Skills 45:** each skill the job names gets a weight: 3 when it's a must-have (under a
  "Requirements" heading, in the title, or said with "must/strong"), 1 when it's "nice to have /
  a plus", 2 otherwise, a little more when repeated. The resume earns 100% of it for a skill in
  a bullet of the most recent job (85% if only in its scope line), 80% in an older job, 60% in a
  project, 25% if only in the Skills list. A skill implied by another (PostgreSQL → SQL) earns 60%
  of that, with a tip to write the exact word too, because older ATS (Taleo, iCIMS) only match
  exact words. A bullet that is mostly a list of tools proves nothing and earns no credit.
- **Experience 20:** years **read from the dates in the resume** (overlaps counted once,
  internships at half), with relevant years (jobs using this job's skills, or the same kind of
  role) counting fully and the rest a third, against the years the job asks for.
- **Role 10:** read from the real job titles, not the headline. A generic "Software Engineer"
  counts as the job's role when its bullets show half the must-haves; related roles get 60%.
- **Impact 10:** numbers in 2 of 3 bullets (years and versions like "React 18" don't count),
  strong verbs, and clean bullets: 8-45 words, no "worked on / helped / responsible for", no "I".
  Under 6 bullets scales it down.
- **ATS-readable 10:** email, phone, LinkedIn, standard headings, dates on every job, 350-800
  words, and a Skills list mostly backed by jobs or projects. **Education 5:** a degree when the
  job asks for one, in Computer Science or similar when it names the field.
- **Knockouts:** missing most must-haves, or under half the required years, caps the score at
  45 (both: 30); a third of the must-haves missing caps it at 65; a current job whose bullets
  show fewer than 2 must-haves caps it at 70. Green from 80, amber from 60.
**Salary isn't in it:** most postings don't state one. **Tested** on one resume against three
jobs: a backend job it fits scored 95, a frontend job 60, a senior data job 30.
**Limits:** it only knows skills in the app's list (Scala, Snowflake aren't in it yet), and it
can't judge writing quality the way an AI model or a person can.
**Lesson:** when you can't use a model, encode what experts actually look at (importance,
evidence, recency, hard filters) instead of counting words.

### Resumes as real PDFs: upload, LaTeX, preview
**What:** the Resumes page was rebuilt around one **Add resume** panel (upload a PDF, paste LaTeX,
or write it with Claude) and compact cards showing each resume's first page. **Preview** opens
every page; **Download** saves a file named like *Your Name - Backend Developer.pdf*.
**How:**
- **LaTeX → PDF** goes to a free online LaTeX compiler (latex.ytotech.com; texlive.net if that
  one can't be reached), the same kind of service as Overleaf. A real TeX install is ~4 GB and
  wouldn't fit Render's free server. A mistake that stops the PDF (e.g. a missing package) is
  reported with its line number and nothing is saved, unless you choose *Save anyway*.
- **Uploaded PDFs** are checked by their first bytes (`%PDF-`), not by the name the browser
  reports, and their text is pulled out (with `unpdf`) so Claude can still read them.
- **Storage:** a new `resume_files` table ([0007_resume_files.sql](../drizzle/0007_resume_files.sql))
  holds the bytes (`bytea`), *beside* `resume_versions` rather than in it, so listing resumes
  never pulls files over Neon's network (see the next entry for why that matters). LaTeX made
  before this change is compiled the first time someone looks at it, then kept.
- **Preview** draws the PDF with PDF.js onto a `<canvas>` instead of using the browser's
  built-in viewer, which doesn't work inside a page on Android phones.
- **Caching:** a resume never changes under its id (an edit saves a new row), so the PDF
  address tells the browser to keep it for a year (`immutable`): the thumbnail, the preview and
  later visits download it once.

[resume-files.ts](../src/server/services/resume-files.ts),
[api/resumes](../src/app/api/resumes/route.ts), [pdf-view.tsx](../src/client/components/resumes/pdf-view.tsx),
[add-resume.tsx](../src/client/components/resumes/add-resume.tsx)
**Bug found while testing:** the preview closed itself a moment after opening. In development,
React runs each effect twice on purpose (mount, clean up, mount) to expose this kind of bug.
The cleanup called `dialog.close()`, whose `close` event arrived *after* the second mount and
told React to remove the preview. **Fix:** don't close on cleanup; removing the element is enough.
**Attached to the job, for good:** a tailored resume always pointed at its job (`job_id`), but
the daily cleanup deletes old jobs you never saved, which cut that link (`ON DELETE SET NULL`).
The cleanup now skips any job that has a resume (`NOT EXISTS`), and the job page's list has
Preview, Download and Delete right there.
**Downloads you can see:** a plain download link gives no sign on most phones. The Download
button now fetches the file itself (`fetch` → `Blob` → a temporary link with `download="…"`), so
it can show *Downloading…*, pop a check, and slide up a notice with the file name. The server
names the file `Your_Name_Role_Company.pdf` (`Content-Disposition`), and the button asks with
`cache: "no-store"` so an old cached copy can't come back under an old name.
**Lessons:** never trust a file's name or type, look at its bytes. Keep big blobs out of the
rows you list. And when an effect "undoes" something, ask what events the undo fires.

### Neon's network allowance at 95%
**Problem:** Neon's free plan allows **5 GB a month** of data leaving the database; running out
stops the database until the next period. It was at 95% after about 9 days. **Cause:** every
person's fetch read the **whole shared shelf** (3,300+ jobs with descriptions, ~18 MB) to find the
few new ones: 4 people × 8 fetches a day ≈ **575 MB a day**. The Jobs page also sent all 150
descriptions (~0.7 MB) on every visit and filter click. **Fix:** each person remembers when they
last took from the shelf (`poolFilledAt`) and asks only for jobs added since then, from companies
they follow, so the database does the filtering and only those rows travel; the Jobs list no
longer carries descriptions, and a card loads its own when you open Details. **Tested:** a fill
after the first one reads only new jobs (a planted old job isn't even read); following a company
fills just that company; the Jobs page sent 0 of 100 descriptions; Details still shows the text.
**Lessons:** "it works" isn't the same as "it's cheap"; read the whole table only when you need
the whole table. Filter in the database (`WHERE`), not in JavaScript after loading everything.
And watch every free-plan meter, not just the first one you hit.

### No more quiet hours
**What:** automatic fetches at 12, 3 and 6 am now notify you like any other; before, nothing was
sent between 11 pm and 7 am and jobs found then were held for a morning notification. Without the
hold, `notifyNewJobs` got simpler: it no longer keeps a "held" list or looks jobs up again.
**Lesson:** features cost code. When a rule isn't wanted, removing it also removes the code that
only existed to support it.

### The 9 am notification that arrived at 9:13, and the ones that never came
**Problem 1 (5 Oct, morning):** the 9 o'clock notification only appeared at 9:13. The "Recently
sent" record showed the server sent it at 9:04 and Apple accepted it; the phone was idle, and
notifications sent with "normal" urgency may be held until the phone wakes. So the server was
switched to "high" urgency.
**Problem 2 (same afternoon):** after that, *no* server-sent notification appeared at all (12:01,
3:04, a 3:40 test, 6:03), though Apple accepted every one. **Investigation, one variable at a
time:** tests sent from a laptop, with high and with normal urgency, arrived; a test built exactly
like the server's, sent to a locked phone, arrived; the app's own sending code run from the laptop
arrived; the server's sender address (`APP_URL`) was correct. What remained: "high" urgency sent
from Render. **Fix:** urgency is now a setting, `PUSH_URGENCY`, defaulting to "normal" (what
worked); "high" can be tried on Render by changing it, with no code change. The root cause of
"high from Render vanishes" is still unknown.
**Lessons:** change one thing at a time and confirm it in the real environment, because "high
urgency" was tested from a laptop, not from where it runs. When something can't be explained yet,
make it a setting you can flip back, and keep the evidence.

### A progress bar for the switches
**Problem:** flipping a switch (Telegram alerts on Admin, Notifications in Settings) waited on the
server with no sign that anything was happening. **Fix:** a thin bar runs across the top of the
screen and a small spinner turns inside the knob while it saves; the switch can't be pressed twice.
The bar lives in [feedback/progress-bar.tsx](../src/client/components/feedback/progress-bar.tsx);
a component turns it on with `useBusyWhile(pending)`. It waits 150 ms before showing, so quick
saves don't flicker. **Tested** in a headless browser with a slowed network, both directions.
**Lesson:** start small. A broader version (messages and loading screens everywhere) was tried
and taken out; the part that was clearly needed came back on its own.

### Frontend, backend and shared: a clear folder structure
**What:** everything outside `app/` moved into three layers: `client/` (what you see),
`server/` (what happens) and `shared/` (pure logic used by both). See [§3](#3-folder-map).
`ui.tsx` became a folder of building blocks, one per file. Every API address now comes from
`client/api/endpoints.ts`. **How it was kept safe:** files were moved with `git mv` (history kept)
and imports were rewritten by a script, not by hand; nothing else changed. Then: type-check and
lint clean, the production build listed **the same 30 routes** as before, all **58 test checks**
passed exactly as before, and every page plus Fetch now and Cancel was clicked through in a browser.
**Lessons:** for a big change, record a *baseline* first, change one kind of thing at a time, and
prove "nothing changed" by comparing against the baseline. And put rules into tools: the layer
boundaries are lint errors now, so they can't quietly erode.

### Admin page, a Telegram switch for everyone, and less clutter
**What:** the People page is now **Admin**, with a "Features for everyone" card. Its Telegram
switch is one app-wide setting (stored under the shared `""` user, like the job pool). Off
hides every Telegram part of Settings *and* stops sending: the function that talks to Telegram
checks the switch itself, so nothing slips through, even for people who saved keys before. The
"Clip jobs from any website" bookmark is gone (it existed to fix Adzuna's cut-off descriptions;
Adzuna is gone too), along with its page and helpers. "Recently sent" shows the last 5 with See more.
**Lesson:** hide a feature in the UI for *people*, and block it at the one place it acts for
*safety*; hiding alone leaves the old paths working. And delete code whose reason has gone:
less code is less to read, test and break.

### Internship as its own role type
**What:** an Internship chip next to Frontend, Backend, Data Science… Tech internships ("Frontend
Intern", "Data Science Intern") get the category `internship`; non-tech ones ("Marketing Intern")
stay under Other. The role is still remembered underneath, so tailoring picks the right base
resume. **Design choice:** internships stay "no" for a full-time search, so the chip also
switches "Can I apply?" to All; otherwise it would always look empty. **Found on the way:** titles
saying "Software *Engineering*" weren't recognised as tech at all (the rule only knew "Software
Engineer"), which a test with a real-looking title exposed. Bumping `SCORING_VERSION` re-sorts
everyone's existing jobs.
**Lesson:** a category and a verdict are different things. Mixing them up ("internship = no") made
internships impossible to browse. And test with real-looking inputs: they find the gaps that
tidy examples miss.

### Fetches on time, but no notifications
**Problem:** after the scheduling fix, every fetch ran on the hour, yet no notifications arrived
at 6 pm, 9 pm or 9 am. **Investigation, one stage at a time:** the fetches ran (`fetch_runs`);
the phone was still registered; the signing keys hadn't changed; a test push with the live
keys got **201 Accepted** from Apple *and appeared on the phone*. A first theory (all
notifications shared one `tag`, so new ones silently replaced old ones) was **wrong**: the
phone's Notification Center was empty, and a test with that exact tag appeared too. Running the
real scheduler locally, both with `next start` and as Render runs it (`node server.js`), sent
correctly, and Render's logs showed no sending errors. **Outcome:** the cause is unknown,
because the old version recorded nothing about what it sent. **Fix:** every send is now recorded
(title, devices accepted, Apple's errors) and shown in Settings → Recently sent. The first
scheduled notification after that change arrived.
**Lessons:** a theory must explain *all* the evidence; one fact that doesn't fit (an empty
Notification Center) means it's wrong. Test each stage separately (did it run? was it sent?
accepted? shown?). It's fine to say "we don't know yet", as long as you add the record that will
tell you next time.

### Fixed fetch times, and a database that gets to sleep
**Problem:** found while checking whether the app could handle 20 people. Neon's free plan
gives **100 compute-hours a month** and pauses the database after 5 quiet minutes. The new
10-minute checks read the database every time, so it would never pause: about 186 hours a
month, and the app would stop when the allowance ran out. **Fix:** fetch at fixed clock times
(every 3 hours means 12, 3, 6, 9), and remember the next one in memory so checks in between skip
the database. **Lessons:** on free plans, *idle time is a resource*; something that runs "only
every 10 minutes" can still cost 24 hours a day. Read the pricing page for *what is counted*,
not just the headline limits. And grouping work into batches (everyone at 3 o'clock) is
cheaper than spreading it out.

### "Every 3 hours" was really every 2 h 15 min
**Problem:** Settings said "next: around 2:53 pm", but the fetch would have run at about
2:08 pm. When GitHub's late hourly alarm was the only trigger, fetches were allowed up to
45 minutes early so a late alarm couldn't push you past your slot. With a check every
10 minutes, that allowance just made every interval shorter. **Fix:** allow one check (10 min).
**Lesson:** a workaround is tied to the problem it worked around. When the cause goes away
(an unreliable alarm), revisit the workaround, or it quietly becomes a bug.

### Automatic fetches missed for hours; no notification
**Problem:** you were due an automatic fetch from about 02:40 UTC, but the next one ran at 06:23,
and it sent no notification. **Investigation:** `fetch_runs` and the per-person
`lastAutoFetchAt` showed the app fetched correctly *whenever it was woken*. GitHub's hourly
alarm simply didn't arrive for ~5 hours: GitHub's scheduled workflows are "best effort" and get
delayed or dropped when GitHub is busy. The silence had a second cause: that fetch found 0 new
jobs, and the rule was "notify only when something's new".
**Fix:** (1) more than one alarm clock: the server checks its own schedule every 10 minutes
while awake (`SCHEDULER=on`), cron-job.org calls it reliably, and GitHub stays as a backup. Extra
alarms are harmless because a person is only fetched when due (the scheduler is
**idempotent**). (2) Every daytime automatic fetch now notifies, even with nothing new.
(3) Settings shows when each alarm last arrived, so next time we can *see* instead of guess.
**Lessons:** don't depend on a single unreliable trigger; design for redundancy. *Observability*
(recording what happened) turns "it seems broken" into a five-second diagnosis. And when the
spec says "notify after every fetch", don't quietly add "…if there's news".

### The site loaded from scratch on every visit
**Problem:** opening the site took 30-60 seconds and then showed a fetch running. **Cause:** the
alarm clocks came far less often than Render's 15 idle minutes: cron-job.org every 30 minutes,
and GitHub's "hourly" run really every 6-10 hours. So the server was nearly always asleep, your
visit woke it, and the fetch that was due hours ago started 20 seconds later, in front of you.
**Fix** ([scheduler.ts](../src/server/fetching/scheduler.ts)): on Render the server calls its own
`/api/ping` every 10 minutes, which counts as a visit, so it never sleeps and fetches run on
time. Because it's now awake all day, the scheduler no longer reads the database every hour:
only at fixed fetch times and 9 am for the digest, to stay inside Neon's free hours.
**Lesson:** a free host's sleep rule is part of the design. An alarm that comes less often than
the sleep timeout keeps nothing awake.

### Fetch now: start, then check back
**Problem:** on the phone, "Fetch now" sometimes said *failed*, but the server logs showed every
fetch finished fine. **Root cause:** the button kept one HTTP request open for the whole 2–4
minute fetch, and iOS kills open requests when you leave an app. **Fix:** `POST /api/fetch`
starts the fetch and answers at once; the button asks `GET /api/fetch` every 3 s, and again
when the app comes back to the foreground.
**Lesson:** *check the data before changing code.* Looking at `fetch_runs` showed the server was
fine, which pointed straight at the client. And: never hold a request open for minutes on mobile.
Use the **start-then-poll** pattern (or a push) for long jobs.
[fetch-button.tsx](../src/client/components/jobs/fetch-button.tsx), [api/fetch/route.ts](../src/app/api/fetch/route.ts)

### Notify when your own Fetch now fails
**Problem:** a failed fetch while you're out of the app was silent. **Fix:** "Fetch failed"
with the reason. A fetch cut off by a server restart can't report itself, so we write a
"fetch started" marker; if it's still there 20 minutes later, the next hourly run tells you.
**Lesson:** a crashed process can't tell anyone it crashed, so *something else* has to notice
(a marker plus a later check, the same idea as a heartbeat).

### Per-person fetch interval, hourly wake-up
**Problem:** the interval setting couldn't work below 3 hours, because GitHub only woke the
server every 3 hours. **Fix:** wake hourly; each person is fetched when *their* interval is up.
**Lesson:** a schedule is only as fine-grained as whatever wakes it up.

### Phone notifications (Web Push)
Service worker, manifest, VAPID keys. See [§9](#9-phone-notifications-web-push).
**Lesson:** on iPhone, web push needs the Home Screen app. Platform rules shape the feature as
much as code does.

### Shared job links
**Problem:** a link to your job was a 404 for a friend, because job ids are per person.
**Fix:** if the id isn't yours, find (or add) the same job in *their* feed and redirect.
**Lesson:** per-user data and shareable URLs pull in opposite directions; decide what a link
*means* (here: "this posting", not "this row").

### Data Science and Cybersecurity roles
New role types, skill groups and base resumes. Old jobs moved into the new categories through
a `SCORING_VERSION` bump. **Lesson:** keep derived data (categories, scores) re-computable from
the source data.

### New users scored 0
**Problem:** a friend with no skills saw 69%, really just *experience + salary* points.
**Lesson:** a number with nothing behind it is worse than no number.

### Multi-user accounts
Google sign-in, invites, `user_id` on every table, encrypted per-person keys, shared job pool.
**Lesson:** adding users later means touching *every* query. The migration
[0005_accounts.sql](../drizzle/0005_accounts.sql) had to be hand-edited so existing data became
the owner's rather than being lost.

### Company careers sites instead of Adzuna
**Problem:** Adzuna said "posted 24 h ago" for jobs open 30+ days. **Fix:** read companies'
own careers sites for honest dates. **Lesson:** know your data's *source of truth*, and check
the dates.

### Autofill that learns, and a review over 45 real forms
**Problem:** on Deutsche Bank's Workday form you had to answer gender, an AI-tools consent and
more yourself, and that keeps happening. Two reasons:
- **The rules had gaps, and one was a bug.** The "current visa status" rule (added for SAP)
  also caught every "Will you require sponsorship for employment visa status?" and answered
  nothing.
- **Answers you typed on a form were never kept.** Autofill only remembered answers given on the
  job page with "Remember" ticked. Anything you typed straight into the company's form was asked
  again on the next one.
**Change:**
- **Learning.** The extension notes which boxes it left for you on each page. When you've
  answered one (read when you press a button on the form, leave the page, or once an answer has
  stayed the same for 4 s), it sends the answer to `/api/helper/runs/<id>/learn`. Job Hunt adds it
  to your remembered answers (Profile → Application answers), where you can edit or delete it.
  Not kept: agreements, files, passwords, captchas, answers about one company only ("Why X?"),
  and long texts.
- **A review over real forms.** 46 public application forms (30 Greenhouse, 6 Lever, 10 Ashby),
  read with your Profile's answers, without typing anything. Every question was sorted into
  answered, answered-but-no-matching-choice, no answer, consent, or left empty. The causes found
  were fixed as patterns, not one question at a time:
  - **Consent:** AI-use and AI-notetaker questions, "attestation", "processing of personal data",
    "I confirm I have read", "review the linked document". Opt in / opt out count as yes and no.
  - **Wording:** "employed by X in the past", "how did you first learn about", "aligns with your
    expectations" (salary), "Work Authorization", "Sex", "over the age of 18".
  - **Your name:** preferred first name gets your first name (it was left empty, often required).
  - **Pronouns:** from your gender (He/Him), instead of "Male".
  - **Location:** "located in / based out of X?" is compared with your city, state and country.
    "Where will you work from?" gets your first preferred city and country.
  - **Citizenship:** "Are you a Singapore citizen?", "citizen of any of: Cuba, Iran…" are Yes only
    for your country. "List the countries you're a citizen of" gets India.
  - **Experience:** "Do you have 4+ years of …?" is compared with your years (an honest No).
  - **Education:** Greenhouse's month and year boxes get your college start and graduation.
  - **Languages and messages:** language questions get your languages; "fluent in French and
    English?" is Yes only if you speak them all. Newsletters, marketing, SMS and WhatsApp
    messages get No. Open-source links get your GitHub.
  - **Choices:** Male = Man, Female = Woman. In India, Asian is South Asian where a form tells
    Asian regions apart.
  - **Clash:** "limits a major life activity" (a disability question) no longer gets your major.
**Measured** on the same 45 forms: 82% → 92% of 815 questions answered, and the required
questions left for you went from 75 to 25. All 25 need a person: essays, sales or manager
experience for other kinds of roles, US-state questions, export-control rules.
**Lesson:** the cure for "it keeps asking" is to learn from the person, not to guess more. Rules
cover what's common; what you answer once should never be asked again.

### Workday's "Start Your Application" window, closed jobs, and other sites from the feed
**Found** by following the extension's steps on the company sites behind the feed's jobs, and on
BlackRock's Workday job in your own Chrome:
- **Workday stalled after Apply.** Apply opens a "Start Your Application" window (Autofill with
  Resume / Apply Manually / Use My Last Application) on the same page. The address, heading and
  box count don't change, so the page script's quick look saw no change and never pressed the next
  button. Now it looks again right after pressing any Apply-type button, and an open dialog counts
  as a change. A stand-in Workday page goes Apply → window → My Information (gender from a list) →
  Save and Continue → Review, without Submit.
- **Many feed jobs had closed** (Qualcomm "No longer accepting applications", Oracle/JPMorgan "This
  job is no longer available", Roche, Citi, Mastercard). The extension and the helper now say
  "This job has closed" instead of waiting.
- **Email-first sign-ins** (Amazon, Michael Page: an email box and Continue) count as sign-in, so
  they're handed to you.
- **"Apply now »"** (Hero MotoCorp): trailing arrows are ignored. **"Continue without agreeing"**
  (orange.jobs) refuses cookies.
- **A careers search page** (NIIT's keyword search and job-alert boxes) no longer counts as an
  application form.
- **New answers:** "comfortable working from Pune (Baner)?" is compared with your cities, else your
  relocation answer. A required list with a single choice (the job's own city) gets it.
- **More job boards** (ZipRecruiter India, Jobluu, iitjobs and others) are treated as boards.
**Limits of testing:** the headless test browser is turned away by Workday's and several sites' bot
protection, and that isn't the case in your own Chrome. Those flows were checked on stand-in pages
and, for BlackRock's window, by hand in your Chrome.

### Closed jobs leave the feed
**Why:** a check of the company-site links behind the feed found most of them closed (Qualcomm,
Oracle/JPMorgan, Roche, Citi, Mastercard), so you kept opening jobs you couldn't apply to.
**What happens now:** after each scheduler pass (so only when the database is awake anyway), the
server asks careers sites about up to 40 jobs in New (last 30 days) and Saved, those not asked about
for longest first (`server/fetching/closed.ts`). Where the hiring system has a public JSON address
for one job, that answers: Workday and Greenhouse, Lever and SmartRecruiters 404 a closed job, Oracle
finds no requisition, Ashby leaves it off the board. Any other careers page is read and tested
against the same "no longer accepting applications" wording the extension uses (`CLOSED`, now in
`shared/core/links.ts`).
- A closed job gets `closed_at` and leaves New, the counts, the digest and "similar jobs". A saved
  one stays in Saved with a red "Closed on the company site" label, and its page says when.
- Every person's copy of the same job is closed by one request.
- Only a clear answer closes a job: a 429, 403, timeout or a page that says nothing leaves it, and it
  is asked again after 12 hours. Two refusals in a row and that site waits for the next pass.
- Requests go one at a time per hiring system (every Workday company shares one rate limit), 1.5 s
  apart, and name themselves `job-hunt-closed-check`: never passing for a browser. Workday answers
  429 to Node's default agent, which many scripts share.
- Job boards (LinkedIn, Naukri…) are never asked: their terms forbid automated access.
**Limits:** Eightfold sites (Qualcomm, Microsoft) and others that build their pages in the browser
still show a closed job as a page with nothing to read, so those stay until their normal 30 days.

### Autofill remembers the answers you correct
**Before:** only questions autofill left empty were learned. An answer it got wrong and you fixed
(gender, notice period, "how did you hear about us") was filled wrongly again on the next form.
**Now:** the extension notes what it left in every box of each page it fills. When you change one,
it saves your answer to Profile → Application answers (remembered answers come before the built-in
rules), and a note in the page's corner says so. Your answer is also used at once on later pages of
the same form.
- Only your own typing and clicks count: autofill's are never "trusted" browser events, so its own
  filling, and a site changing a box by itself, are never mistaken for yours.
- Answers are read 2 seconds after you stop, and at once when you press a button or leave the page.
- Not kept: files, dates, entries in a work or education history, agreements, emptied boxes, long
  texts and questions about the company itself ("Why do you want to work at …?"). Anything
  remembered can be removed in Profile → Application answers.

**Faster and quieter:**
- The page script no longer reads the page (its text and every control, inside web components too)
  several times a second when nothing has changed. It looks when something is added, removed, shown
  or hidden, or the address changes, plus every 3 seconds for changes inside web components.
- The filler hands back the boxes it last read, so the extension doesn't read the page again after
  filling.
- The same "waiting…" message is not sent to Job Hunt again within 20 seconds.
**Testing:** a stand-in form where you answer an empty box and correct gender from Male to Female by
clicking and typing: both are saved, nothing you didn't touch is. The other extension tests still
reach the same stops, with Submit never pressed. The reload test can't reopen the menu after the
extension reloads itself in Playwright's Chromium, before this change too.

### From 94 companies to 266
**Before:** 94 companies, and many big employers were missing: Goldman Sachs, D. E. Shaw, Apple, IBM,
Cisco, Dell, SAP, Walmart, American Express, Texas Instruments and more.
**Now:** 266. Many needed one line in the registry (Goldman Sachs is on Oracle's platform). The rest
needed new readers: Phenom, TalentBrew, SuccessFactors, an older kind of Eightfold site (HSBC,
Netflix), and one each for Apple, IBM, D. E. Shaw and Atlassian. New sector: Trading & Hedge Funds.
- **Dates.** D. E. Shaw's job pages state a "date posted" that is the moment you open the page, and
  Atlassian states none. Their jobs are kept with no date, so cards say "seen 2d ago". Apple's
  always-open pools, dated today every day, are left out. Phenom uses the earlier of "posted" and
  "first listed", because some companies move the first one when they refresh an ad.
- **Full descriptions.** IBM's search gives the whole posting (`body`), and each Atlassian job's own page
  has its text, so both are read in full. At first only a preview was saved, and those cards asked
  you to "Check on Google Jobs". Any job the pool has only a preview of is read again at each fetch,
  and the full text replaces it in the pool and in everyone's feed, with the fit checked again.
- **Speed and memory.** Companies are read in lanes (`LANES` in `companies/index.ts`): four at a time on
  Workday and two on Eightfold, whose sites share a rate limit; two at a time on Greenhouse, Lever and
  Ashby, whose boards send every job in the world with its full text and could fill the free server's
  512 MB; four at a time for the rest. A slow site no longer holds up the others.
- **Not included:** Meta, Uber, LinkedIn, Flipkart and AMD. Their sites turn away automated reading or
  need a login for it. Google Jobs still finds their postings.

### "No new jobs" after a deploy cut a fetch off
**Problem:** a push restarts the server. A company check running at that moment was lost completely,
because jobs were saved only after every company had been read. Its row in `fetch_runs` had no error,
so it also counted as a success, and the next fetches skipped the company sites ("Shared list checked
recently") and found nothing.
**Fix:** a shared check counts only if it finished, and each company's jobs are saved as soon as that
company is read. Reproduced by killing a fetch halfway: before, 0 jobs then 0 new; after, the jobs
read so far were kept and the next fetch read the rest.

### Saving the profile took the site down
**Problem:** twice, the live site answered 502 right after a profile save. Saving re-scores every job
in the feed, and it did all of them in one go. With 4,143 jobs that froze the server for 2.6 seconds
on a Mac, and far longer on Render's small free CPU, so it stopped answering.
**Fix:** `rescoreAll` works through the feed 50 jobs at a time and lets other requests in between.
The scores come out the same.

### Tailoring prompt back to the 17 Dec version
**Problem:** the 22 Dec rewrites let Claude name a job skill in Work Experience only with proof from the
resume, and sent the rest to a "Currently Learning" line or to projects. Experience stopped matching the
job, and since the ATS gives full credit only for skills named in the current role, scores dropped.
**Change** ([prompts.ts](../src/shared/core/prompts.ts), `tailorPrompt`): back to the 17 Dec rules. The job's
must-have tools go into the current job as hands-on work at your level, every job skill goes in Skills and
in at least one bullet, and small scope counts are allowed but listed under "Numbers to confirm". The
"Private context" box is sent to Claude again.
**Kept from 22 Dec:** the section order (Work Experience, Projects, Skills, Education) and sending the
master resume along with the base resume.

### Resume score made strict, like a real screener
**Problem:** the score was easy to max out. A Skills list with every tool, or one bullet listing
them all, earned nearly full marks, and a headline could make any resume "the same role".
**Change** ([resume-score.ts](../src/shared/core/resume-score.ts)): listed-only skills earn 25%,
stuffed bullets earn nothing, the role comes from job titles, numbers must be results, weak or
overlong bullets cost points, and two new caps (65 and 70) stop a resume whose current job doesn't
show the must-haves. The tailor prompt's full-marks checklist states the same rules.
**Tested** on one job: a strong tailored resume 99 → 97, a keyword-stuffed one 95 → 52, a generic
one 60 → 50. The master resume against real junior jobs it fits moved from about 70 to about 65.


### Tailoring prompt written for the strict score
**Problem:** after the score got strict, the prompt still allowed what it now marks down: skills
only in a role's scope line (85%), new bullets naming 3-4 tools in a short sentence (read as a
tool list, no credit), 2-3 new bullets that couldn't fit every must-have, and a Skills list with
tools nothing on the page used.
**Change** ([prompts.ts](../src/shared/core/prompts.ts)): every must-have goes in a bullet of the
current job, through 3-4 new bullets; each bullet is 15-35 words with at most 3 tools, a bold
summary under 6 words, a past-tense verb and a number in digits; Step 3 checks every bullet and
the Skills list on its own. The base-resume prompt gets the same bullet rules.
**Tested:** a resume written to these rules for a backend job scored 99, with every must-have
shown in the current job and no tips left.

### Tailored resumes get flagship projects built for the job
**Problem:** Projects only reused your existing ones, with small add-ons for missing skills, so
they rarely caught a recruiter's eye for a particular job.
**Change** ([prompts.ts](../src/shared/core/prompts.ts), Step 2 "PROJECTS THAT GET THE CALL"): for
each job Claude designs 1-2 new flagship projects in the company's domain (a fraud-scoring API for a
card company), using the job's must-have stack end to end, deployed with CI/CD, tests and
monitoring, with results you measure once built, and buildable in 1-2 weeks on free tiers. It keeps
at most one existing project. Each links to the GitHub repository you'll create under that name.
Step 3 gives a **project build plan**: features in order with days, dataset, free hosting, how to
measure each number, and the 3 interview questions to prepare. The LaTeX's top comment lists
"Projects to build".

### Tailoring prompt follows a skill map, so resumes reach 85+ every time
**Problem:** The tailoring prompt had grown to 36,000 characters with rules that contradicted each
other ("3-4 new bullets" vs "every skill in a current-job bullet"; "missing must-haves go in
projects, never Experience"). Claude followed it unevenly: one JFrog run left Azure and Jenkins only
in the Skills list, left the internships naming none of the job's skills (so they didn't count as
relevant), ran to 857 words, and scored 71.
**Change** ([prompts.ts](../src/shared/core/prompts.ts), `skillMap` and `tailorPrompt`): the app now
works out a **skill map**: the job's skills split into 4-6 bullets of at most 3 for the current
role, each spelled the way the job spells it ("Argo CD", "LLM"), and every other role names 2 of
them. A fixed **shape** (current role: the map's bullets; other roles: 2 each; exactly 2 projects
with 2 bullets; no awards section; 450-700 words) and an **audit table** Claude fills in before the
LaTeX (per bullet: skills, words, number, verb) replace the old 10-second scan. Two scorer traps are
named: the `\resumeScope` line has no tool names (the scorer reads it as part of the job title, so
"Spring Boot" there made "Associate Software Engineer" read as backend), and "assisted" is banned in
every form ("AI-assisted" counted as weak wording). The prompt is about 24,000 characters.
**Tested** with the real prompt on 3 jobs (JFrog PlatformOps, Palo Alto DevOps, S&P Global
software engineer), Claude writing the resume and the app scoring it, unchanged:

| | JFrog | Palo Alto | S&P |
|---|---|---|---|
| Old prompt, Sonnet | 91 | 99 | 92 |
| New prompt, Sonnet (2 runs) | 92, 92 | 100, 100 | 96, 96 |
| New prompt, Opus | 92 | 100 | 96 |

JFrog's 92 is its ceiling: it asks 1+ years and the resume's dates give 0.7 (internships count
half), so Experience stops at 12/20. Haiku declines to write tools you haven't used into your job
history with either prompt (35-81), so use Sonnet or Opus on claude.ai.

### Autofill: work history outside Workday, search boxes, and answers that were wrong
**Problem:** Tested by running the extension's own fill code (its DOM driver and `fillForm`) on
live forms in headless Chrome, never submitting:
- **Work history outside Workday** (Oracle, SuccessFactors, career sites) was read as loose
  questions: "Employer Name", "Job Title" and "I currently work here" had no answer, every entry
  got the same job, and an entry's "Start Date" got your *joining* date. Oracle's "Add Experience"
  button was never pressed.
- **Lever's "Current location"** was typed in and reported filled, but Lever wipes text that isn't
  picked from its suggestions, so it stayed empty.
- **Wrong answers:** "Are you currently working at New Relic?" → Yes (it only checked that you have
  a job); "Do you meet the Basic/Preferred Qualifications?" → "B.Tech" (read as your degree).
- **Missed:** "highest level of education" (B.Tech vs "Bachelor's Degree"), "5 or greater years",
  "compensation expectations", a US-only State list (needs N/A), "city and state", "based on the
  East coast", a lone upload box not named "resume".

**Change:**
- [scan.ts](../helper/scan.ts): every field carries the **heading** it sits under; text boxes that
  search as you type (Lever's location, `aria-autocomplete`) are read as dropdowns; "Add
  Experience" / "Add Employment" buttons are pressed like Workday's Add.
- [fill.ts](../helper/fill.ts): fields under a work-history heading are entries. A repeated question
  starts the next entry, so entry 1 gets your current job (Solytics Partners, Associate Software
  Engineer, 08/2026, **"I currently work here" ticked**, no end date), entry 2 the next job in Profile →
  Application answers, with dates in the box's own format (MM/YYYY, month and year lists). A box the
  site ticked on an older job is unticked. After filling a text box it checks the text stayed;
  if the page wiped it, it picks from the suggestions instead, or lists it for you rather than
  claiming it was filled. One upload box not named for something else gets the resume, and a run
  with no resume chosen says so.
- [autofill.ts](../src/shared/autofill.ts): the rules above.

**Tested:** Greenhouse (JFrog, its embedded form, New Relic, Zscaler, GitLab, Appian, Anthropic),
Lever (CRED), Ashby (Atlan) and two local Oracle-style pages: resume attached on every one; what's
left is essays, agreements and questions only you can answer. SmartRecruiters blocks headless
browsers, and Workday and Oracle need your sign-in, so those weren't run end to end here.
