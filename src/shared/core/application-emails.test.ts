// Tests for the Gmail reader (application-emails.ts): `npm test`, and in CI on every push.
// Each email below is the kind recruiters really send. A rejection that slipped through goes in
// REJECTIONS, so it can never slip through again.
import { test } from "node:test";
import assert from "node:assert/strict";
import { aboutApplication, classifyEmail, isReceipt, matchApplication, rejectionStrength, sentByCompany } from "./application-emails";

const REJECTIONS: [string, string][] = [
  // JFrog, Dec 2026: missed by the first reader ("don't" after "unfortunately").
  [
    "Thank you from JFrog!",
    "Dear Nihanth, Thank you for your interest in joining our swamp! We carefully considered your application and were impressed by your qualifications. Unfortunately, at this moment in time we don’t have any relevant opportunities that fit your skills and experience. We will be happy to let you know if any other opportunities might be relevant for you in the future. Wishing you the best of luck in your job search, JFrog's HR team",
  ],
  ["Your application to Acme", "Thank you for your interest in Acme. After careful review, we have decided to move forward with other candidates whose experience better matches our current needs."],
  ["Acme - Software Engineer", "Thank you for applying. We appreciate your interest, however we've decided not to move forward with your application at this time."],
  ["Update on your application", "At this time we will not be moving forward with your candidacy. We'll keep your details for future opportunities."],
  ["Your Acme application", "We have carefully reviewed your application and, at this stage, we will not be continuing with your application."],
  ["Application status", "We regret to inform you that you have not been shortlisted for the Backend Engineer role."],
  ["Regarding your application", "Unfortunately, the position has been filled. We wish you all the best in your future endeavours."],
  ["Acme | Data Engineer", "Sadly, we won't be progressing your application further. Thank you for your time and best of luck."],
  ["Thanks for applying", "Unfortunately, we are unable to offer you a position at this time."],
  ["Your candidacy", "After much deliberation, we have chosen to pursue other candidates for this role."],
  ["An update from Acme", "Thank you for the time you invested. Unfortunately your profile is not the right fit for this role at the moment. We wish you success in your job search."],
  ["Acme application", "We're sorry, the role has been closed. Thank you for your interest and good luck in the future."],
  ["Application update", "Your application was not successful on this occasion. Unfortunately we received many strong applications."],
  // A real no that also thanks you for applying is still a no.
  ["Thank you for applying to Acme", "Thank you for applying. We have received many applications and unfortunately you have not been selected for this role."],
  ["Acme recruiting", "Unfortunately we do not have a suitable opening that matches your profile currently. We will keep your CV on file."],
];

const NOT_REJECTIONS: [string, string, string | null][] = [
  ["Interview invitation", "We'd like to invite you to an interview. Unfortunately our office is closed Friday, so please don't come in person.", "interview"],
  ["We received your application", "Thank you for applying to Acme. We have received your application and will review it carefully.", null],
  ["HackerRank test", "Please complete the coding assessment within 3 days. Unfortunately, if you don't finish it the link expires.", "assessment"],
  ["Thanks for applying", "Thank you for your application. Due to the high volume of applications, unfortunately we cannot respond to every applicant. Only shortlisted candidates will be contacted.", null],
  ["Rescheduling", "Sorry, unfortunately the 3 pm slot is no longer free at the moment. What time works for you instead? Thanks for your patience.", "interview"],
  ["Jobs you may like", "Acme is hiring: Software Engineer. Unfortunately you missed these last week. Recommended jobs for you.", null],
  ["How was your interview?", "Unfortunately we couldn't meet in person. Please share your feedback in this short survey.", null],
  // Apple, Dec 2026: the receipt sent minutes after applying, taken for a no by a softer reader.
  [
    "Thanks for your interest in Apple.",
    "Thank you for your interest in Apple. We've received your application for Technical Analyst - ETS and our recruiting team will review your qualifications. If your skills and experience match the needs of the role, a member of our team will contact you. Unfortunately, due to the volume of applications we are not able to respond to every applicant individually. We will keep your resume on file for future opportunities. Apple Worldwide Recruiting",
    null,
  ],
  [
    "Thanks for your interest in Apple.",
    "Thank you for applying. We look forward to reviewing your resume. Unfortunately we may not be able to reply to everyone at this time, but we wish you the best of luck and will consider you for future opportunities.",
    null,
  ],
  ["Offer letter", "Congratulations! We are pleased to offer you the role. Unfortunately we can't start before March.", null],
];

for (const [subject, body] of REJECTIONS) {
  test(`rejection: ${subject}`, () => assert.equal(classifyEmail(subject, body), "rejected"));
}
for (const [subject, body, kind] of NOT_REJECTIONS) {
  test(`not a rejection: ${subject}`, () => assert.equal(classifyEmail(subject, body), kind));
}

test("JFrog's email finds the JFrog application", () => {
  const [subject, body] = REJECTIONS[0];
  const email = { from: "no-reply@jfrog.com", subject, body, date: new Date() };
  const open = [
    { id: "jf", status: "applied", company: "JFrog Ltd", title: "Software Engineer", since: new Date(Date.now() - 7 * 86_400_000) },
    { id: "ac", status: "applied", company: "Acme", title: "Data Engineer", since: new Date(Date.now() - 7 * 86_400_000) },
  ];
  assert.deepEqual(matchApplication(email, open), { id: "jf" });
});

test("sender check: the company itself, not a job board", () => {
  assert.equal(sentByCompany("JFrog", "no-reply@jfrog.com"), true);
  assert.equal(sentByCompany("JFrog", "JFrog Careers <talent@comeet-notifications.com>"), true);
  assert.equal(sentByCompany("JFrog", "LinkedIn Job Alerts <jobalerts-noreply@linkedin.com>"), false);
});

test("receipts are not asked about", () => {
  assert.equal(isReceipt("Application received", "Thank you for applying. We have received your application."), true);
  assert.equal(isReceipt("Update", "Thank you for applying. Unfortunately…"), false);
});

test("explicit vs loose: a soft no right after applying is left for you (server/services/gmail.ts)", () => {
  assert.equal(rejectionStrength("Update", "We have decided not to move forward with your application."), "explicit");
  assert.equal(rejectionStrength(REJECTIONS[0][0], REJECTIONS[0][1]), "loose");
});

test("newsletters and promos never reach the Check these list", () => {
  assert.equal(aboutApplication("Introducing iPhone 18", "Shop the new iPhone 18. Buy now. Apple Music free for 3 months. Unsubscribe."), false);
  assert.equal(aboutApplication("Apple Store event", "Join us this Saturday.", "<mailto:unsubscribe@apple.com>"), false);
  assert.equal(aboutApplication("Your news this week", "Top stories from Apple Newsroom."), false);
  assert.equal(aboutApplication("Thank you from JFrog!", REJECTIONS[0][1]), true);
  assert.equal(aboutApplication("Your application to Apple", "An update on the role you applied for. Unsubscribe", "<mailto:x@apple.com>"), true);
});
