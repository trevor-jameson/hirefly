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
