import type { Metadata } from "next";

// The privacy policy Google's consent screen links to (Google Auth Platform → Branding).
// Public: proxy.ts lets /privacy through without signing in.
export const metadata: Metadata = { title: "Privacy policy" };

export default function PrivacyPage() {
  return (
    <main className="mx-auto max-w-2xl px-6 py-16 text-[15px] leading-relaxed">
      <p className="text-sm font-semibold tracking-tight text-muted">Job Hunt</p>
      <h1 className="mt-2 text-3xl font-bold tracking-tight">Privacy policy</h1>
      <p className="mt-2 text-sm text-muted">Last updated 24 December 2026</p>

      <h2 className="mt-8 text-lg font-semibold">What this site is</h2>
      <p className="mt-2">
        Job Hunt is a private, invite-only job search tool run by one person for themselves and a few invited friends. It is not a
        business and shows no ads.
      </p>

      <h2 className="mt-8 text-lg font-semibold">What we read from your Google account</h2>
      <ul className="mt-2 list-disc space-y-1.5 pl-5">
        <li>
          <b>Signing in:</b> your name, email address and profile photo, to know who you are.
        </li>
        <li>
          <b>Gmail (only if you press Connect Gmail):</b> read-only access to your email, used for one thing: finding rejection emails
          from companies you applied to, so the matching application in your tracker moves to Rejected. Job Hunt never sends, changes
          or deletes email. It does not store your emails; it keeps only the subject line and sender of an email it acted on, on that
          application&apos;s timeline.
        </li>
      </ul>

      <h2 className="mt-8 text-lg font-semibold">How your data is kept</h2>
      <ul className="mt-2 list-disc space-y-1.5 pl-5">
        <li>Everything you add (profile, resumes, tracker, keys) is visible only to you.</li>
        <li>API keys and the Gmail access token are stored encrypted.</li>
        <li>Your data is never sold, shared with anyone, or used for advertising or to train AI models.</li>
        <li>
          Use of information received from Google APIs follows the{" "}
          <a className="text-accent hover:underline" href="https://developers.google.com/terms/api-services-user-data-policy" target="_blank" rel="noreferrer">
            Google API Services User Data Policy
          </a>
          , including the Limited Use requirements.
        </li>
      </ul>

      <h2 className="mt-8 text-lg font-semibold">Removing access and deleting data</h2>
      <p className="mt-2">
        Press <b>Disconnect</b> under Settings → Gmail to stop Gmail access at once, or remove Job Hunt at{" "}
        <a className="text-accent hover:underline" href="https://myaccount.google.com/permissions" target="_blank" rel="noreferrer">
          myaccount.google.com/permissions
        </a>
        . Ask the site&apos;s admin to delete your account and all its data at any time.
      </p>

      <h2 className="mt-8 text-lg font-semibold">Contact</h2>
      <p className="mt-2">Questions: write to the admin who invited you.</p>
    </main>
  );
}
