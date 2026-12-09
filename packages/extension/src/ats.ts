import type { Ats, JobMeta } from "./types.js";

/** URL → ATS identity, and public-API job metadata lookups. Runs in the service worker (no DOMParser). */

export type AtsRef =
  | { ats: "greenhouse"; board: string; jobId: string; eu: boolean }
  | { ats: "lever"; company: string; postingId: string; eu: boolean }
  | { ats: "ashby"; org: string; jobId: string }
  | { ats: "other" };

export function parseAtsUrl(raw: string): AtsRef {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return { ats: "other" };
  }
  const parts = u.pathname.split("/").filter(Boolean);
  const host = u.hostname;

  if (/(^|\.)greenhouse\.io$/.test(host)) {
    const eu = host.includes(".eu.");
    const forParam = u.searchParams.get("for");
    const tokenParam = u.searchParams.get("token");
    if (forParam && tokenParam) return { ats: "greenhouse", board: forParam, jobId: tokenParam, eu };
    const j = parts.indexOf("jobs");
    if (j > 0 && parts[j + 1]) return { ats: "greenhouse", board: parts[j - 1]!, jobId: parts[j + 1]!, eu };
  }
  if (/(^|\.)lever\.co$/.test(host) && parts.length >= 2) {
    return { ats: "lever", company: parts[0]!, postingId: parts[1]!, eu: host.includes(".eu.") };
  }
  if (host === "jobs.ashbyhq.com" && parts.length >= 2) {
    return { ats: "ashby", org: parts[0]!, jobId: parts[1]! };
  }
  return { ats: "other" };
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", apos: "'", nbsp: " " };
export function decodeEntities(s: string): string {
  return s
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&(amp|lt|gt|quot|#39|apos|nbsp);/g, (_, e) => ENTITIES[e] ?? _);
}

export function htmlToText(html: string): string {
  return decodeEntities(
    decodeEntities(html) // greenhouse double-escapes content
      .replace(/<(br|\/p|\/li|\/h\d|\/div)\s*\/?>/gi, "\n")
      .replace(/<li[^>]*>/gi, "• ")
      .replace(/<[^>]+>/g, ""),
  )
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n\s*\n+/g, "\n\n")
    .trim();
}

export function titleCaseSlug(slug: string): string {
  return slug.replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

type Fetch = typeof fetch;

async function getJson<T>(f: Fetch, url: string): Promise<T> {
  const r = await f(url);
  if (!r.ok) throw new Error(`${url} → ${r.status}`);
  return (await r.json()) as T;
}

export async function fetchJobMeta(url: string, fallback: Partial<JobMeta>, f: Fetch = fetch): Promise<JobMeta> {
  const ref = parseAtsUrl(url);
  const base: JobMeta = {
    ats: ref.ats as Ats,
    url,
    company: fallback.company ?? "",
    title: fallback.title ?? "",
    location: fallback.location ?? null,
    jdText: fallback.jdText ?? null,
  };
  try {
    if (ref.ats === "greenhouse") {
      const host = ref.eu ? "boards-api.eu.greenhouse.io" : "boards-api.greenhouse.io";
      const job = await getJson<{ title: string; location?: { name?: string }; content?: string; company_name?: string }>(
        f,
        `https://${host}/v1/boards/${ref.board}/jobs/${ref.jobId}`,
      );
      let company = job.company_name;
      if (!company) company = (await getJson<{ name?: string }>(f, `https://${host}/v1/boards/${ref.board}`).catch(() => ({ name: undefined }))).name;
      return {
        ...base,
        company: company || base.company || titleCaseSlug(ref.board),
        title: job.title || base.title,
        location: job.location?.name ?? base.location,
        jdText: job.content ? htmlToText(job.content) : base.jdText,
      };
    }
    if (ref.ats === "lever") {
      const host = ref.eu ? "api.eu.lever.co" : "api.lever.co";
      const p = await getJson<{
        text: string;
        categories?: { location?: string; allLocations?: string[]; commitment?: string };
        descriptionPlain?: string;
        lists?: { text: string; content: string }[];
        additionalPlain?: string;
        salaryRange?: { min: number; max: number; currency: string; interval: string };
        workplaceType?: string;
      }>(f, `https://${host}/v0/postings/${ref.company}/${ref.postingId}`);
      const lists = (p.lists ?? []).map((l) => `${l.text}\n${htmlToText(l.content)}`).join("\n\n");
      const comp = p.salaryRange ? `${p.salaryRange.currency} ${p.salaryRange.min}-${p.salaryRange.max} ${p.salaryRange.interval}` : null;
      const loc = p.categories?.allLocations?.join("; ") || p.categories?.location || base.location;
      return {
        ...base,
        company: base.company || titleCaseSlug(ref.company),
        title: p.text || base.title,
        location: [loc, p.workplaceType].filter(Boolean).join(" · ") || null,
        jdText: [p.descriptionPlain, lists, p.additionalPlain].filter(Boolean).join("\n\n") || base.jdText,
        comp,
      };
    }
    if (ref.ats === "ashby") {
      const board = await getJson<{
        jobs: {
          id: string;
          title: string;
          location?: string;
          secondaryLocations?: { location: string }[];
          workplaceType?: string;
          descriptionPlain?: string;
          compensation?: { compensationTierSummary?: string };
        }[];
      }>(f, `https://api.ashbyhq.com/posting-api/job-board/${ref.org}?includeCompensation=true`);
      const j = board.jobs.find((x) => x.id === ref.jobId);
      if (!j) return { ...base, company: base.company || titleCaseSlug(ref.org) };
      const locs = [j.location, ...(j.secondaryLocations ?? []).map((s) => s.location)].filter(Boolean).join("; ");
      return {
        ...base,
        company: base.company || titleCaseSlug(ref.org),
        title: j.title || base.title,
        location: [locs, j.workplaceType].filter(Boolean).join(" · ") || base.location,
        jdText: j.descriptionPlain ?? base.jdText,
        comp: j.compensation?.compensationTierSummary ?? null,
      };
    }
  } catch (e) {
    console.warn("[cjs] job meta lookup failed; using page fallback", e);
  }
  return base;
}
