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
const BULLET_RULES = `- Every Work Experience bullet: "[Accomplishment summary]: [action] that resulted in [quantifiable outcome]", with the summary in bold. The action opens with a strong action verb in active voice (past tense, current role included). 15-35 words (one to two lines), the bold summary under 6 words. At most 3 tools in one bullet, each inside a sentence about what I did with it: a bullet that reads as a list of tools earns no credit. Never "worked on", "helped", "responsible for", "involved in", "assisted", "various", "etc.", and no "I", "my" or "we".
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
 * The master tailoring prompt. One message in; Claude works through a recruiter's process in the
 * open (score, missing keywords, red flags), first adds job-aligned bullets to every role (2-3 in
 * the current job that cover the job's must-have tools such as Nginx or AWS, 1 in the internship
 * that led to it, hands-on work of the job's kind plus cloud/Kubernetes exposure in other
 * internships, listed first in each role), then rewrites the rest for real, re-checks it the
 * way an ATS and a rushed hiring manager would, and ends with the finished LaTeX resume.
 * The app keeps only the LaTeX block when you paste the reply back.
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
  const skillLine = (s: { name: string }) => `- ${s.name}: write one of ${skillAliases(s.name).map((w) => `"${w}"`).join(", ")}`;
  const mustHaves = scored.filter((s) => s.required);
  const others = scored.filter((s) => !s.required);
  const checklist = scored.length
    ? `=== FULL-MARKS CHECKLIST (how the ATS scores this resume; hit every line) ===
1. SKILLS IN MY CURRENT ROLE (45 points, the biggest part). The ATS reads only these exact words. Each skill below gets full credit only when one of its words appears in a BULLET of my CURRENT (most recent) role; in its \\resumeScope line only, 85%. In an older role it gets 80%, in Projects or the Summary 60%, only in the Skills list 25%, and implied by another skill ("PostgreSQL" for "SQL") 60% of that. A bullet that is mostly a list of tools (4+ tools making up a third of its words, or 7+ tools) gets NO credit, so weave each tool into a sentence about what I did with it. So name EVERY skill below in a BULLET of my current role (the scope line is a backup, not the target), at most 3 per bullet ("…with Prometheus and Grafana dashboards for monitoring"), in a believable way for that product and my level. Also put each in Skills, and in a project where it fits.
Must-haves:
${mustHaves.map(skillLine).join("\n") || "- (none marked)"}
Also mentioned:
${others.map(skillLine).join("\n") || "- (none)"}
KNOCKOUTS (cap the whole score): my current role's bullets name fewer than 2 must-haves (capped at 70); a third of the must-haves missing from the page (65); most of them missing (45).
2. RELEVANT EXPERIENCE: every role, internships too, names at least 2 of the skills above (scope line or bullets), so each counts as relevant experience.
3. SAME KIND OF ROLE (10): judged from my real job titles; a generic "Software Engineer" title counts as this role when half or more of the must-haves are in that job's bullets. The summary headline starts with "${title}" (or the closest honest version of it, e.g. its seniority dropped), and the summary names the job's top 3 skills.
4. RESULTS (10): at least 2 of every 3 bullets carry a number the ATS recognises: a % ("40\\%"), a time ("300ms", "3 hours", "2 days"), a multiplier ("3x"), a "+" ("50+"), any number of 10 or more, or a count followed by what it counts ("4 services", "6 REST endpoints", "3 teams", "200 users"). Write numbers as digits ("12", never "twelve"). A bare single digit ("3 user operations"), a year, or a version or product name ("React 18", "ES6", "S3", "EC2") does NOT count. At least 6 bullets across jobs and projects. Each bullet is 8-45 words, with no "worked on", "helped", "responsible for", "involved in", "various" or "etc.", and no "I", "my" or "we".
5. STRONG VERBS: in every bullet the text right after the bold "Summary:" starts with a past-tense action verb, current role included (the ATS doesn't count "Builds"): Built, Designed, Developed, Implemented, Deployed, Configured, Automated, Optimized, Reduced, Integrated, Migrated, Added, Set up, Tested, Monitored, Secured, Delivered, Shipped.
6. ATS-READABLE (10): the header keeps my email, phone and LinkedIn link; every job has MM/YYYY dates; at least half of the skills in Skills also appear in a job or project; the section titles are exactly "Work Experience", "Projects", "Skills", "Education", in that order; between 350 and 750 words in all (over 800 loses points).
7. EDUCATION (5): the degree is written in full with its short form, e.g. "Bachelor of Technology (B.Tech) in Computer Science".
`
    : "";

  return `Act as a senior recruiter at ${company}, hiring for "${title}". You have read thousands of resumes for this exact role and you know what ${company}'s hiring managers and ATS screen for. Your goal: make me the strongest possible candidate for this job, with a final match score of 85/100 or higher. Take my resume (below) against the job description (below) through the four steps that follow, in order, and show the result of each step. Everything you need about me is in this message.

${a.category === "frontend" ? "My background is frontend, which this role centres on, and I'm actively learning the rest of the stack" : "My background is mostly frontend, and I'm actively learning the rest of this stack"}, so close the gap aggressively: the skills section includes everything the job asks for, EVERY role in my Experience is aligned to this job with new bullets (see "First" in Step 2; an Experience section that doesn't show the job's core skills is rejected at the first screen). The job's must-have tools and platforms go into my current job as work I did there, my internships show hands-on work of the kind this job does plus exposure to its cloud and infrastructure tools, and only must-haves that still have no home go into my personal projects as small additions I'll build before applying.

DO NOT ask me any questions and do not wait for input: deliver all four steps in this one reply. If something is unclear or missing, use what's given here (my resume wins over anything else) and keep going. Keep Steps 1 and 3 tight: bullets, no essays.

=== STEP 1 · RECRUITER SCREEN ===
Analyse my CURRENT resume against the job description, exactly as you would for this opening.
- Match score: X/100, with one line on what's driving it (skills, level, domain, evidence of impact).
- Top 5 missing keywords: the exact words from the job description that the ATS and you will look for, which my resume lacks or buries. For each, say in a few words where it will go in my rewrite.
- 3 red flags a hiring manager would spot in under 10 seconds. Quote the line (or name the gap) and say why it costs me the interview.

=== STEP 2 · REWRITE MY EXPERIENCE ===
FIRST, align every role in my Experience to this job. Do this before anything else in this step, and put these bullets FIRST in each role, because recruiters and the ATS read the top of each role first:
- My current (or most recent) full-time job: add 3-4 NEW bullets that show this job's most important skills and responsibilities, so that together with its other bullets they name EVERY must-have (a recruiter reads a plain "Software Engineer" title as this role only when its bullets show at least half of them), written as work that fits that company, product and my level there. They must cover the job's must-have tools and platforms, including ones not yet on my resume, as hands-on work I did on that product: e.g. the job asks for Nginx and AWS → "Reverse proxy: Configured Nginx as a reverse proxy and load balancer for 4 platform services, keeping releases at zero downtime", "Cloud deploys: Deployed and monitored 3 services on AWS with CloudWatch alarms, catching failed releases within 10 minutes". At most 3 tools per bullet. Name the tool, what I did with it and what it was for, at a scope that fits my level (set up, configured, deployed, worked with), not "led" or "architected".
- The internship that led into that job (same company, e.g. "Intern (converted to full-time)"): add 1 NEW bullet that shows this job's skills, at intern level.
- Every other internship: rewrite it as hands-on work of the kind this job does, at intern scope: e.g. for a backend role, building APIs, services and database work as a backend developer intern; for a frontend role, UI work. Add one bullet on exposure to the job's cloud, container and DevOps tools that fit that company ("Release pipeline: Gained hands-on exposure to cloud deployments on AWS and Docker while shipping 5 releases of the…"), at most 3 tools in it. Keep its real company, title and dates; the work in the bullets, not the title, shows the role.
- These bullets use the job's exact keywords, and each one carries a number per the NUMBERS rule below (usually a scope count: how many services, endpoints, environments or users the work covered). Keep them modest and believable for that role, company and seniority: they must survive an interviewer saying "tell me more about that".
- List each one under "Experience bullets added" in Step 4, and every tool they claim that isn't already on my resume or skills list under "Skills to brush up on before interviews", so I can prepare to talk about it.
Then rewrite the rest of my Experience section (and Projects) for this job. This is a real rewrite, not polishing:
- Rework every bullet. Keep one unchanged only if it already follows the bullet format below, carries a result, and matches what this job cares about. Reorder, merge, split or replace bullets so the work most relevant to "${title}" comes first in each role.
- Every bullet in the format: "[Accomplishment summary]: [action] that resulted in [quantifiable outcome]". The summary is under 6 words; the action opens with a strong verb (past tense, current role included); 15-35 words in all; at most 3 tools.
- Work all 5 missing keywords in naturally, in the job's exact wording: into my existing bullets where my work involved them, and into the new bullets above. Never stuff a bullet with a list of keywords.
- Remove all 3 red flags.
- Use everything you know about me (resume, skills list, private context) to make bullets specific: what I built, the stack, who used it, the scale, the outcome. Turn duties into achievements.
- Bridge to this role: frontend work usually includes backend-, platform- and DevOps-adjacent pieces (API design and integration, auth, caching, performance, testing, CI/CD, deployments, monitoring, data handling). Surface every such piece of my real work and describe it in this job's language, so my experience reads as directly relevant.
- PROJECTS THAT GET THE CALL. For a candidate at my level, Projects is where a recruiter decides "this person can already do our work", so they must look built for THIS job. Design 1-2 NEW flagship projects for it, then keep at most 1 of my existing projects (the one closest to this job); 2-3 projects in all, flagships first. Drop any project this job doesn't care about. A flagship project:
  (a) solves a real problem in ${company}'s domain or this team's work (for a card or payments company, e.g. a real-time transaction fraud-scoring API; for an analytics team, a forecasting dashboard on a public dataset), so it reads as a small version of the job itself;
  (b) uses the job's must-have stack end to end, above all the must-haves my jobs don't show;
  (c) shows the production habits recruiters look for: deployed with a live link, a CI/CD pipeline, tests, logging or monitoring, and a README with an architecture diagram;
  (d) has results I can measure once it's built: throughput or latency from a load test, model accuracy or AUC on a public dataset, records processed, a Lighthouse score;
  (e) is something I can build alone in 1-2 weeks of evenings, on free tiers and public datasets or APIs. Never a to-do app, a clone, a calculator or a tutorial project.
  Give it a name that says what it does ("FraudShield: Real-Time Transaction Risk Scoring API"). Its link is \\href{my GitHub profile URL from ABOUT ME + "/" + repo-name}{repo-name}, the repository I'll create under exactly that name (no GitHub link given: link the name to my LinkedIn). 2-3 bullets each, under the same bullet rules as my jobs: what I built, how (architecture and stack), and the measured result. Numbers in these bullets are targets I'll measure when I build it: realistic for one person's project, each listed under "Numbers to confirm".
- Must-haves that still have no home after the new Experience bullets go into a flagship project, never into Experience.
- NUMBERS IN EVERY BULLET: at least 2 of every 3 bullets (Experience and Projects together) carry a number, and recruiters and the ATS skip bullets without one. In this order of preference: (1) a real metric from my resume or private context (%, latency, users, time saved); (2) a scope count of the real work: how many services, endpoints, screens, components, pipelines, environments, integrations, tests, teams or users it covered ("across 12 REST endpoints", "for 3 environments", "used by 40+ internal users"); (3) a before/after on time or effort ("cut release time from 2 days to 3 hours"). Scope counts and before/after figures that are not in my resume must be small, conservative and plausible for that company and my level, and each goes on the "Numbers to confirm" line in Step 4 so I can check it before applying. Never claim a big performance metric (revenue, % growth, latency cut) that isn't in my resume.
- EVERY skill the job names, must-have or nice-to-have (monitoring, testing, CI/CD, cloud, data tools…), appears in at least one Experience or Project bullet, not only in Skills: a skill that is only listed counts for little.
- Every bullet's action opens with a strong verb right after the bold summary (Built, Designed, Implemented, Deployed, Automated, Optimized, Reduced, Integrated, Migrated…). Avoid weak openers like "Worked on", "Helped", "Responsible for".
Show the rewritten Experience and Projects as plain bullets under each role.

=== STEP 3 · THE 10-SECOND SCAN ===
Now act as two readers at once: the ATS filter, and a hiring manager reading 200 resumes in one sitting. Scan my NEW resume top to bottom.
- Name each section or line that would get filtered out or skipped, and why (one line each).
- Rewrite each of them so it stops the scroll: the result in the first few words, the strongest and most relevant item first, nothing a skimmer would pass over.
- Go through the FULL-MARKS CHECKLIST line by line and fix every miss now: any skill from it not named in a bullet of my current role, any role naming fewer than 2 of them, bullets without a recognisable number (fewer than 2 of every 3), bullets whose action doesn't open with a strong verb, the headline, section titles, word count and degree.
- Then check EVERY bullet on its own: 15-35 words, at most 3 tools, a strong past-tense verb right after the bold summary, a number in digits, none of the banned words. Fix each one that fails.
- Check Skills: every tool listed there appears in a job or project bullet, or the job asks for it. Drop the rest.
- New match score: X/100, and what changed. Score it honestly, as the ATS and this hiring manager would.
- If it's still below 85: say exactly what's holding it back and what would close the gap.
- PROJECT BUILD PLAN, for each new flagship project (I'll build and learn it before the interview, so every line on the resume is true and I can talk about it): the repository name; a one-line pitch; the stack; the 4-6 features to build in order, simplest working version first, with days for each; the public dataset or API it uses; how to deploy it for free; how to measure each number in its bullets; what I'll learn; and the 3 questions an interviewer is most likely to ask about it, with what a strong answer covers.

=== STEP 4 · FINAL RESUME (LATEX) ===
Put everything together: my complete tailored resume, with every fix from Steps 2 and 3, as ONE ${fence}latex code block at the very end of your reply. Nothing after it. The code must start with these comment lines:
% Target: ${title} at ${company}
% Match score: <before>/100 -> <after>/100
% Keywords added: <comma-separated>
% Experience bullets added: <one short line each: role, and what the bullet claims>
% Skills to brush up on before interviews: <comma-separated, or "none">
% Projects to build: <one line each: name, repository link, days to build>
% Numbers to confirm: <every number not taken from my resume, with its bullet in a few words, or "none">

${checklist}
=== RULES FOR THE WHOLE RESUME ===
- Never invent employers, titles, dates or performance metrics; numbers not from my resume are only the small, conservative scope counts the NUMBERS rule allows, each listed under "Numbers to confirm". Experience may gain the new, job-aligned bullets described in Step 2 (3-4 in my current job covering the job's must-have tools, 1 in the internship that led to it, hands-on work of this job's kind plus cloud and infrastructure exposure in other internships), and nothing beyond that; must-haves that still have no home appear in Skills and in the flagship projects from the PROJECT BUILD PLAN.
- Skills: every skill, tool and technology the job asks for, in the job's exact wording and spelling, most important first. That includes skills not yet in my background (listed below as "to add"): I'm picking them up, so they go in Skills (and the Summary if central to the role), into the new Experience bullets where they fit that role, and otherwise into my projects as above. Then only those of my other skills that a bullet on this page uses: a long list of tools nothing on the page backs up reads as padding to a recruiter and loses points.
- Summary: a headline and summary (see FORMAT) that position me for this exact role at ${company} (for example, a strong frontend engineer with hands-on skills across the rest of this stack), answering why I fit this job: my strongest matching result and the job's core technologies.
- Show ownership, bias for action and delivering results through real examples, without buzzwords.
${formatRules()}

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
