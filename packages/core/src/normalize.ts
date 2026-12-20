const COMPANY_SUFFIX = /\b(inc|llc|ltd|corp|corporation|co|company|technologies|labs|hq)\b\.?/g;

export function normCompany(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(COMPANY_SUFFIX, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const TITLE_NOISE = /\b(sr|snr)\b\.?/g;

export function normTitle(title: string): string {
  return title
    .toLowerCase()
    .replace(TITLE_NOISE, "senior")
    .replace(/\(.*?\)/g, " ")
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function normLocation(loc: string | null | undefined): string {
  return (loc ?? "").toLowerCase().replace(/[^a-z ]/g, " ").replace(/\s+/g, " ").trim();
}

/**
 * Target metro → location patterns (case-insensitive regex sources). Shared by dedupe and the
 * discovery rules' defaults, so both agree on what "in NYC" means. Order is preference order.
 */
export const METRO_PATTERNS: Record<string, string[]> = {
  nyc: ["new york", "\\bnyc\\b", "manhattan", "brooklyn", "queens", "jersey city", "hoboken"],
  dc: [
    "washington,? d\\.?c",
    "\\bdc\\b",
    "mclean",
    "tysons",
    "rockville",
    "arlington,? va",
    "reston",
    "herndon",
    "bethesda",
    "alexandria,? va",
    "chantilly",
    "vienna,? va",
    "falls church",
    "gaithersburg",
    "silver spring",
  ],
};

/** First target metro (in preference order) the location mentions, or null. */
export function metroOf(loc: string | null | undefined, metros: Record<string, string[]> = METRO_PATTERNS): string | null {
  if (!loc) return null;
  for (const [metro, patterns] of Object.entries(metros)) if (patterns.some((p) => new RegExp(p, "i").test(loc))) return metro;
  return null;
}

/**
 * Location part of the dedupe key. Sources spell one posting's location differently ("New York, NY",
 * "New York, NY - Hybrid", "New York, NY • Austin, TX • Washington D.C."), so a posting in a target
 * metro keys on the metro alone (the preferred one when it lists several). Other locations keep
 * their text: they are rejected by the rules anyway, and must not collapse into a target-metro posting.
 */
export function locationKey(loc: string | null | undefined): string {
  return metroOf(loc) ?? normLocation(loc);
}

/** Bump when `dedupeKey` changes; `openDb` rekeys stored jobs once per version. */
export const DEDUPE_KEY_VERSION = 1;

export function dedupeKey(company: string, title: string, location?: string | null): string {
  return [normCompany(company), normTitle(title), locationKey(location)].join("|");
}

export function normQuestion(q: string): string {
  return q
    .toLowerCase()
    .replace(/\*|\(required\)|\(optional\)/g, "")
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

/**
 * Stable key for one ATS posting, from any URL that shows it: a board's listing link, the ATS page,
 * an embed, or a company careers page carrying `gh_jid`. Company names differ between a job board
 * and the ATS page ("Careers at KKR" vs "KKR"), so this, not `dedupeKey`, links an application to
 * the discovered job. Null for URLs that name no known ATS posting.
 *   greenhouse:<id>  /jobs/<id> on greenhouse.io, `gh_jid=<id>` anywhere, embed `token=<id>`
 *   lever:<uuid>     jobs.lever.co/<co>/<uuid>[/apply]
 *   ashby:<uuid>     jobs.ashbyhq.com/<co>/<uuid>[/application]
 *   workday:<tenant>:<req>  .../job/<location>/<slug>_<REQ>; tenant is the myworkdayjobs.com
 *                    subdomain or the myworkdaysite.com path segment after /recruiting/
 */
export function atsJobKey(url: string): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  const host = u.hostname.toLowerCase();
  const path = u.pathname;

  const ghJid = u.searchParams.get("gh_jid");
  if (ghJid && /^\d+$/.test(ghJid)) return `greenhouse:${ghJid}`;
  if (host === "greenhouse.io" || host.endsWith(".greenhouse.io")) {
    const token = u.searchParams.get("token");
    if (token && /^\d+$/.test(token)) return `greenhouse:${token}`;
    const m = path.match(/\/jobs\/(\d+)(?:\/|$)/);
    return m ? `greenhouse:${m[1]}` : null;
  }

  if (host === "jobs.lever.co" || host === "jobs.eu.lever.co") {
    const m = path.match(/^\/[^/]+\/([^/]+)/);
    return m && UUID.test(m[1]!) ? `lever:${m[1]!.toLowerCase()}` : null;
  }

  if (host === "jobs.ashbyhq.com") {
    const m = path.match(/^\/[^/]+\/([^/]+)/);
    return m && UUID.test(m[1]!) ? `ashby:${m[1]!.toLowerCase()}` : null;
  }

  if (host.endsWith(".myworkdayjobs.com") || host.endsWith(".myworkdaysite.com")) {
    const segs = path.split("/").filter(Boolean);
    const j = segs.indexOf("job");
    if (j < 0) return null;
    const slug = segs.slice(j + 1).filter((s) => !/^apply/i.test(s)).at(-1);
    const us = slug?.lastIndexOf("_") ?? -1;
    if (!slug || us < 0 || us === slug.length - 1) return null;
    const req = slug.slice(us + 1).toLowerCase();
    const tenant = host.endsWith(".myworkdayjobs.com")
      ? host.split(".")[0]
      : segs[0] === "recruiting" && segs[1] ? segs[1].toLowerCase() : null;
    return tenant ? `workday:${tenant}:${req}` : `workday:${req}`;
  }

  return null;
}
