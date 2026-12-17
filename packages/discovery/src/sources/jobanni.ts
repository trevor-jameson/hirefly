import { z } from "zod";
import { metroOf } from "@cjs/core";
import { htmlToText, salaryFromText } from "../html.js";
import type { RawPosting } from "../types.js";
import { inboxSource } from "./inbox.js";

/**
 * Jobanni (https://jobanni.com): a push source.
 *
 * Recon, 2026-12-16:
 * - Behind a Cloudflare managed challenge: plain requests get 403, so the cron can't fetch it, and we
 *   never try to get around the challenge. The collector extension (`packages/collector`) reads
 *   search pages in the user's own tab when they click it, and posts the job records to the inbox.
 * - Next.js, server-rendered. Each search page embeds structured job records in its RSC payload
 *   (parsed by the collector). 10 per page, newest first; `from` is the result offset.
 * - Aggregates Greenhouse, Lever, Ashby and Workday hourly, so `url` is the direct posting.
 * - No salary field: ranges are read from the JD text. No API, RSS or email alerts.
 * - robots.txt allows `*` and disallows Anthropic's crawlers (not relevant: the user's browser fetches).
 *
 * Saved searches: q=software+engineer, type=hybrid,onsite, from=0, location
 *   NYC: "New York City, United States"; DC: "Washington, District of Columbia, United States".
 */

/** What the collector posts: Jobanni's job object with `description`/`footer` references resolved to HTML. */
export const JobanniJob = z.object({
  id: z.string(),
  title: z.string(),
  createdAt: z.string(),
  url: z.string().url(),
  companyName: z.string(),
  workplaces: z.array(z.string()).default([]),
  workplaceTypes: z.array(z.string()).default([]),
  description: z.string().nullable().default(null),
  footer: z.string().nullable().default(null),
});
export type JobanniJob = z.infer<typeof JobanniJob>;

/** Target-metro workplaces only (all of them when none is in a target metro, so the rules can say why). */
export function jobanniLocation(workplaces: string[]): string | null {
  const all = workplaces
    .flatMap((w) => w.split(/\s*;\s*/))
    .map((w) => w.trim())
    .filter(Boolean);
  if (!all.length) return null;
  const target = all.filter((w) => metroOf(w));
  return (target.length ? target : all).join("; ");
}

/** Hybrid if offered, else onsite if offered, else remote (which the rules reject). */
export function jobanniWorkMode(types: string[]): RawPosting["workMode"] {
  const t = types.map((x) => x.toLowerCase());
  if (t.includes("hybrid")) return "hybrid";
  if (t.includes("onsite")) return "onsite";
  if (t.includes("remote")) return "remote";
  return null;
}

export function parseJobanni(payload: unknown): RawPosting {
  const j = JobanniJob.parse(payload);
  const jdText = [htmlToText(j.description), htmlToText(j.footer)].filter(Boolean).join("\n\n") || null;
  const postedAt = new Date(j.createdAt);
  return {
    source: "jobanni",
    externalId: j.id,
    title: j.title.trim(),
    company: j.companyName.trim(),
    location: jobanniLocation(j.workplaces),
    url: j.url,
    salary: jdText ? salaryFromText(jdText) : null,
    postedAt: isNaN(+postedAt) ? null : postedAt,
    jdText,
    workMode: jobanniWorkMode(j.workplaceTypes),
  };
}

export const jobanni = () => inboxSource("jobanni", parseJobanni);
