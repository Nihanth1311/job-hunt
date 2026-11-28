import type { Profile } from "../types";

// The LaTeX resume Claude fills in. Fixed here (not left to Claude) so every tailored resume
// compiles the same way, in the Tech Interview Handbook's format.

/** Escape text for LaTeX body text. */
export function texEscape(s: string): string {
  return s
    .replace(/\\/g, "\\textbackslash{}")
    .replace(/([&%$#_{}])/g, "\\$1")
    .replace(/~/g, "\\textasciitilde{}")
    .replace(/\^/g, "\\textasciicircum{}");
}

export interface ProfileLinks {
  linkedin: string | null;
  github: string | null;
  other: string[];
}

const LINKEDIN = /(?:https?:\/\/)?(?:[a-z]{2,3}\.)?linkedin\.com\/in\/[A-Za-z0-9_%-]+/i;
const GITHUB = /(?:https?:\/\/)?(?:www\.)?github\.com\/(?!features|about|pricing)[A-Za-z0-9-]+/i;

const https = (u: string) => (/^https?:\/\//i.test(u) ? u.replace(/^http:/i, "https:") : `https://${u}`).replace(/\/$/, "");

/** LinkedIn / GitHub URLs from the Profile links, falling back to ones written in the resume. */
export function profileLinks(p: Profile): ProfileLinks {
  const lines = p.links.split(/\s+/).map((l) => l.trim()).filter(Boolean);
  const find = (re: RegExp) => {
    const hit = lines.map((l) => l.match(re)?.[0]).find(Boolean) ?? p.masterResume.match(re)?.[0];
    return hit ? https(hit) : null;
  };
  const linkedin = find(LINKEDIN);
  const github = find(GITHUB);
  const other = lines.filter((l) => !LINKEDIN.test(l) && !GITHUB.test(l)).map(https);
  return { linkedin, github, other };
}

const display = (url: string) => url.replace(/^https?:\/\/(www\.)?/i, "");

/**
 * The finished header block, so names, links and phone are always exactly right. Tech Interview
 * Handbook order: name at the very top, then phone, location, email and LinkedIn (the must-haves),
 * then GitHub and other profiles, divided by "|". It's body text, never a page header or footer.
 */
export function latexHeader(p: Profile): string {
  const { linkedin, github, other } = profileLinks(p);
  const parts = [
    p.phone.trim() && texEscape(p.phone.trim()),
    p.location.trim() && texEscape(p.location.trim()),
    p.email.trim() && `\\href{mailto:${p.email.trim()}}{${texEscape(p.email.trim())}}`,
    linkedin && `\\href{${linkedin}}{${texEscape(display(linkedin))}}`,
    github && `\\href{${github}}{${texEscape(display(github))}}`,
    ...other.map((u) => `\\href{${u}}{${texEscape(display(u))}}`),
  ].filter(Boolean);
  return `\\begin{center}
  {\\Huge \\bfseries ${texEscape(p.name.trim() || "Your Name")}} \\\\ \\vspace{3pt}
  ${parts.join(" $|$ ")}
\\end{center}`;
}

/**
 * Tech Interview Handbook format (techinterviewhandbook.org/resume): one page, one column, 0.5in
 * margins, a standard font (Helvetica, Arial's twin) at 10pt or more everywhere, no page header or
 * footer, plain section titles. pdfgentounicode keeps the text real, so ATS parsers can read it.
 */
export const LATEX_PREAMBLE = String.raw`\documentclass[letterpaper,10pt]{article}
\usepackage[letterpaper,margin=0.5in]{geometry}
\usepackage{titlesec}
\usepackage{enumitem}
\usepackage[hidelinks]{hyperref}
\usepackage[T1]{fontenc}
\usepackage{helvet}
\renewcommand{\familydefault}{\sfdefault}
\input{glyphtounicode}
\pdfgentounicode=1

\pagestyle{empty}
\raggedbottom
\raggedright
\setlength{\parindent}{0pt}

\titleformat{\section}{\raggedright\large\bfseries}{}{0em}{}[\titlerule]
\titlespacing*{\section}{0pt}{6pt}{3pt}

% Headline (under 10 words, starts with the role) and summary (under 50 words), no section title.
\newcommand{\resumeSummary}[2]{{\large\bfseries #1}\par\vspace{1pt}#2\par}
% Work Experience: [Company], [Location] | [Job Title] | [MM/YYYY] - [MM/YYYY or Present]
\newcommand{\resumeJob}[4]{\vspace{2pt}\item \textbf{#1}, #2 $|$ \textbf{#3} $|$ #4}
% One line under a job: its scope and the skills it needed.
\newcommand{\resumeScope}[1]{\\ \textit{#1}}
% Education: [Degree], [Year] / [University], [Location]
\newcommand{\resumeEducation}[2]{\vspace{2pt}\item \textbf{#1} \\ #2}
% Projects: [linked name] | [stack]
\newcommand{\resumeProject}[2]{\vspace{2pt}\item #1 $|$ #2}
% Awards: [Year] | [Quantified result] | [Competition or award]
\newcommand{\resumeAward}[3]{\item #1 $|$ #2 $|$ #3}
\newcommand{\resumeItem}[1]{\item #1}
\newcommand{\resumeSubHeadingListStart}{\begin{itemize}[leftmargin=0in, label={}, itemsep=0pt, topsep=0pt]}
\newcommand{\resumeSubHeadingListEnd}{\end{itemize}}
\newcommand{\resumeItemListStart}{\begin{itemize}[leftmargin=0.18in, label=\textbullet, itemsep=0pt, topsep=1pt, parsep=0pt]}
\newcommand{\resumeItemListEnd}{\end{itemize}}`;

/** Does this saved resume hold LaTeX (rather than Markdown)? */
export function isLatex(content: string): boolean {
  return /\\documentclass|\\begin\{document\}/.test(content);
}

/** Pull the LaTeX out of a pasted Claude reply (```latex fences, chat text around it). */
export function extractLatex(text: string): string {
  // The reply may contain other text or code blocks before the resume (the recruiter screen);
  // take the fenced block that is the actual document.
  const blocks = [...text.matchAll(/```(?:latex|tex)?\s*\n([\s\S]*?)```/gi)].map((m) => m[1]);
  const fenced = blocks.find((b) => /\\documentclass/.test(b)) ?? blocks.at(-1);
  let body = fenced ?? text;
  // Without a fence (copied as plain text), start at \documentclass, keeping the "%" report lines just above it.
  if (!fenced) {
    const doc = body.search(/^\\documentclass/m);
    if (doc >= 0) {
      const lines = body.slice(0, doc).split("\n");
      let keep = lines.length - 1;
      while (keep > 0 && /^\s*(%.*)?$/.test(lines[keep - 1])) keep--;
      body = lines.slice(keep).join("\n") + body.slice(doc);
    }
  }
  const end = body.lastIndexOf("\\end{document}");
  if (end >= 0) body = body.slice(0, end + "\\end{document}".length);
  return body.trim();
}

// ---------- Text (Markdown) resume → LaTeX, so it can be a PDF too ----------

/** Characters plain LaTeX fonts lack, as close ASCII; anything else outside Latin-1 is dropped. */
function plainChars(s: string): string {
  return s
    .replace(/[“”„]/g, '"')
    .replace(/[‘’‚]/g, "'")
    .replace(/–/g, "-")
    .replace(/—/g, " - ")
    .replace(/[•▪●◦]/g, "-")
    .replace(/→/g, "->")
    .replace(/…/g, "...")
    .replace(/₹\s?/g, "Rs. ")
    .replace(/[^\x00-\xff]/g, "");
}

/** **bold**, *italic*, `code` and [links](https://…) → LaTeX; everything else escaped. */
function inlineTex(s: string): string {
  const held: string[] = [];
  const hold = (tex: string) => `\u0000${held.push(tex) - 1}\u0000`;
  let t = plainChars(s);
  t = t.replace(/\[([^\]]+)\]\(((?:https?:\/\/|mailto:)[^)\s]+)\)/g, (_, text: string, url: string) => hold(`\\href{${url.replace(/([%#])/g, "\\$1")}}{${texEscape(text)}}`));
  t = t.replace(/\*\*([^*]+)\*\*/g, (_, x: string) => hold(`\\textbf{${texEscape(x)}}`));
  t = t.replace(/`([^`]+)`/g, (_, x: string) => hold(`\\texttt{${texEscape(x)}}`));
  t = t.replace(/(^|[^*\w])\*([^*\s][^*]*)\*/g, (_, pre: string, x: string) => pre + hold(`\\textit{${texEscape(x)}}`));
  return texEscape(t).replace(/\u0000(\d+)\u0000/g, (_, i: string) => held[Number(i)]);
}

/**
 * A resume written in Markdown (as Claude writes it) as a LaTeX document in the same style as
 * the LaTeX resumes: "# Name" and the lines under it become the header, "## Experience" a section,
 * "- point" a bullet. Used to make a PDF of a text resume for application forms.
 */
export function markdownToLatex(md: string): string {
  const lines = md.replace(/\r/g, "").replace(/^```[a-z]*\n|\n```\s*$/gi, "").split("\n");
  const body: string[] = [];
  let inList = false;
  let header: string[] | null = null;
  const closeList = () => {
    if (inList) body.push("\\end{itemize}");
    inList = false;
  };
  const flushHeader = () => {
    if (!header) return;
    const [name, ...rest] = header;
    body.push(`\\begin{center}\n  {\\Huge \\bfseries ${inlineTex(name)}} \\\\ \\vspace{3pt}\n  ${rest.map(inlineTex).join(" \\\\ ")}\n\\end{center}`);
    header = null;
  };

  for (const raw of lines) {
    const line = raw.trimEnd();
    const h1 = line.match(/^#\s+(.*)/);
    const h2 = line.match(/^##\s+(.*)/);
    const h3 = line.match(/^#{3,6}\s+(.*)/);
    const bullet = line.match(/^\s*(?:[-*+•]|\d+[.)])\s+(.*)/);
    if (h1 && !body.length && !header) {
      header = [h1[1]];
      continue;
    }
    if (header && !h2 && !h3 && !bullet) {
      if (line.trim()) header.push(line.trim().replace(/^\*\*|\*\*$/g, ""));
      continue;
    }
    flushHeader();
    if (h2 || (h1 && body.length)) {
      closeList();
      body.push(`\\section{${inlineTex((h2 ?? h1)![1])}}`);
    } else if (h3) {
      closeList();
      body.push(`\\vspace{2pt}\\noindent\\textbf{${inlineTex(h3[1])}}\\par`);
    } else if (bullet) {
      if (!inList) body.push("\\begin{itemize}[leftmargin=0.15in, itemsep=1pt, topsep=2pt]");
      inList = true;
      body.push(`  \\item ${inlineTex(bullet[1])}`);
    } else if (/^\s*(---+|\*\*\*+)\s*$/.test(line)) {
      closeList();
    } else if (line.trim()) {
      closeList();
      body.push(`\\noindent ${inlineTex(line.trim())}\\par`);
    } else {
      closeList();
    }
  }
  flushHeader();
  closeList();
  return `${LATEX_PREAMBLE}\n\n\\begin{document}\n${body.join("\n")}\n\\end{document}\n`;
}
