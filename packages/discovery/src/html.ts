const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ndash: "–",
  mdash: "—",
  rsquo: "’",
  lsquo: "‘",
  rdquo: "”",
  ldquo: "“",
  hellip: "…",
};

/** Plain text from board-supplied JD HTML: block tags become line breaks, entities decoded. */
export function htmlToText(html: string | null | undefined): string {
  if (!html) return "";
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<\s*(br|\/p|\/div|\/li|\/h[1-6]|hr)\b[^>]*>/gi, "\n")
    .replace(/<\s*li\b[^>]*>/gi, "\n- ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
      if (e.startsWith("#")) return String.fromCodePoint(e[1]?.toLowerCase() === "x" ? parseInt(e.slice(2), 16) : Number(e.slice(1)));
      return ENTITIES[e.toLowerCase()] ?? m;
    })
    .replace(/[ \t ]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{2,}/g, "\n")
    .trim();
}

const AMOUNT = String.raw`\$\s?(\d[\d,]*(?:\.\d+)?)\s?([kK])?`;
const RANGE = new RegExp(String.raw`${AMOUNT}\s?(?:USD\s?)?(?:-|–|—|to|and)\s?${AMOUNT}`, "g");
const MIN_ANNUAL = 20_000;

/**
 * Annual salary ranges stated in JD text ("$175,000–$221,000", "between $155,000 and $215,000",
 * "$150K - $190K"), joined for `parseSalary`. Ranges below a plausible annual figure (hourly rates,
 * placeholders like "$0.01 — $0.01") are ignored. Null when none.
 */
export function salaryFromText(text: string): string | null {
  const n = (v: string, k?: string) => Number(v.replace(/,/g, "")) * (k ? 1_000 : 1);
  const out: string[] = [];
  for (const m of text.matchAll(RANGE)) {
    const lo = n(m[1]!, m[2]);
    const hi = n(m[3]!, m[4]);
    if (lo >= MIN_ANNUAL && hi >= MIN_ANNUAL) out.push(`$${Math.round(lo)} - $${Math.round(hi)}`);
  }
  return out.length ? out.join("; ") : null;
}
