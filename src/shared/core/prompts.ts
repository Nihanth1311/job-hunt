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
 * uploaded PDF's text included), else your master resume.
 */
function resumeBlock(track: Track, baseResume: string, masterResume: string): string {
  if (baseResume.trim()) return `=== MY ${TRACK_LABEL[track].toUpperCase()} BASE RESUME (start from this one) ===\n${baseResume.trim()}`;
  if (masterResume.trim()) return `=== MY RESUME (complete and up to date) ===\n${masterResume.trim()}`;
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
    [...canonicalize(Object.values(p.skills).flat()), ...extractSkills(`${p.masterResume}\n${baseResume}\n${p.claudeNotes}\n${p.workNotes ?? ""}`)].map((s) => s.toLowerCase()),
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

/** What I really did in each role, in rough notes: Claude turns these into bullets. */
function workBlock(p: Profile): string {
  return p.workNotes?.trim()
    ? `\n\n=== WHAT I ACTUALLY DID IN EACH ROLE (rough notes; the best source for Experience bullets) ===\n${p.workNotes.trim()}`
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
  const context = `${jobBlock(job, a)}\n\n${resumeBlock(track, baseResume, profile.masterResume)}${factsBlock(profile)}${workBlock(profile)}${notesBlock(profile)}`;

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
${formatRules(profile)}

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

${resumeBlock(track, "", profile.masterResume)}${factsBlock(profile)}${workBlock(profile)}${notesBlock(profile)}`;
}

/** How every bullet is written (Tech Interview Handbook). */
const BULLET_RULES = `- Every Work Experience bullet: "[Accomplishment summary]: [action] that resulted in [quantifiable outcome]", with the summary in bold. The action opens with a strong action verb in active voice (past tense, current role included). One to two lines each.
- Most bullets carry a number. Use the metrics in my resume (%, users, latency, time saved) first; otherwise a scope count of the real work (how many services, endpoints, screens, pipelines, users or teams it covered). Never invent a performance metric (revenue, % growth, latency cut). Where no honest number exists, state a concrete, verifiable outcome instead.`;

/**
 * Length, sections, order, dates and links: the same for every resume Claude writes. The format is
 * the Tech Interview Handbook's (techinterviewhandbook.org/resume). Education moves above Work
 * Experience for someone under 3 years in, as the handbook says.
 */
function formatRules(p: Profile): string {
  const early = p.yearsExperience < 3;
  const order = early
    ? "Skills, Education, Work Experience, Projects, then the optional awards section"
    : "Skills, Work Experience, Education, Projects, then the optional awards section";
  return String.raw`
=== FORMAT (Tech Interview Handbook; follow it exactly) ===
- Exactly ONE page, never more. Keep it compact: tight wording, no empty lines, no filler. Less is more: a few strong achievements beat many average ones. If it would spill onto a second page, cut the least relevant bullets; never shrink the font or margins.
- Top: my name, then my contact line (the header below, copied exactly). No photo, no objective, no page header or footer.
- Right under it, the summary with no section title: \resumeSummary{headline}{summary}. The headline is under 10 words and starts with the role, e.g. "Frontend Engineer with 2 years building React apps at scale". The summary is under 50 words, active voice, and says why I fit: my strongest selling points for this kind of role, condensed.
- Then these \section titles, worded exactly like this, in this order: ${order}. ${early ? "Education goes before Work Experience because I have under 3 years of experience." : ""}
- Section titles are plain words: no symbols, icons or decorations.
- Skills: one line per category (Languages, Frameworks, Databases, Cloud \& DevOps, Tools...), as "\textbf{Category}: skill $|$ skill $|$ skill". Spell an abbreviation out once next to its short form where recruiters search both, e.g. "Amazon Web Services (AWS)", "Google Cloud Platform (GCP)".
- Keywords (the handbook's rule): every key skill in Skills is repeated naturally where I used it, in a Work Experience scope line or bullet, a project, or Education, in the job description's exact wording. A skill that is only in the Skills list gets little credit from an ATS or a recruiter, and a job whose lines don't name the job's skills doesn't count as relevant experience. My current role must name at least 3 of the job's must-have skills that I used there (for a base resume: the skills job descriptions for this role ask for most). Never keyword-stuff, i.e. never a bullet that is only a list of tools.
- Work Experience: newest role first. Each role is \resumeJob{Company}{City, Country}{Job Title}{MM/YYYY -- MM/YYYY} (or "MM/YYYY -- Present"), then \resumeScope{one short line: the product or team, and the stack I used there, naming the job's must-have skills that role used, in the job's exact words}, then its bullets: 4-6 for my current role, 2-4 for earlier ones.
- Education: \resumeEducation{Degree, graduation year (or "Expected YYYY")}{University, City}, then a short list: "GPA: X.XX / 4.0" (or my CGPA on its own scale) ONLY if it is above 3.50/4.00, above 4.3/5, or 8.75/10 or more, otherwise leave it out; then honours and key achievements (leadership, societies, awards) if any. Drop school marks and coursework.
- Projects: at least 2. Each is \resumeProject{\href{GitHub or live URL}{\textbf{Project Name}}}{the main technologies}, then 1-3 bullets on what I built, my role, the scope and its usage or impact.
- Optional last section, only with items relevant to this kind of job (my 2-4 strongest): titled "Awards and Accolades", "Certifications" or "Awards, Accolades and Certifications". Each is \resumeAward{Year}{Quantified result, e.g. Best Product out of 50 teams}{Competition or award name}. Leave the section out if there's nothing relevant.
- Every title, company and date exactly as in "FACTS TO GET EXACTLY RIGHT" when that's given (it overrides the resume text), otherwise as in my resume, written as MM/YYYY.
- Every link is clickable: LinkedIn, GitHub, portfolio, project, demo and certificate links all as \href{full https:// URL}{short text}. Never a bare URL, never a link left as plain text. Use the exact links from the header and ABOUT ME; never invent one.`.trim();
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
 * open (score, missing keywords, red flags), rewrites every role so the real work closest to this
 * job leads it, re-checks it the way an ATS and a rushed hiring manager would, and ends with the
 * finished LaTeX resume. Experience is written from evidence (resume, work notes, skills); a job
 * skill with no evidence is reported as a gap with a way to earn it, never written as work done.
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
1. SKILLS IN MY CURRENT ROLE (45 points, the biggest part). The ATS reads only these exact words. A skill gets full credit when one of its words appears in my CURRENT (most recent) role: its \\resumeScope line or its bullets. In an older role it gets 90%, in Projects or the Summary 80%, only in the Skills list 45%, and implied by another skill ("PostgreSQL" for "SQL") less. So name every skill below that I have evidence of using in my current role there, must-haves in bullets and the rest at least in the scope line; put the others where I did use them. Leave out a skill I have no evidence for: it goes under GAPS TO CLOSE instead.
Must-haves:
${mustHaves.map(skillLine).join("\n") || "- (none marked)"}
Also mentioned:
${others.map(skillLine).join("\n") || "- (none)"}
2. RELEVANT EXPERIENCE: every role, internships too, names at least 2 of the skills above that I used or came across there (scope line or bullets), so each counts as relevant experience.
3. SAME KIND OF ROLE (10): the summary headline starts with "${title}" (or the closest honest version of it, e.g. its seniority dropped), and the summary names the job's top skills that I have.
4. RESULTS (10): at least 2 of every 3 bullets carry a number the ATS recognises: a % ("40\\%"), a time ("300ms", "3 hours", "2 days"), a multiplier ("3x"), a "+" ("50+"), any number of 10 or more, or a count followed by what it counts ("4 services", "6 REST endpoints", "3 teams", "200 users"). A bare single digit ("3 user operations") does NOT count.
5. STRONG VERBS: in every bullet the text right after the bold "Summary:" starts with a past-tense action verb, current role included (the ATS doesn't count "Builds"): Built, Designed, Developed, Implemented, Deployed, Configured, Automated, Optimized, Reduced, Integrated, Migrated, Added, Set up, Tested, Monitored, Secured, Delivered, Shipped.
6. ATS-READABLE (10): the header keeps my email and phone; the section titles are exactly "Skills", "Education", "Work Experience", "Projects"; between 350 and 750 words in all.
7. EDUCATION (5): the degree is written in full with its short form, e.g. "Bachelor of Technology (B.Tech) in Computer Science".
`
    : "";

  return `Act as a senior recruiter at ${company}, hiring for "${title}". You have read thousands of resumes for this exact role and you know what ${company}'s hiring managers and ATS screen for. Your goal: make me the strongest candidate my real work supports: every true thing that helps me get this interview is on the page, near the top, in this job's language. Take my resume (below) against the job description (below) through the four steps that follow, in order, and show the result of each step. Everything you need about me is in this message.

Most resumes undersell real work. Close the gap to this job that way: dig out everything I did that this job cares about, however small, and present it with confidence. Don't close it by claiming work I didn't do: it falls apart at "walk me through how you did that", and at reference checks.

DO NOT ask me any questions and do not wait for input: deliver all four steps in this one reply. If something is unclear or missing, use what's given here (my resume wins over anything else) and keep going. Keep Steps 1 and 3 tight: bullets, no essays.

=== STEP 1 · RECRUITER SCREEN ===
Analyse my CURRENT resume against the job description, exactly as you would for this opening.
- Match score: X/100, with one line on what's driving it (skills, level, domain, evidence of impact).
- Top 5 missing keywords: the exact words from the job description that the ATS and you will look for, which my resume lacks or buries. For each, say in a few words where it will go in my rewrite.
- 3 red flags a hiring manager would spot in under 10 seconds. Quote the line (or name the gap) and say why it costs me the interview.

=== STEP 2 · REWRITE MY EXPERIENCE ===
FIRST, find the evidence. Go through my work notes, resume, skills and private context, and list for yourself every piece of work that touches this job's skills. Then write each role so the pieces closest to this job come first, because recruiters and the ATS read the top of each role first:
- My current (or most recent) full-time job is the proof section. For each must-have skill I used there, write a bullet that proves it: what I built or changed, how I used that tool, and what came of it. Small work counts: if I fixed a pipeline, edited a Dockerfile, deployed a release or debugged an environment, that is a real DevOps bullet, so give it one, at its true size ("Configured", "Updated", "Deployed", "Debugged"; not "Led" or "Architected").
- The internship that led into that job (same company): show my range. Cover frontend, backend and DevOps, each where I did some, with the side this job wants first.
- Every other internship: keep it at surface level. Short bullets on what I built or gained exposure to, choosing the parts nearest this job ("Gained exposure to REST API design while…").
- The \\resumeScope line names the product's real stack, using this job's words where they match. It may name tools the team ran the product on that my notes mention, worded as the product's stack, not as my work.
- Same work, best framing: use this job's exact term for something I did under another name (e.g. "CI/CD" for a build pipeline I maintained).
- A must-have with no evidence anywhere stays out of Experience, Skills and the Summary. It goes under GAPS TO CLOSE in Step 3.
Then rewrite the rest of my Experience section (and Projects) for this job. This is a real rewrite, not polishing:
- Rework every bullet. Keep one unchanged only if it already follows the bullet format below, carries a result, and matches what this job cares about. Reorder, merge, split or replace bullets so the work most relevant to "${title}" comes first in each role.
- Every bullet in the format: "[Accomplishment summary]: [action] that resulted in [quantifiable outcome]". The action opens with a strong verb (past tense, current role included), one to two lines each.
- Work in each missing keyword that my work involved, in the job's exact wording. Never stuff a bullet with a list of keywords.
- Remove all 3 red flags.
- Use everything you know about me (resume, skills list, private context) to make bullets specific: what I built, the stack, who used it, the scale, the outcome. Turn duties into achievements.
- Bridge to this role: frontend work usually includes backend-, platform- and DevOps-adjacent pieces (API design and integration, auth, caching, performance, testing, CI/CD, deployments, monitoring, data handling). Surface every such piece of my real work and describe it in this job's language, so my experience reads as directly relevant.
- Use my projects (resume and private context) to show the job's skills I've used outside work. Lead each project with the skills this job wants most.
- NUMBERS: aim for 2 of every 3 bullets (Experience and Projects together) to carry a number, because recruiters skip bullets without one. Use, in this order: (1) a metric from my notes or resume (%, latency, users, time saved); (2) a count my notes or resume give or that follows directly from them (screens, endpoints, services, environments, teams). An estimate I marked as one ("about 10") is fine, as "10+" or "about 10". Where there is no number, state a concrete, checkable outcome and list the bullet under "Numbers to add", saying what to count. Never make a number up.
- Every skill the job names that I've used appears in at least one Experience or Project bullet, not only in Skills: a skill that is only listed counts for little.
- Every bullet's action opens with a strong verb right after the bold summary (Built, Designed, Implemented, Deployed, Automated, Optimized, Reduced, Integrated, Migrated…). Avoid weak openers like "Worked on", "Helped", "Responsible for".
Show the rewritten Experience and Projects as plain bullets under each role.

=== STEP 3 · THE 10-SECOND SCAN ===
Now act as two readers at once: the ATS filter, and a hiring manager reading 200 resumes in one sitting. Scan my NEW resume top to bottom.
- Name each section or line that would get filtered out or skipped, and why (one line each).
- Rewrite each of them so it stops the scroll: the result in the first few words, the strongest and most relevant item first, nothing a skimmer would pass over.
- Go through the FULL-MARKS CHECKLIST line by line and fix every miss now: any skill I used in my current role but didn't name there, any role naming fewer than 2 of them, bullets without a recognisable number (fewer than 2 of every 3), bullets whose action doesn't open with a strong verb, the headline, section titles, word count and degree.
- New match score: X/100, and what changed. Score it honestly, as the ATS and this hiring manager would.
- What's holding the score back, in one or two lines.
- GAPS TO CLOSE: each must-have I have no evidence for. For each: (a) one question that might bring back real work I forgot to mention ("Did you ever change a deployment config or read logs in AWS?"), and (b) the smallest real way to earn it: a task to ask for at my current job, or an addition to one of my projects, with steps and rough time. Once it's done I'll add it to my notes and run this again.

=== STEP 4 · FINAL RESUME (LATEX) ===
Put everything together: my complete tailored resume, with every fix from Steps 2 and 3, as ONE ${fence}latex code block at the very end of your reply. Nothing after it. The code must start with these comment lines:
% Target: ${title} at ${company}
% Match score: <before>/100 -> <after>/100
% Keywords added: <comma-separated>
% Prepare to explain: <the tools and bullets an interviewer is most likely to dig into>
% Gaps to close: <must-haves with no evidence, or "none">
% Numbers to add: <bullets that would be stronger with a number, and what to count, or "none">

${checklist}
=== RULES FOR THE WHOLE RESUME ===
- Everything on the page is true and I can explain it: never invent employers, titles, dates, numbers, tools or work.
- Skills: every skill, tool and technology this job asks for that I have, in the job's exact wording and spelling, most important first, then my other relevant skills.
- Summary: a headline and summary (see FORMAT) that position me for this exact role at ${company}, answering why I fit this job: my strongest matching result and the job's core technologies I've used.
- Show ownership, bias for action and delivering results through real examples, without buzzwords.
${formatRules(p)}

${LATEX_RULES}

=== PREAMBLE (copy exactly) ===
${LATEX_PREAMBLE}

=== HEADER (copy exactly, right after ${String.raw`\begin{document}`}) ===
${latexHeader(p)}

=== THE JOB ===
${facts.join("\n")}

${description}

Skills from the job that I have: ${have.join(", ") || "(see my resume)"}
Skills from the job that a simple word search didn't find (check my notes yourself: "updated the Dockerfile" is evidence of Docker): ${missing.join(", ") || "none detected"}

${aboutMeBlock(p)}

${resumeBlock(track, baseResume, p.masterResume)}${factsBlock(p)}${workBlock(p)}${notesBlock(p)}`;
}
