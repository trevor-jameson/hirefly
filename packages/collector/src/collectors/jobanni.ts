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

/** The page's `jobs` array, found anywhere in its JSON rows. */
function findJobs(v: unknown, depth = 0): unknown[] | null {
  if (!v || typeof v !== "object" || depth > 12) return null;
  const jobs = (v as { jobs?: unknown }).jobs;
  if (Array.isArray(jobs) && jobs.length && jobs.every(isJob)) return jobs;
  for (const child of Object.values(v)) {
    const found = findJobs(child, depth + 1);
    if (found) return found;
  }
  return null;
}

const str = (v: unknown) => (typeof v === "string" && v !== "" ? v : null);
const strs = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

export function extractJobanniJobs(html: string): JobanniJob[] {
  const rows = flightRows(flightStream(html));
  for (const v of jsonRows(rows)) {
    const jobs = findJobs(v);
    if (!jobs) continue;
    return (jobs as Record<string, unknown>[]).map((j) => ({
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
  return [];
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
};
