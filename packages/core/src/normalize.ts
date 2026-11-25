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

export function dedupeKey(company: string, title: string, location?: string | null): string {
  return [normCompany(company), normTitle(title), normLocation(location)].join("|");
}

export function normQuestion(q: string): string {
  return q
    .toLowerCase()
    .replace(/\*|\(required\)|\(optional\)/g, "")
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
