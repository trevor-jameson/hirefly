import { loadProfile } from "@cjs/core";
import { emailSource, type ExtractedPosting } from "./email.js";
import type { RawPosting } from "../types.js";

/**
 * LinkedIn job-alert emails. LinkedIn is read-only for this project: we read the alert email,
 * never linkedin.com. Alert emails carry no job description.
 *
 * Verified on the first real alert (2026-12-14): 6/6 postings extracted, consistent across reruns.
 * Real alert locations carry no "(Hybrid)"-style suffix, so workMode is usually "unknown".
 */

export const SOURCE_ID = "linkedin_email";

const JOB_ID = /linkedin\.com\/(?:comm\/)?jobs\/view\/(?:[^/?#]*-)?(\d{6,})/i;

/** Canonical job URL with tracking stripped, and the numeric job id. */
export function canonicalLinkedInJob(url: string): { url: string; id: string } | null {
  const m = JOB_ID.exec(url);
  return m ? { id: m[1]!, url: `https://www.linkedin.com/jobs/view/${m[1]}/` } : null;
}

export function normalizeLinkedIn(p: ExtractedPosting): RawPosting | null {
  const job = canonicalLinkedInJob(p.url);
  if (!job || !p.title.trim() || !p.company.trim()) return null;
  return {
    source: SOURCE_ID,
    externalId: job.id,
    title: p.title.trim(),
    company: p.company.trim(),
    location: p.location?.trim() || null,
    url: job.url,
    salary: p.salary?.trim() || null,
  };
}

const INSTRUCTIONS = `- Sender is LinkedIn Job Alerts (jobalerts-noreply@linkedin.com). Each email lists several job cards.
- A job card has: job title (a link), company name, location (often with "(Hybrid)", "(On-site)" or "(Remote)"; keep that suffix in location), and sometimes a salary line (e.g. "$150K/yr - $190K/yr") and badges like "Actively recruiting" or "Easy Apply" (ignore badges).
- url: the href of the job title link (contains /jobs/view/<number>). Copy it whole; tracking parameters are fine.
- Skip "See all jobs", "Jobs you may be interested in" footers, ads, and premium upsells.`;

export function linkedinEmail(mailbox: string | undefined = safeProfileEmail()) {
  return emailSource({
    id: SOURCE_ID,
    query: "from:jobalerts-noreply@linkedin.com",
    lookbackDays: 2,
    instructions: INSTRUCTIONS,
    normalize: normalizeLinkedIn,
    mailbox,
  });
}

function safeProfileEmail(): string | undefined {
  try {
    return loadProfile().email;
  } catch {
    return undefined;
  }
}
