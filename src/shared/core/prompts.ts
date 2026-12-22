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
 * Everything I've written about my own work. The base resume for this role type is the starting
 * draft; the master resume goes along with it, because it holds work the base resume cut.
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

/** Which of the job's skills I can honestly claim (on either resume or in my skills list). */
function skillCoverage(p: Profile, a: Analysis, baseResume = "") {
  const mine = new Set(
    [...canonicalize(Object.values(p.skills).flat()), ...extractSkills(`${p.masterResume}\n${baseResume}`)].map((s) => s.toLowerCase()),
  );
  return {
    have: a.skills.filter((s) => mine.has(s.toLowerCase())),
    missing: a.skills.filter((s) => !mine.has(s.toLowerCase())),
  };
}

// ---------- Prompts ----------

export function buildJobPrompt(
  mode: PromptMode,
  args: { job: JobInput; analysis: Analysis; track: Track; baseResume: string; profile: Profile },
): string {
  const { job, analysis: a, track, baseResume, profile } = args;
  const role = TRACK_TITLE[track];
  const first = askForDescription(job);
  const context = `${jobBlock(job, a)}\n\n${resumeBlock(track, baseResume, profile.masterResume)}${factsBlock(profile)}`;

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
1. Work out what recruiters shortlist ${role}s in India for right now: the skills, duties and results that most ${role} job descriptions ask for, ranked.
2. Screen my resume against that list and find every red flag: missing or buried ${role} skills, vague bullets with no measurable result, weak verbs, irrelevant or outdated content, anything that wastes space, anything an ATS would misread.
3. Fix every red flag in the rewrite. Lead with the skills, experience and projects of mine that match the top of the list, and cut or shorten the rest.

=== CONTENT RULES ===
${BULLET_RULES}
- Skills: everything I have that ${role} job descriptions in India commonly ask for, using the standard spelling recruiters search for, most important first.
${EVIDENCE_RULE}
- Never invent employers, titles, dates, numbers, tools or work.
- Summary: a headline for ${role} roles and a summary that names my strongest result (see FORMAT).
- Show ownership, bias for action and delivering results through real examples, without buzzwords.
${formatRules()}

${LATEX_RULES}

=== OUTPUT FORMAT ===
Reply with ONE ${fence}latex code block and nothing else: no text before or after it. The code must start with these comment lines:
% Target: ${role} (base resume)
% ${role} keywords covered: <comma-separated>
% Red flags fixed: <one short line each, at most 5 lines>
% Prepare to explain: <anything you worked out from my resume rather than read in it, or "none">

=== PREAMBLE (copy exactly) ===
${LATEX_PREAMBLE}

=== HEADER (copy exactly, right after ${String.raw`\begin{document}`}) ===
${latexHeader(profile)}

${aboutMeBlock(profile)}

${resumeBlock(track, "", profile.masterResume)}${factsBlock(profile)}`;
}

/** How every bullet is written (Tech Interview Handbook). */
const BULLET_RULES = `- Every Work Experience bullet: "[Accomplishment summary]: [action] that resulted in [quantifiable outcome]", with the summary in bold. The action opens with a strong action verb in active voice (past tense, current role included). One to two lines each.
- Most bullets carry a number. Use the metrics in my resume (%, users, latency, time saved) first; otherwise a scope count my resume states or that you can count from what it lists (services, endpoints, screens, pipelines, users or teams). Never invent a performance metric (revenue, % growth, latency cut). Where no honest number exists, state a concrete, verifiable outcome instead.`;

/** What may be written beyond the resume's literal words: only what the stated work couldn't have happened without. */
const EVIDENCE_RULE = `- Read my resume for everything it proves, not only its literal words. The test: could I have done the stated work WITHOUT this? If not, it's mine to claim ("built React dashboards on live data" proves components, state, and calling and rendering API data). If it's only common for people in that job ("frontend engineers often touch CI/CD"), it isn't proof, so leave it out.`;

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
- PROJECT-LED resume (when the role's main skills are in my projects more than in my jobs): the headline still starts with the target role, and the summary names those skills and the strongest project in its first sentence. Give years of experience as software engineering, not as years in the target role. My current role gets 2-3 bullets and earlier ones 1-2, chosen for what carries over to the target role, so Projects starts in the top half of the page. The best 2-3 projects get 3-5 bullets each. These counts replace the usual ones, and the projects name the must-have skills in place of my current role.
- Projects: at least 2. Each is \resumeProject{\href{GitHub or live URL}{\textbf{Project Name}}}{the main technologies}, then 1-3 bullets on what I built, my role, the scope and its usage or impact.
- Skills: one line per category (Languages, Frameworks, Databases, Cloud \& DevOps, Tools...), as "\textbf{Category}: skill $|$ skill $|$ skill". Spell an abbreviation out once next to its short form where recruiters search both, e.g. "Amazon Web Services (AWS)", "Google Cloud Platform (GCP)".
- Keywords (the handbook's rule): every key skill in Skills is repeated naturally where I used it, in a Work Experience scope line or bullet, a project, or Education, in the job description's exact wording. A skill that is only in the Skills list gets little credit from an ATS or a recruiter, and a job whose lines don't name the job's skills doesn't count as relevant experience. My current role must name at least 3 of the job's must-have skills that I used there (for a base resume: the skills job descriptions for this role ask for most). Never keyword-stuff, i.e. never a bullet that is only a list of tools.
- Education: \resumeEducation{Degree, graduation year (or "Expected YYYY")}{University, City}, then a short list: "GPA: X.XX / 4.0" (or my CGPA on its own scale) ONLY if it is above 3.50/4.00, above 4.3/5, or 8.75/10 or more, otherwise leave it out; then honours and key achievements (leadership, societies, awards) if any. Add one line, "Relevant coursework: ...", only when my resume lists courses that match this job's requirements. Drop school marks.
- Optional last section, only with items relevant to this kind of job (my 2-4 strongest): titled "Awards and Accolades", "Certifications" or "Awards, Accolades and Certifications". Each is \resumeAward{Year}{Quantified result, e.g. Best Product out of 50 teams}{Competition or award name}. Leave the section out if there's nothing relevant.
- Every title, company and date exactly as in "FACTS TO GET EXACTLY RIGHT" when that's given (it overrides the resume text), otherwise as in my resume, written as MM/YYYY.
- Every link is clickable: LinkedIn, GitHub, portfolio, project, demo and certificate links all as \href{full https:// URL}{short text}. Never a bare URL, never a link left as plain text. Use the exact links from the header and ABOUT ME; never invent one.`.trim();
}

const NO_QUESTIONS = `DO NOT ask me any questions and do not wait for input. Make every decision yourself and deliver the finished resume in this one reply. If something is unclear, missing or contradictory (a number, a title, a date, a city), use the information given here (FACTS TO GET EXACTLY RIGHT wins if it's there, then my resume) and keep going.`;

// String.raw: LaTeX backslashes (\begin, \textbf) must reach Claude as written.
const LATEX_RULES = String.raw`=== LATEX RULES ===
- Copy the preamble below exactly, then \begin{document}, then the header below exactly (it has my real links), then \resumeSummary, then the sections, then \end{document}.
- Use only the commands the preamble defines (\resumeSummary, \resumeJob, \resumeScope, \resumeEducation, \resumeProject, \resumeAward, \resumeItem and the list start/end commands). No extra packages, fonts, font-size commands, icons, images, columns, colours, headers or footers.
- Skills: \begin{itemize}[leftmargin=0in, label={}, itemsep=0pt, topsep=0pt, parsep=0pt] \item{\textbf{Languages}: TypeScript $|$ JavaScript} \item{\textbf{Frameworks}: React $|$ ...} \end{itemize}
- Work Experience: \resumeSubHeadingListStart \resumeJob{...}{...}{...}{...} \resumeScope{...} \resumeItemListStart \resumeItem{\textbf{Summary}: action that resulted in outcome} \resumeItemListEnd \resumeSubHeadingListEnd. Education, Projects and awards use the same lists.
- Escape special characters in text: \& \% \$ \# \_ (e.g. "62\%", "R\&D").
- It must compile with pdflatex on Overleaf without errors.`;

/**
 * The master tailoring prompt: one message in, one finished LaTeX resume out. Claude ranks what this
 * recruiter shortlists on, rebuilds my resume around it and checks it as an ATS and a rushed hiring
 * manager would, all silently. Job skills nothing here supports are named in a comment line only.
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
1. SKILLS IN MY CURRENT ROLE (45 points, the biggest part). The ATS reads only these exact words. A skill gets full credit when one of its words appears in my CURRENT (most recent) role: its \\resumeScope line or its bullets. In an older role it gets 90%, in Projects or the Summary 80%, only in the Skills list 45%, and implied by another skill ("PostgreSQL" for "SQL") less. So name every skill below that I have evidence of using in my current role there, must-haves in bullets and the rest at least in the scope line; put the others where I did use them. In a PROJECT-LED resume, my projects carry the must-haves: name every one I used there in a project bullet, and don't move it into a job I didn't use it in. Leave out a skill nothing in this message shows I have: name it in the "Gaps to close" comment instead.
Must-haves:
${mustHaves.map(skillLine).join("\n") || "- (none marked)"}
Also mentioned:
${others.map(skillLine).join("\n") || "- (none)"}
2. RELEVANT EXPERIENCE: every role, internships too, names at least 2 of the skills above that I used or came across there (scope line or bullets), so each counts as relevant experience.
3. SAME KIND OF ROLE (10): the summary headline starts with "${title}" (or the closest honest version of it, e.g. its seniority dropped), and the summary names the job's top skills that I have.
4. RESULTS (10): at least 2 of every 3 bullets carry a number the ATS recognises: a % ("40\\%"), a time ("300ms", "3 hours", "2 days"), a multiplier ("3x"), a "+" ("50+"), any number of 10 or more, or a count followed by what it counts ("4 services", "6 REST endpoints", "3 teams", "200 users"). A bare single digit ("3 user operations") does NOT count.
5. STRONG VERBS: in every bullet the text right after the bold "Summary:" starts with a past-tense action verb, current role included (the ATS doesn't count "Builds"): Built, Designed, Developed, Implemented, Deployed, Configured, Automated, Optimized, Reduced, Integrated, Migrated, Added, Set up, Tested, Monitored, Secured, Delivered, Shipped.
6. ATS-READABLE (10): the header keeps my email and phone; the section titles are exactly "Work Experience", "Projects", "Skills", "Education", in that order; between 350 and 750 words in all.
7. EDUCATION (5): the degree is written in full with its short form, e.g. "Bachelor of Technology (B.Tech) in Computer Science".
`
    : "";

  return `Act as a senior recruiter at ${company}, hiring for "${title}". You decide who gets shortlisted. Write the resume that gets me shortlisted for this job, as a complete one-page LaTeX document. Everything you need is in this message.

${NO_QUESTIONS}

=== HOW TO WRITE IT (silently; don't show any of this) ===
1. Read the job description first. Rank the 5-8 things that decide who gets a call: what's in the title, listed first, repeated or marked required. Picture the top third of the ideal resume for this job. That's the target.
2. My resume is raw material, not a template, and my job history is not the limit. For each criterion, take the strongest proof from ANYWHERE in this message: jobs, internships, projects, my skills list, education and coursework, certifications, hackathons, awards, open source. However small or differently named, it counts. If you can open links, read my GitHub repos too: code I wrote there is proof.
3. Rebuild it around the criteria. The best matches get the first and the most bullets, wherever they come from; whatever this job doesn't care about is cut or shortened. If my projects match the must-haves better than my jobs do, make it PROJECT-LED (see FORMAT). A must-have that is only in my skills list goes in Skills, and in the Summary if it's a top criterion. Cover at least 80% of the job's requirements; if the draft is lower, search everything again before settling, then report the real number.
4. Use the job's exact words for my work: its name for something I did under another name ("CI/CD" for a build pipeline I maintained), its nouns, its way of describing the duties. Where I used a different tool for the same kind of work, name my tool plus the job's word for that work ("CI/CD pipelines with GitHub Actions").
5. Sell every job by what carries over to this one: the parts nearest to it (APIs, data, deployments, testing, performance, reliability, working with other teams) first, the rest last or gone. Write projects like production work: the problem, the architecture, how it's deployed, tested, automated and secured, and the result.
6. Rewrite every bullet from scratch: strongest result first, specific, confident, never "Worked on", "Helped" or "Responsible for".
7. Scan the draft like a hiring manager with 200 resumes and 10 seconds each, then like the ATS. The top criteria I match must be obvious in the top third. Rewrite every line a skimmer would pass over, and fix every miss on the checklist (if there is one).

=== OUTPUT FORMAT ===
Reply with ONE ${fence}latex code block and nothing else: no text before or after it. The code must start with these comment lines:
% Target: ${title} at ${company}
% Match score: <my current resume>/100 -> <this one>/100
% Keywords added: <comma-separated>
% Prepare to explain: <anything you worked out from my resume rather than read in it first, then the tools and bullets an interviewer is most likely to dig into>
% Requirement coverage: <X of Y (Z%)>
% Gaps to close: <must-haves with no evidence, or "none">
% Project to build: <one weekend project that would cover most of those gaps: name, stack, what it does, or "none">
% Numbers to add: <bullets that would be stronger with a number, and what to count, or "none">

${checklist}
=== RULES FOR THE WHOLE RESUME ===
${BULLET_RULES}
${EVIDENCE_RULE}
- Everything on the page is true and I can explain it: never invent employers, titles, dates, numbers, tools or work.
- Skills: every skill, tool and technology this job asks for that I have, in the job's exact wording and spelling, most important first, then my other relevant skills.
- Summary: a headline and summary (see FORMAT) that position me for this exact role at ${company}, answering the top shortlist criteria I match: my strongest matching result and the job's core technologies I have.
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
Skills from the job that a simple word search didn't find (check my resume, projects and skills yourself: "wrote the Dockerfile" is evidence of Docker): ${missing.join(", ") || "none detected"}

${aboutMeBlock(p)}

${resumeBlock(track, baseResume, p.masterResume)}${factsBlock(p)}`;
}