import { adapterFor, customDriver, driverFor, type AtsAdapter } from "./adapters/index.js";
import { setNativeValue, sleep } from "./dom.js";
import { findById } from "./fields.js";
import { candidates, describeWant, matchOption, type Want } from "./match.js";
import type { Comp, FieldKey, FillReport, FlatProfile, ScannedField } from "./types.js";

export { candidates, describeWant, matchOption, type Want } from "./match.js";
export { setNativeValue } from "./dom.js";

type Value = Want | null;

const US_STATES: Record<string, string> = {
  AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California", CO: "Colorado", CT: "Connecticut",
  DE: "Delaware", DC: "District of Columbia", FL: "Florida", GA: "Georgia", HI: "Hawaii", ID: "Idaho", IL: "Illinois",
  IN: "Indiana", IA: "Iowa", KS: "Kansas", KY: "Kentucky", LA: "Louisiana", ME: "Maine", MD: "Maryland",
  MA: "Massachusetts", MI: "Michigan", MN: "Minnesota", MS: "Mississippi", MO: "Missouri", MT: "Montana",
  NE: "Nebraska", NV: "Nevada", NH: "New Hampshire", NJ: "New Jersey", NM: "New Mexico", NY: "New York",
  NC: "North Carolina", ND: "North Dakota", OH: "Ohio", OK: "Oklahoma", OR: "Oregon", PA: "Pennsylvania",
  RI: "Rhode Island", SC: "South Carolina", SD: "South Dakota", TN: "Tennessee", TX: "Texas", UT: "Utah",
  VT: "Vermont", VA: "Virginia", WA: "Washington", WV: "West Virginia", WI: "Wisconsin", WY: "Wyoming",
};

const unique = (xs: string[]) => [...new Set(xs.filter((x) => x.trim()))];

/**
 * "Rockville, MD" → ["Rockville, Maryland, United States", "Rockville, Maryland", "Rockville, MD"].
 * Geocoded city pickers (Greenhouse "Location (City)") use the long form. The bare city is
 * deliberately excluded: it could match the same city name in another state.
 */
export function locationCandidates(loc: string): string[] {
  const m = loc.match(/^\s*([^,]+?)\s*,\s*([A-Za-z. ]+?)\s*(?:,\s*(?:USA?|United States(?: of America)?))?\s*$/);
  if (!m) return [loc];
  const [, city, st] = m as unknown as [string, string, string];
  const full = US_STATES[st.replace(/\./g, "").toUpperCase()] ?? st;
  return unique([`${city}, ${full}, United States`, `${city}, ${full}`, loc]);
}

/** "Bachelor of Arts" → also the generic level names ATS dropdowns use ("Bachelor's Degree", …). */
export function degreeCandidates(degree: string | null | undefined): string[] | null {
  if (!degree) return null;
  const d = degree.toLowerCase();
  const out = [degree];
  if (/bachelor|^b\.?\s?(a|s|sc|eng)\.?$/.test(d)) out.push("Bachelor's Degree", "Bachelor's", "Bachelors", "Bachelor");
  else if (/master|^m\.?\s?(a|s|sc|eng)\.?$|^mba$/.test(d)) out.push("Master's Degree", "Master's", "Masters", "Master");
  else if (/ph\.?\s?d|doctor/.test(d)) out.push("Doctorate", "PhD", "Ph.D.", "Doctor of Philosophy");
  else if (/associate/.test(d)) out.push("Associate's Degree", "Associate's", "Associate");
  return unique(out);
}

/** How postings name the variant's city. No bare "Washington": it would match Washington state. */
export const OFFICE: Record<"nyc" | "dc", string[]> = {
  nyc: ["New York City, NY", "New York, NY", "New York City", "New York", "NYC"],
  dc: ["Washington, DC", "Washington, D.C.", "Washington DC", "Washington D.C.", "District of Columbia"],
};

/** Text naming the variant's office area, for questions like "able to commute into the NYC office?". */
export const OFFICE_AREA: Record<"nyc" | "dc", RegExp> = {
  nyc: /\bnyc\b|new york|manhattan|brooklyn|tri-?state/i,
  dc: /\bdc\b|\bd\.c\.|district of columbia|\bdmv\b/i,
};

/** Keys answered once per form: "Portfolio URL" and "Other website" both classify as website. */
const ONCE_PER_FORM: FieldKey[] = ["website"];

/**
 * A number-only field gets the single figure; anything else gets the range. Number-only means
 * type=number, a numeric keyboard, a digits-only pattern, or a label that says so.
 */
export function salaryFor(comp: Comp | null, label: string, el?: Element): string | null {
  if (!comp) return null;
  const i = el instanceof HTMLInputElement ? el : null;
  const numeric =
    i?.type === "number" ||
    i?.inputMode === "numeric" ||
    i?.inputMode === "decimal" ||
    /^\^?\[?\\d|^\^?\[0-9/.test(i?.pattern ?? "") ||
    /\bnumbers? only|\bnumeric|\bdigits\b|single (number|figure|value)|\bno ranges?\b|not a range/i.test(label);
  return numeric ? String(comp.single) : comp.range;
}

export function valueFor(key: FieldKey, p: FlatProfile, variant: "nyc" | "dc", label = "", el?: Element): Value {
  switch (key) {
    case "firstName": return p.name.first;
    case "lastName": return p.name.last;
    case "fullName": return `${p.name.first} ${p.name.last}`;
    case "preferredName": return p.name.preferred;
    case "email": return p.email;
    case "phone": return p.phone;
    case "linkedin": return p.links.linkedin;
    case "github": return p.links.github;
    case "website": return p.links.website;
    case "currentCompany": return p.currentCompany;
    case "currentTitle": return p.currentTitle;
    case "location": return locationCandidates(p.location);
    case "officeLocation": return OFFICE[variant];
    // Phone-country pickers append dial codes ("United States +1"); address dropdowns don't.
    case "country": return ["United States +1", "United States", "United States of America"];
    case "workAuth": return p.workAuth.authorizedUS;
    case "sponsorship": return p.workAuth.requiresSponsorship;
    // Checkbox lists word it as a statement ("Open to relocating to a city on the job description")
    // or list cities ("Palo Alto / New York / Seattle / Not Interested"): then pick the variant's.
    case "relocate":
      return p.willingToRelocate ? [true, "Open to relocating", "Willing to relocate", "Open to relocation", ...OFFICE[variant]] : p.willingToRelocate;
    // Yes only for the office the variant targets; any other city is the user's call.
    case "commute": return OFFICE_AREA[variant].test(label) ? true : null;
    case "startDate": return p.startDate;
    case "salary": return salaryFor(p.compExpectation[variant], label, el);
    case "howHeard": return p.howDidYouHear;
    case "eeoGender": return p.eeo.gender;
    case "eeoRace": return p.eeo.race;
    case "eeoHispanic": return p.eeo.hispanicLatino;
    case "eeoVeteran": return p.eeo.veteran;
    case "eeoDisability": return p.eeo.disability;
    case "school": return p.education?.school ?? null;
    case "degree": return degreeCandidates(p.education?.degree);
    case "discipline": return p.education?.field ?? null;
    case "earlyStage": return p.earlyStageExperience;
    case "yearsExperience": return p.yearsExperience == null ? null : String(p.yearsExperience);
    default: return null;
  }
}

function setSelect(el: HTMLSelectElement, want: Want): boolean {
  const opts = Array.from(el.options);
  const i = matchOption(opts.map((o) => o.text), want);
  if (i < 0) return false;
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set;
  setter ? setter.call(el, opts[i]!.value) : (el.value = opts[i]!.value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
  return true;
}

function setChoice(inputs: HTMLInputElement[], options: string[], want: Want): boolean {
  const i = matchOption(options, want);
  const target = i >= 0 ? inputs[i] : undefined;
  if (!target) return false;
  if (!target.checked) target.click();
  return true;
}

export function attachFile(input: HTMLInputElement, file: File): void {
  const dt = new DataTransfer();
  dt.items.add(file);
  input.files = dt.files;
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

export async function fillFields(
  fields: ScannedField[],
  profile: FlatProfile,
  variant: "nyc" | "dc",
  resume: File | null,
  root: ParentNode = document,
  a: AtsAdapter = adapterFor(globalThis.location?.hostname ?? ""),
): Promise<FillReport> {
  const report: FillReport = { filled: [], skipped: [] };
  const skip = (f: ScannedField, reason: string) => report.skipped.push({ id: f.id, key: f.key, label: f.label, reason });
  const ok = (f: ScannedField) => report.filled.push({ id: f.id, key: f.key, label: f.label });

  const given = new Set(fields.filter((f) => f.filled && ONCE_PER_FORM.includes(f.key)).map((f) => f.key));

  for (const f of fields) {
    if (f.key === "question" || f.key === "unknown" || f.key === "coverLetter") continue;
    if (f.filled) {
      skip(f, "already filled");
      continue;
    }
    if (given.has(f.key)) {
      skip(f, "already given in another field");
      continue;
    }
    const els = findById(f.id, root);
    if (!els.length) {
      skip(f, "element gone");
      continue;
    }

    if (f.key === "resume") {
      if (!resume) skip(f, "resume not loaded");
      else {
        attachFile(els[0] as HTMLInputElement, resume);
        ok(f);
      }
      continue;
    }

    const v = valueFor(f.key, profile, variant, f.label, els[0]);
    if (v === null || candidates(v).length === 0) {
      skip(f, f.key === "commute" ? `not about the ${variant.toUpperCase()} office: answer it yourself` : "no value in profile");
      continue;
    }

    let done = false;
    const custom = customDriver(a, els[0]!);
    if (custom) {
      done = await custom.fill(els[0]!, v);
      if (!done) skip(f, `couldn't pick "${describeWant(v)}" from dropdown`);
    } else switch (f.kind) {
      case "text":
      case "textarea":
        {
          // Yes/no answers typed into a text box ("Do you require sponsorship?" → "No").
          const c = candidates(v);
          const text = typeof c[0] === "boolean" ? (c[0] ? "Yes" : "No") : c.find((x): x is string => typeof x === "string");
          if (text === undefined) skip(f, "no text value");
          else {
            setNativeValue(els[0] as HTMLInputElement, text);
            done = true;
          }
        }
        break;
      case "select":
        done = setSelect(els[0] as HTMLSelectElement, v);
        if (!done) skip(f, `no option matches "${describeWant(v)}"`);
        break;
      case "radio":
      case "checkbox":
        done = setChoice(els as HTMLInputElement[], f.options ?? [], v);
        if (!done) skip(f, `no option matches "${describeWant(v)}"`);
        break;
      case "combobox":
        done = await driverFor(a, els[0]!).fill(els[0]!, v);
        if (!done) skip(f, `couldn't pick "${describeWant(v)}" from dropdown`);
        break;
      default:
        skip(f, `unsupported control ${f.kind}`);
    }
    if (done) {
      ok(f);
      if (ONCE_PER_FORM.includes(f.key)) given.add(f.key);
    }
  }
  return report;
}

/** Time for React to render fields revealed by an answer (Greenhouse shows "race" after Hispanic = No). */
export const FOLLOW_UP_WAIT_MS = 150;

/**
 * Fill, then rescan for fields that appeared because of an answer and fill those too.
 * A field counts as new by its stamped id, so nothing is filled twice. Bounded passes.
 */
export async function fillForm(
  scan: () => ScannedField[],
  profile: FlatProfile,
  variant: "nyc" | "dc",
  resume: File | null,
  root: ParentNode = document,
  a: AtsAdapter = adapterFor(globalThis.location?.hostname ?? ""),
  maxPasses = 3,
): Promise<FillReport> {
  const report: FillReport = { filled: [], skipped: [] };
  const seen = new Set<string>();
  for (let pass = 0; pass < maxPasses; pass++) {
    if (pass > 0) await sleep(FOLLOW_UP_WAIT_MS);
    const fresh = scan().filter((f) => !seen.has(f.id));
    if (!fresh.length) break;
    fresh.forEach((f) => seen.add(f.id));
    const r = await fillFields(fresh, profile, variant, resume, root, a);
    report.filled.push(...r.filled);
    report.skipped.push(...r.skipped);
  }
  return report;
}
