import { SKILL_GROUPS, TRACK_LABEL, TRACK_TITLE, type Profile, type Track } from "../types";
import type { Analysis } from "./analyze";
import { experienceLabel, salaryLabel } from "./classify";
import { LATEX_PREAMBLE, latexHeader, profileLinks } from "./latex";
import { jobSkillList } from "./resume-score";
import { canonicalize, extractSkills, skillAliases } from "./skills";

export const PROMPT_MODES = ["tailor", "fit", "interview", "message"] as const;
export type PromptMode = (typeof PROMPT_MODES)[number];

export const PROMPT_MODE_LABEL: Record<PromptMode, string> = {
  tailor: "Tailor my resume",
  fit: "Check my fit",
  interview: "Interview prep",
  message: "Cover letter & recruiter message",
};

export interface JobInput {
  title: string;
  company: string;
  location: string;
  url: string;
  description: string;
  /** The source only gave the start of the description (e.g. Adzuna). */
  descriptionIsPreview?: boolean;
}

/** Only send a description Claude can rely on. A cut-off preview would make it tailor to half a job. */
export function hasFullDescription(job: JobInput): boolean {
  return !job.descriptionIsPreview && job.description.trim().length > 40;
}

// ---------- Shared instructions ----------

function jobBlock(job: JobInput, a: Analysis): string {
  const full = hasFullDescription(job);
  const facts = [
    job.title && `Title: ${job.title}`,
    job.company && `Company: ${job.company}`,
    job.location && `Location: ${job.location}`,
    job.url && `Link: ${job.url}`,
    full && experienceLabel(a.experience) && `Experience asked: ${experienceLabel(a.experience)}`,
    a.salary && `Salary mentioned: ${salaryLabel(a.salary.min, a.salary.max)}`,
  ].filter(Boolean);
  const description = full
    ? job.description.trim()
    : "(Not included. Ask me to paste the full job description before you start.)";
  return `=== THE JOB ===\n${facts.join("\n")}\n\n${description}`;
}

/** First instruction when we don't have the full description: ask for it, then wait. */
function askForDescription(job: JobInput): string {
  if (hasFullDescription(job)) return "";
  const where = job.url ? ` from the posting (${job.url})` : "";
  return `FIRST: ask me to paste the full job description. I'll copy it${where}. Wait until I've pasted it before doing anything else.\n\n`;
}

function skillsBlock(job: JobInput, a: Analysis): string {
  if (!hasFullDescription(job)) return "";
  const have = a.matchedSkills.length ? a.matchedSkills.join(", ") : "none detected";
  const gaps = a.missingSkills.length ? a.missingSkills.join(", ") : "none detected";
  return `Skills from the job that are already on my profile: ${have}\nSkills from the job that are NOT on my profile: ${gaps}\n\n`;
}

/**
 * The resume to start from: your base resume for this role type (the one you use on the site, an
 * uploaded PDF's text included). The master resume goes along with it, because it holds work the
 * base resume cut.
 */
function resumeBlock(track: Track, baseResume: string, masterResume: string): string {
  const base = baseResume.trim();
  const master = masterResume.trim();
  if (base && master && base !== master) {
    return `=== MY ${TRACK_LABEL[track].toUpperCase()} BASE RESUME (start from this one) ===
${base}

=== MY MASTER RESUME (all my work: pull in anything here that this job wants, even if the base resume left it out; it wins if the two disagree) ===
${master}`;
  }
  if (base) return `=== MY ${TRACK_LABEL[track].toUpperCase()} BASE RESUME (start from this one) ===\n${base}`;
  if (master) return `=== MY RESUME (complete and up to date) ===\n${master}`;
  return "=== MY RESUME ===\n(I haven't added it yet. Ask me to paste it.)";
}

/** Facts the resume must get exactly right (titles, dates): they beat whatever the resume text says. */
function factsBlock(p: Profile): string {
  return p.resumeFacts?.trim()
    ? `\n\n=== FACTS TO GET EXACTLY RIGHT (these override anything in my resume above, e.g. titles and dates) ===\n${p.resumeFacts.trim()}`
    : "";
}

/** Everything the app knows about me, so Claude never has to ask. */
function aboutMeBlock(p: Profile): string {
  const { linkedin, github, other } = profileLinks(p);
  const skills = SKILL_GROUPS
    .filter((g) => p.skills[g]?.length)
    .map((g) => `  ${g}: ${p.skills[g].join(", ")}`);
  return [
    "=== ABOUT ME ===",
    p.name && `Name: ${p.name}`,
    p.email && `Email: ${p.email}`,
    p.phone && `Phone: ${p.phone}`,
    p.location && `City: ${p.location}`,
    linkedin && `LinkedIn: ${linkedin}`,
    github && `GitHub: ${github}`,
    ...other.map((u) => `Link: ${u}`),
    `Total experience: ${p.yearsExperience} year(s)`,
    skills.length > 0 && `Skills I have (besides those on my resume):\n${skills.join("\n")}`,
  ]
    .filter(Boolean)
    .join("\n");
}

/** Which of the job's skills I can honestly claim (on my resume, in my skills list or private notes). */
function skillCoverage(p: Profile, a: Analysis, baseResume = "") {
  const mine = new Set(
    [...canonicalize(Object.values(p.skills).flat()), ...extractSkills(`${p.masterResume}\n${baseResume}\n${p.claudeNotes}`)].map((s) => s.toLowerCase()),
  );
  return {
    have: a.skills.filter((s) => mine.has(s.toLowerCase())),
    missing: a.skills.filter((s) => !mine.has(s.toLowerCase())),
  };
}

function notesBlock(p: Profile): string {
  return p.claudeNotes.trim()
    ? `\n\n=== PRIVATE CONTEXT ABOUT ME (for you only, never put this on the resume) ===\n${p.claudeNotes.trim()}`
    : "";
}

// ---------- Prompts ----------

export function buildJobPrompt(
  mode: PromptMode,
  args: { job: JobInput; analysis: Analysis; track: Track; baseResume: string; profile: Profile },
): string {
  const { job, analysis: a, track, baseResume, profile } = args;
  const role = TRACK_TITLE[track];
  const first = askForDescription(job);
  const context = `${jobBlock(job, a)}\n\n${resumeBlock(track, baseResume, profile.masterResume)}${factsBlock(profile)}${notesBlock(profile)}`;

  switch (mode) {
    case "tailor":
      return tailorPrompt(job, a, track, baseResume, profile);

    case "fit":
      return `Act as a senior technical recruiter hiring for the job below. I'm considering applying as a ${role}.

${first}Be direct with me:
1. How strong is my fit (score out of 10), and why?
2. What red flags would make you reject my resume for this job?
3. Which of my experiences and projects should I highlight most?
4. What are the real gaps, and can any be covered honestly by things I've done (I'll tell you)?
5. Is this worth applying to with ~${profile.yearsExperience} year(s) of experience?

${skillsBlock(job, a)}${context}`;

    case "interview":
      return `Act as the hiring manager for the job below and help me prepare for the interview (${role} track).

${first}1. List the 10 most likely technical questions for this role and level, with what a strong answer should cover.
2. List 5 behavioural questions mapped to leadership principles (ownership, bias for action, dive deep, deliver results, customer obsession) and suggest which of my real experiences to use for each, in STAR format.
3. Point out topics from the job description I should revise first.
Then quiz me one question at a time when I say "start", and give honest feedback on each answer.

${context}`;

    case "message":
      return `Using my resume and the job below (I'm applying as a ${role}), write:

${first}1. A short cover letter (under 200 words, specific to this company, no clichés).
2. A LinkedIn message to a recruiter or engineer there asking for a referral (under 80 words).
Only mention experience that's actually in my resume.

${context}`;
  }
}

/** A general resume for one role type (no specific job), same one-shot LaTeX rules as tailoring. */
export function buildBaseResumePrompt(track: Track, profile: Profile): string {
  const role = TRACK_TITLE[track];
  const fence = "```";
  return `You are a senior technical recruiter and resume writer who hires ${role}s at product companies in India. Write my base resume for applying to ${role} roles, as a complete LaTeX document. I'll tailor it to each job later. Everything you need about me is in this message.

${NO_QUESTIONS}

=== WHAT TO DO (silently; don't show these steps) ===
1. Screen my resume the way you would when hiring a ${role} and find every red flag: missing or buried ${role} skills, vague bullets with no measurable result, weak verbs, irrelevant or outdated content, anything that wastes space, anything an ATS would misread.
2. Fix every red flag in the rewrite.
3. Target role: "${role}". Lead with the skills, experience and projects that matter most for ${role} roles and de-emphasise the rest.

=== CONTENT RULES ===
${BULLET_RULES}
- Skills: everything I have that ${role} job descriptions in India commonly ask for, using the standard spelling recruiters search for, most important first.
- Never invent employers, titles, dates or numbers.
- Summary: a headline for ${role} roles and a summary that names my strongest result (see FORMAT).
- Show ownership, bias for action and delivering results through real examples, without buzzwords.
${formatRules()}

${LATEX_RULES}

=== OUTPUT FORMAT ===
Reply with ONE ${fence}latex code block and nothing else: no text before or after it. The code must start with these comment lines:
% Target: ${role} (base resume)
% ${role} keywords covered: <comma-separated>
% Red flags fixed: <one short line each, at most 5 lines>

=== PREAMBLE (copy exactly) ===
${LATEX_PREAMBLE}

=== HEADER (copy exactly, right after ${String.raw`\begin{document}`}) ===
${latexHeader(profile)}

${aboutMeBlock(profile)}

${resumeBlock(track, "", profile.masterResume)}${factsBlock(profile)}${notesBlock(profile)}`;
}

/** How every bullet is written (Tech Interview Handbook). */
const BULLET_RULES = `- Every Work Experience bullet: "[Accomplishment summary]: [action] that resulted in [quantifiable outcome]", with the summary in bold. The action opens with a strong action verb in active voice (past tense, current role included). 15-35 words (one to two lines), the bold summary under 6 words. At most 3 tools in one bullet, each inside a sentence about what I did with it: a bullet that reads as a list of tools earns no credit. Never "worked on", "helped", "responsible for", "involved in", "participated in", "tasked with", "various" or "etc.", never the word "assisted" in any form (not even "AI-assisted": write "AI-powered" or "with AI tools"), and no "I", "my", "me", "we" or "our".
- Most bullets carry a number. Use the metrics in my resume (%, users, latency, time saved) first; otherwise a scope count of the real work (how many services, endpoints, screens, pipelines, users or teams it covered). Never invent a performance metric (revenue, % growth, latency cut). Where no honest number exists, state a concrete, verifiable outcome instead.`;

/**
 * Length, sections, order, dates and links: the same for every resume Claude writes. The format is
 * the Tech Interview Handbook's (techinterviewhandbook.org/resume). The section order is our own:
 * what I did first (Work Experience, Projects), then Skills and Education.
 */
function formatRules(): string {
  return String.raw`
=== FORMAT (Tech Interview Handbook; follow it exactly) ===
- Exactly ONE page, never more. Keep it compact: tight wording, no empty lines, no filler. Less is more: a few strong achievements beat many average ones. If it would spill onto a second page, cut the least relevant bullets; never shrink the font or margins.
- Top: my name, then my contact line (the header below, copied exactly). No photo, no objective, no page header or footer.
- Right under it, the summary with no section title: \resumeSummary{headline}{summary}. The headline is under 10 words and starts with the role, e.g. "Frontend Engineer with 2 years building React apps at scale". The summary is under 50 words, active voice, and says why I fit: my strongest selling points for this kind of role, condensed.
- Then these \section titles, worded exactly like this, in this order: Work Experience, Projects, Skills, Education, then the optional awards section. Keep this order even if my current resume uses another one.
- Section titles are plain words: no symbols, icons or decorations.
- Work Experience: newest role first. Each role is \resumeJob{Company}{City, Country}{Job Title}{MM/YYYY -- MM/YYYY} (or "MM/YYYY -- Present"), then \resumeScope{one short line: the product or team, and the stack I used there, naming the job's must-have skills that role used, in the job's exact words}, then its bullets: 4-6 for my current role, 2-4 for earlier ones.
- Projects: 2-3, the strongest for this kind of job first. Each is \resumeProject{\href{GitHub or live URL}{\textbf{Project Name}}}{the main technologies}, then 2-3 bullets on what I built, how, and its measured result or usage.
- Skills: one line per category (Languages, Frameworks, Databases, Cloud \& DevOps, Tools...), as "\textbf{Category}: skill $|$ skill $|$ skill". Spell an abbreviation out once next to its short form where recruiters search both, e.g. "Amazon Web Services (AWS)", "Google Cloud Platform (GCP)".
- Keywords (the handbook's rule): every key skill in Skills is repeated naturally where I used it, in a Work Experience scope line or bullet, a project, or Education, in the job description's exact wording. A skill that is only in the Skills list gets little credit from an ATS or a recruiter, and a job whose lines don't name the job's skills doesn't count as relevant experience. My current role must name at least 3 of the job's must-have skills that I used there (for a base resume: the skills job descriptions for this role ask for most). Never keyword-stuff, i.e. never a bullet that is only a list of tools.
- Education: \resumeEducation{Degree, graduation year (or "Expected YYYY")}{University, City}, then a short list: "GPA: X.XX / 4.0" (or my CGPA on its own scale) ONLY if it is above 3.50/4.00, above 4.3/5, or 8.75/10 or more, otherwise leave it out; then honours and key achievements (leadership, societies, awards) if any. Drop school marks and coursework.
- Optional last section, only with items relevant to this kind of job (my 2-4 strongest): titled "Awards and Accolades", "Certifications" or "Awards, Accolades and Certifications". Each is \resumeAward{Year}{Quantified result, e.g. Best Product out of 50 teams}{Competition or award name}. Leave the section out if there's nothing relevant.
- Every title, company and date exactly as in "FACTS TO GET EXACTLY RIGHT" when that's given (it overrides the resume text), otherwise as in my resume, written as MM/YYYY.
- Every link is clickable: LinkedIn, GitHub, portfolio, project, demo and certificate links all as \href{full https:// URL}{short text}. Never a bare URL, never a link left as plain text. Use the exact links from the header and ABOUT ME; never invent one (a new project's repository link, built from my GitHub profile link, is the one exception).`.trim();
}

const NO_QUESTIONS = `DO NOT ask me any questions and do not wait for input. Make every decision yourself and deliver the finished resume in this one reply. If something is unclear, missing or contradictory (a number, a title, a date, a city), use the information given here (my resume wins over anything else) and keep going.`;

// String.raw: LaTeX backslashes (\begin, \textbf) must reach Claude as written.
const LATEX_RULES = String.raw`=== LATEX RULES ===
- Copy the preamble below exactly, then \begin{document}, then the header below exactly (it has my real links), then \resumeSummary, then the sections, then \end{document}.
- Use only the commands the preamble defines (\resumeSummary, \resumeJob, \resumeScope, \resumeEducation, \resumeProject, \resumeAward, \resumeItem and the list start/end commands). No extra packages, fonts, font-size commands, icons, images, columns, colours, headers or footers.
- Skills: \begin{itemize}[leftmargin=0in, label={}, itemsep=0pt, topsep=0pt, parsep=0pt] \item{\textbf{Languages}: TypeScript $|$ JavaScript} \item{\textbf{Frameworks}: React $|$ ...} \end{itemize}
- Work Experience: \resumeSubHeadingListStart \resumeJob{...}{...}{...}{...} \resumeScope{...} \resumeItemListStart \resumeItem{\textbf{Summary}: action that resulted in outcome} \resumeItemListEnd \resumeSubHeadingListEnd. Education, Projects and awards use the same lists.
- Escape special characters in text: \& \% \$ \# \_ (e.g. "62\%", "R\&D").
- It must compile with pdflatex on Overleaf without errors.`;

/**
 * Where each of the job's skills goes. The ATS gives a skill full credit only in a bullet of the
 * current role, so the job's skills are split into bullet-sized groups (at most 3 each, the most
 * important first) for that role, each spelled the way the job spells it. Every other role names
 * 2 of them, so it counts as relevant experience.
 */
/** Bullets per role and project in a tailored resume: fixed, so the page always holds them all. */
const CURRENT_BULLETS = 4;
const PREVIOUS_BULLETS = 4;
const OLDER_BULLETS = 3;
const FLAGSHIP_BULLETS = 4;
const PROJECT_BULLETS = 3;

function skillMap(description: string, scored: { name: string; required: boolean }[]) {
  const text = ` ${description.replace(/\s+/g, " ")} `;
  // The job's own spelling of the skill ("Argo CD", "LLM"), else the skill's name.
  const word = (name: string) => {
    for (const alias of skillAliases(name)) {
      const hit = text.match(new RegExp(`(?<![a-z0-9])${alias.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![a-z0-9])`, "i"));
      if (hit) return hit[0];
    }
    return name;
  };
  // The current role has CURRENT_BULLETS bullets of at most 3 skills each; skills past that go to the role before it.
  const max = CURRENT_BULLETS * 3;
  const shown = scored.slice(0, max);
  const bullets: string[][] = Array.from({ length: CURRENT_BULLETS }, () => []);
  shown.forEach((s, i) => bullets[i % CURRENT_BULLETS].push(`"${word(s.name)}"${s.required ? " (must-have)" : ""}`));
  return { bullets: bullets.filter((b) => b.length), rest: scored.slice(max).map((s) => `"${word(s.name)}"`) };
}

/**
 * The master tailoring prompt. One message in; Claude screens my resume as the company's recruiter,
 * drafts the bullets from a skill map the app works out (every job skill in a bullet of my current
 * role; 4 bullets there and in the role before it, 3 in older ones; 4 and 3 for the projects), audits each bullet against the ATS rules, plans 1 flagship project
 * built for this job, and ends with the finished LaTeX resume. The app keeps only the LaTeX block
 * when you paste the reply back.
 */
function tailorPrompt(job: JobInput, a: Analysis, track: Track, baseResume: string, p: Profile): string {
  const role = TRACK_TITLE[track];
  const company = job.company || "the company";
  const title = job.title || role;
  const { have, missing } = skillCoverage(p, a, baseResume);
  const facts = [
    job.title && `Title: ${job.title}`,
    job.company && `Company: ${job.company}`,
    job.location && `Location: ${job.location}`,
    experienceLabel(a.experience) && `Experience asked: ${experienceLabel(a.experience)}`,
  ].filter(Boolean);
  const text = job.description.trim();
  const description = !text
    ? `(No description available. Tailor to the job title and what ${company} typically requires for this role.)`
    : hasFullDescription(job)
      ? text
      : `(Only the start of the description is available:)\n${text}\n\nTailor to this, the job title, and what ${company} typically requires for this role.`;
  const fence = "```";
  const scored = jobSkillList(job.title, job.description);
  const map = skillMap(job.description, scored);
  const top3 = scored.slice(0, 3).map((s) => s.name).join(", ");

  const skillBlock = scored.length
    ? `=== THE SKILL MAP (45 of the 100 points: follow it exactly) ===
The ATS reads only exact words. A job skill gets full credit only when its word is in a BULLET of my CURRENT (most recent) role. Anywhere else it gets much less: an older role 80%, a project 60%, the Skills list alone 25%. So my current role gets exactly ${CURRENT_BULLETS} bullets, one for each line below, and each bullet names the skills on its line, spelled exactly as quoted, inside a sentence about what I did with them:
${map.bullets.map((b, i) => `  Bullet ${i + 1}: ${b.join(", ")}`).join("\n")}${map.rest.length ? `\n  The role before it, in its bullets: ${map.rest.join(", ")}` : ""}
- You may move a skill to another line so each bullet reads naturally, but every skill above must end up in a current-role bullet, and no bullet may name more than 3 of them. A bullet that reads as a list of tools earns nothing.
- Keep the real work from my resume where it fits a bullet; otherwise write the bullet as work I did on that product, believable for my level there (configured, deployed, built, automated, set up). I'll learn every tool you add and prepare to talk about it before the interview, so cover every line.
- EVERY OTHER ROLE (each internship and older job) names at least 2 of the skills above in its own bullets, the ones nearest that role's work. A role that doesn't counts as irrelevant experience and costs points.
- The summary names ${top3 || "the job's top 3 skills"}. Skills lists every skill above. The flagship project uses the must-haves again.`
    : "";

  return `Act as a senior recruiter at ${company}, hiring for "${title}". You know what ${company}'s hiring managers and ATS screen for. Rewrite my resume for this job so it scores 85/100 or higher on the ATS rules below, then give me the finished LaTeX. Everything you need about me is in this message.

${NO_QUESTIONS}

Your reply has exactly these 4 steps, in order. Keep Steps 1 and 3 short: tables and bullets, no essays.

=== STEP 1 · RECRUITER SCREEN ===
- Match score of my CURRENT resume: X/100, with one line on what drives it.
- Top 5 missing keywords (the job's exact words), each with where it goes in the rewrite.
- 3 red flags a hiring manager spots in 10 seconds, and the fix for each.

=== STEP 2 · DRAFT ===
Write the new Work Experience and Projects as plain bullets, following THE SKILL MAP, THE SHAPE and THE BULLET RULES below.
- Current role: exactly ${CURRENT_BULLETS} bullets (the skill map's lines), most relevant first.
- The role before it: exactly ${PREVIOUS_BULLETS} bullets. Every older role: exactly ${OLDER_BULLETS} bullets. Each names the skill-map skills chosen for it.
- Projects: exactly 2. First, 1 NEW flagship project built for this job: it solves a real problem in ${company}'s domain or this team's work, uses the job's must-have stack end to end, and shows production habits (deployed, CI/CD, tests, monitoring). One person can build it in 1-2 weeks on free tiers and public data; never a to-do app, a clone or a tutorial project. Name it for what it does. Its link is \\href{my GitHub profile URL from ABOUT ME + "/" + repo-name}{repo-name} (the repository I'll create under that name). Then my one existing project closest to this job. The flagship gets ${FLAGSHIP_BULLETS} bullets, the existing project ${PROJECT_BULLETS}.

=== STEP 3 · AUDIT, THEN FIX ===
Check the draft the way the ATS will, and fix every miss before Step 4:
- A table with one row per bullet: role | skill-map words it names | word count | has a counting number? | opens with a past-tense verb after the bold summary?
- Then list every skill-map skill missing from a current-role bullet, every role naming fewer than 2, every role or project with the wrong number of bullets, every bullet over 16 words after its bold summary (it wraps to a second line), without a number, or naming more than 3 tools, and say how you fixed it.
- Estimated total word count of the final page (must be 450-700) and what you cut if it was over.
- New match score: X/100, scored as strictly as the ATS rules below.
- PROJECT BUILD PLAN for the flagship (I'll build and learn it before interviews): repository name; one-line pitch; stack; 4-6 features in build order with days each; the public dataset or API; free deployment; how to measure each number in its bullets; the 3 interview questions most likely about it.

=== STEP 4 · FINAL RESUME (LATEX) ===
My complete tailored resume with every fix from Step 3, as ONE ${fence}latex code block at the very end of your reply. Nothing after it. The code must start with these comment lines:
% Target: ${title} at ${company}
% Match score: <before>/100 -> <after>/100
% Experience bullets added: <one short line each: role, and what the bullet claims>
% Skills to brush up on before interviews: <comma-separated>
% Projects to build: <name, repository link, days to build>
% Numbers to confirm: <every number not taken from my resume, with its bullet in a few words, or "none">

${skillBlock}

=== THE SHAPE (one page; 450-700 words in all, over 800 loses points) ===
- \\resumeSummary: the headline is under 10 words and starts with "${title}" (or its closest honest version, e.g. seniority dropped). The summary is under 30 words (2 lines at most), active voice, and names my strongest matching result and the skills named in the skill map's note.
- Sections, titled exactly and in this order: Work Experience, Projects, Skills, Education. Nothing else: no Achievements, Awards or Certifications section.
- Work Experience: newest role first. Each role is \\resumeJob{Company}{City, Country}{Job Title}{MM/YYYY -- MM/YYYY or Present}, then \\resumeScope{the product or team and what it does, under 12 words, with NO tool or language names: the ATS reads this line as part of the job title, and a tool there can make it read as a different kind of role}, then its bullets: the current role ${CURRENT_BULLETS}, the role before it ${PREVIOUS_BULLETS}, every older role ${OLDER_BULLETS}.
- Projects: exactly 2: the flagship with ${FLAGSHIP_BULLETS} bullets, then the existing project with ${PROJECT_BULLETS} (Step 2).
- Skills: exactly 4 lines. Every skill in the skill map, in the job's exact words, most important first; then only those of my other skills that a bullet on this page uses. Spell an abbreviation out once where recruiters search both, e.g. "Amazon Web Services (AWS)".
- Education: \\resumeEducation{degree written in full with its short form, e.g. "Bachelor of Technology (B.Tech) in Computer Science and Engineering, 2026"}{University, City}, then one item: my CGPA on its own scale if it is 8.75/10 or more (3.5/4 or more). No school marks, no coursework.

=== THE BULLET RULES (the ATS scores every bullet) ===
${BULLET_RULES}
- LENGTH (overrides the word range above): all ${CURRENT_BULLETS + PREVIOUS_BULLETS + OLDER_BULLETS + FLAGSHIP_BULLETS + PROJECT_BULLETS} bullets plus Skills and Education must fit on ONE page, so every bullet fits on ONE line: a bold summary of 2-3 words, then 10-16 words (about 110 characters in all). At most 3 bullets on the page may run to a second line.
- NUMBERS: at least 2 of every 3 bullets (jobs and projects together) carry a number the ATS counts: a % ("40\\%"), a time ("300ms", "3 hours"), a multiplier ("3x"), a "+" ("20+"), any number of 10 or more, or a count followed by what it counts ("4 services", "6 REST endpoints", "3 environments"). Digits only, never words. A bare single digit, a year, or a version or product name ("React 18", "ES6", "S3", "EC2") does not count. Prefer the real metrics in my resume; otherwise a small, believable scope count of the work, listed under "Numbers to confirm". Never claim revenue or % growth that isn't in my resume.
- The text right after the bold summary starts with a past-tense action verb: Built, Designed, Developed, Implemented, Deployed, Configured, Automated, Optimized, Reduced, Integrated, Migrated, Added, Set up, Tested, Monitored, Secured, Delivered, Shipped.
- Same kind of role: my job titles stay as they are; a generic "Software Engineer" title reads as this role because the current role's bullets show the job's must-haves.

=== RULES FOR THE WHOLE RESUME ===
- Never change employers, job titles or dates: take them exactly as in "FACTS TO GET EXACTLY RIGHT" when given, otherwise as in my master resume (it wins over the base resume), written as MM/YYYY. The header keeps my email, phone and LinkedIn link.
- Every link is clickable, \\href{full https:// URL}{short text}, using only the links in the header and ABOUT ME (plus the flagship's new repository link).
- Exactly ONE page, with Skills and Education (and the CGPA line) on it: a single line spilling onto page 2 is a failed resume. If it runs long, shorten the summary and the longest bullets; never drop a bullet, never shrink the font or margins.

${LATEX_RULES}

=== PREAMBLE (copy exactly) ===
${LATEX_PREAMBLE}

=== HEADER (copy exactly, right after ${String.raw`\begin{document}`}) ===
${latexHeader(p)}

=== THE JOB ===
${facts.join("\n")}

${description}

Skills from the job that I have: ${have.join(", ") || "(see my resume)"}
Skills from the job to add (I'm learning them): ${missing.join(", ") || "none detected"}

${aboutMeBlock(p)}

${resumeBlock(track, baseResume, p.masterResume)}${factsBlock(p)}${notesBlock(p)}`;
}
