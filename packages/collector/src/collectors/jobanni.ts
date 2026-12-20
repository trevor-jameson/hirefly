import type { Collector, InboxItem } from "../collect.js";
import { flightRows, flightStream, jsonRows, resolveRef } from "../flight.js";

/**
 * Jobanni search pages (https://jobanni.com/search?q=…&location=…&type=hybrid,onsite&from=0).
 * Server-rendered Next.js: the page's flight payload holds `{"total":N,"jobs":[…]}`, and each job's
 * `description` / `footer` is usually a "$<id>" reference to a text row holding the JD HTML.
 * 10 jobs per page, newest first; `from` is the result offset. Recon notes: packages/discovery/src/sources/jobanni.ts.
 */

export interface JobanniJob {
  id: string;
  title: string;
  createdAt: string;
  url: string;
  companyName: string;
  companyWebsite: string | null;
  workplaces: string[];
  workplaceTypes: string[];
  description: string | null;
  footer: string | null;
}

const isJob = (j: unknown): j is Record<string, unknown> =>
  !!j && typeof j === "object" && typeof (j as { id?: unknown }).id === "string" && typeof (j as { title?: unknown }).title === "string" && "workplaceTypes" in j;

interface Listing {
  total?: unknown;
  jobs: unknown[];
}

/** The page's `{total, jobs}` object, found anywhere in its JSON rows. */
function findListing(v: unknown, depth = 0): Listing | null {
  if (!v || typeof v !== "object" || depth > 12) return null;
  const jobs = (v as { jobs?: unknown }).jobs;
  if (Array.isArray(jobs) && jobs.length && jobs.every(isJob)) return v as Listing;
  for (const child of Object.values(v)) {
    const found = findListing(child, depth + 1);
    if (found) return found;
  }
  return null;
}

function listing(html: string): { listing: Listing; rows: Map<string, string> } | null {
  const rows = flightRows(flightStream(html));
  for (const v of jsonRows(rows)) {
    const found = findListing(v);
    if (found) return { listing: found, rows };
  }
  return null;
}

/** The search's total result count (`total` beside `jobs`). */
export function jobanniTotal(html: string): number | null {
  const t = listing(html)?.listing.total;
  return typeof t === "number" && Number.isFinite(t) ? t : null;
}

const str = (v: unknown) => (typeof v === "string" && v !== "" ? v : null);
const strs = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

export function extractJobanniJobs(html: string): JobanniJob[] {
  const found = listing(html);
  if (!found) return [];
  const { rows } = found;
  return (found.listing.jobs as Record<string, unknown>[]).map((j) => ({
    id: j.id as string,
    title: j.title as string,
    createdAt: String(j.createdAt ?? ""),
    url: String(j.url ?? ""),
    companyName: String(j.companyName ?? ""),
    companyWebsite: str(j.companyWebsite),
    workplaces: strs(j.workplaces),
    workplaceTypes: strs(j.workplaceTypes),
    description: str(resolveRef(j.description, rows)),
    footer: str(resolveRef(j.footer, rows)),
  }));
}

export const jobanniCollector: Collector = {
  id: "jobanni",
  matches: (u) => u.hostname === "jobanni.com" && u.pathname === "/search",
  pageUrl(start, offset) {
    const u = new URL(start);
    u.searchParams.set("from", String(offset));
    return u.toString();
  },
  extract: (html): InboxItem[] => extractJobanniJobs(html).map((j) => ({ externalId: j.id, payload: { ...j } })),
  total: jobanniTotal,
};
