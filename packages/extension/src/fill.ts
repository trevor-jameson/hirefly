import { findById } from "./fields.js";
import type { FieldKey, FillReport, FlatProfile, ScannedField } from "./types.js";

/** A profile answer. A list means "acceptable answers in priority order"; the first one a form offers wins. */
export type Want = string | boolean | string[];
type Value = Want | null;

/** Candidates in priority order. Empty/blank entries are dropped. */
export function candidates(want: Want): (string | boolean)[] {
  return (Array.isArray(want) ? want : [want]).filter((w) => typeof w === "boolean" || w.trim() !== "");
}

export function describeWant(want: Want): string {
  return candidates(want).map(String).join(" / ");
}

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

export function valueFor(key: FieldKey, p: FlatProfile, variant: "nyc" | "dc"): Value {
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
    // Phone-country pickers append dial codes ("United States +1"); address dropdowns don't.
    case "country": return ["United States +1", "United States", "United States of America"];
    case "workAuth": return p.workAuth.authorizedUS;
    case "sponsorship": return p.workAuth.requiresSponsorship;
    case "relocate": return p.willingToRelocate;
    case "startDate": return p.startDate;
    case "salary": return p.compExpectation[variant];
    case "howHeard": return p.howDidYouHear;
    case "eeoGender": return p.eeo.gender;
    case "eeoRace": return p.eeo.race;
    case "eeoHispanic": return p.eeo.hispanicLatino;
    case "eeoVeteran": return p.eeo.veteran;
    case "eeoDisability": return p.eeo.disability;
    case "school": return p.education?.school ?? null;
    case "degree": return degreeCandidates(p.education?.degree);
    case "discipline": return p.education?.field ?? null;
    case "yearsExperience": return p.yearsExperience == null ? null : String(p.yearsExperience);
    default: return null;
  }
}

const DECLINE = /decline|prefer not|don.?t wish|do not wish|not to (answer|disclose|say)/i;

// Curly quotes/apostrophes are common in ATS option labels ("Bachelor’s Degree").
const norm = (s: string) => s.toLowerCase().replace(/[\u2018\u2019\u02bc`]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/\s+/g, " ").trim();
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Whole-word containment, so "male" doesn't match "female". */
const containsWord = (hay: string, needle: string) => new RegExp(`(^|[^a-z0-9])${escapeRe(needle)}($|[^a-z0-9])`).test(hay);

/**
 * Pick the option best matching the desired value. Booleans map to yes/no options.
 * For a list, candidates are tried in order and the first that matches any option wins.
 */
export function matchOption(options: string[], want: Want): number {
  for (const c of candidates(want)) {
    const i = matchOne(options, c);
    if (i >= 0) return i;
  }
  return -1;
}

function matchOne(options: string[], want: string | boolean): number {
  const opts = options.map(norm);
  if (typeof want === "boolean") {
    const re = want ? /^(yes|i am|i do|i will|true)\b/ : /^(no|i am not|i do not|i don.?t|i will not|false)\b/;
    return opts.findIndex((o) => re.test(o));
  }
  const w = norm(want);
  let i = opts.findIndex((o) => o === w);
  if (i >= 0) return i;
  if (DECLINE.test(w)) {
    i = opts.findIndex((o) => DECLINE.test(o));
    if (i >= 0) return i;
  }
  i = opts.findIndex((o) => o.startsWith(w));
  if (i >= 0) return i;
  return opts.findIndex((o) => o.length > 0 && (containsWord(o, w) || containsWord(w, o)));
}

/**
 * Set a value so React/Vue-controlled inputs notice: use the native setter, then fire events.
 * `blur: false` for combobox search boxes, where blur closes the menu and clears the text.
 */
export function setNativeValue(el: HTMLInputElement | HTMLTextAreaElement, value: string, opts: { blur?: boolean } = {}): void {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  el.focus();
  if (setter) setter.call(el, value);
  else el.value = value;
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
  if (opts.blur ?? true) el.dispatchEvent(new Event("blur", { bubbles: true }));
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

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitFor<T>(fn: () => T | null | undefined, timeoutMs = 1500, stepMs = 50): Promise<T | null> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const v = fn();
    if (v) return v;
    await sleep(stepMs);
  }
  return null;
}

/**
 * Options belonging to this combobox only. Never search the whole document: Greenhouse's phone
 * dial-code picker keeps ~244 hidden role=option nodes in the page ("Isle of Man+44", "Norway+47"),
 * which used to win matches for unrelated fields. react-select sets aria-controls only while its
 * menu is open, so until then fall back to the select's own container.
 */
function visibleOptions(input: HTMLElement): HTMLElement[] {
  const doc = input.ownerDocument;
  const lbId = input.getAttribute("aria-controls") || input.getAttribute("aria-owns");
  const scope: ParentNode | null =
    (lbId && doc.getElementById(lbId)) || input.closest(".select__container, .select-shell, [class*='-container']");
  if (!scope) return [];
  return Array.from(scope.querySelectorAll<HTMLElement>("[role='option'], .select__option")).filter(
    // checkVisibility is Chrome-only (absent in jsdom); there it also catches display:none ancestors.
    (o) => !o.closest("[hidden], [aria-hidden='true']") && (o.checkVisibility?.() ?? true),
  );
}

/**
 * Searchable dropdowns (react-select on Greenhouse, Lever location autocomplete): open the menu,
 * optionally type to filter, then click the matching option.
 */
/** Menu open: local lists render within a frame or two. */
export const OPEN_TIMEOUT_MS = 300;
/** After typing into a local (already-loaded) list: filtering is synchronous. */
export const LOCAL_SEARCH_TIMEOUT_MS = 300;
/** After typing into a remote search (e.g. Greenhouse's city geocoder): wait for the network. */
export const REMOTE_SEARCH_TIMEOUT_MS = 3000;

/** Queries to type, broadest (shortest) first: "United States" surfaces both "United States" and
 * "United States +1". Each result set is matched against all candidates in priority order. */
export function searchQueries(want: Want): string[] {
  const strs = candidates(want).filter((c): c is string => typeof c === "string");
  return [...new Set(strs)].sort((a, b) => a.length - b.length);
}

export async function setCombobox(input: HTMLInputElement, want: Want): Promise<boolean> {
  const control = (input.closest("[class*='control']") as HTMLElement | null) ?? input;
  const texts = (o: HTMLElement[]) => o.map((x) => x.textContent ?? "");
  const pick = async (target: HTMLElement) => {
    target.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    target.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    target.click();
    await sleep(80);
    return true;
  };
  const close = () => {
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    return false;
  };

  // Greenhouse controls menuIsOpen itself and opens on mouseup/keyup, not react-select's own
  // mousedown/keydown, so send full press/release pairs (verified on a live board, 2026-12-10).
  input.focus();
  control.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
  control.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, cancelable: true, button: 0 }));
  if (!visibleOptions(input).length) {
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", keyCode: 40, bubbles: true }));
    input.dispatchEvent(new KeyboardEvent("keyup", { key: "ArrowDown", keyCode: 40, bubbles: true }));
  }
  const initial =
    (await waitFor(() => {
      const o = visibleOptions(input);
      return o.length ? o : null;
    }, OPEN_TIMEOUT_MS)) ?? [];

  // Short local list: everything is visible, so this is the whole answer. No typing, no waiting.
  if (initial.length > 0 && initial.length <= 15) {
    const i = matchOption(texts(initial), want);
    return i >= 0 ? pick(initial[i]!) : close();
  }

  // Long local list (countries, schools): filtering is instant, so try each query for 300ms.
  // Remote search (menu empty until you type, e.g. a city geocoder): one query, the top-priority
  // candidate (the site's own wording, e.g. "Rockville, Maryland, United States", works whether the
  // backend is a geocoder or a plain substring filter), with the long network timeout.
  // Either way, results are matched against all candidates.
  const remote = initial.length === 0;
  const firstString = candidates(want).find((c): c is string => typeof c === "string");
  const queries = remote ? (firstString ? [firstString] : []) : searchQueries(want);
  for (const q of queries) {
    setNativeValue(input, q, { blur: false });
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })); // ensure menu is open
    const hit = await waitFor(() => {
      const opts = visibleOptions(input);
      const i = matchOption(texts(opts), want);
      return i >= 0 ? opts[i] : null;
    }, remote ? REMOTE_SEARCH_TIMEOUT_MS : LOCAL_SEARCH_TIMEOUT_MS);
    if (hit) return pick(hit);
  }
  setNativeValue(input, "", { blur: false });
  return close();
}

export async function fillFields(
  fields: ScannedField[],
  profile: FlatProfile,
  variant: "nyc" | "dc",
  resume: File | null,
  root: ParentNode = document,
): Promise<FillReport> {
  const report: FillReport = { filled: [], skipped: [] };
  const skip = (f: ScannedField, reason: string) => report.skipped.push({ id: f.id, key: f.key, label: f.label, reason });
  const ok = (f: ScannedField) => report.filled.push({ id: f.id, key: f.key, label: f.label });

  for (const f of fields) {
    if (f.key === "question" || f.key === "unknown" || f.key === "coverLetter") continue;
    if (f.filled) {
      skip(f, "already filled");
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

    const v = valueFor(f.key, profile, variant);
    if (v === null || candidates(v).length === 0) {
      skip(f, "no value in profile");
      continue;
    }

    let done = false;
    switch (f.kind) {
      case "text":
      case "textarea":
        {
          const text = candidates(v).find((c): c is string => typeof c === "string");
          if (text === undefined) skip(f, "boolean value for text field");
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
        done = await setCombobox(els[0] as HTMLInputElement, v);
        if (!done) skip(f, `couldn't pick "${describeWant(v)}" from dropdown`);
        break;
      default:
        skip(f, `unsupported control ${f.kind}`);
    }
    if (done) ok(f);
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
  maxPasses = 3,
): Promise<FillReport> {
  const report: FillReport = { filled: [], skipped: [] };
  const seen = new Set<string>();
  for (let pass = 0; pass < maxPasses; pass++) {
    if (pass > 0) await sleep(FOLLOW_UP_WAIT_MS);
    const fresh = scan().filter((f) => !seen.has(f.id));
    if (!fresh.length) break;
    fresh.forEach((f) => seen.add(f.id));
    const r = await fillFields(fresh, profile, variant, resume, root);
    report.filled.push(...r.filled);
    report.skipped.push(...r.skipped);
  }
  return report;
}
