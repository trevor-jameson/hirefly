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
    case "location": return p.location;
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
    case "degree": return p.education?.degree ?? null;
    case "yearsExperience": return p.yearsExperience == null ? null : String(p.yearsExperience);
    default: return null;
  }
}

const DECLINE = /decline|prefer not|don.?t wish|do not wish|not to (answer|disclose|say)/i;

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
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

function visibleOptions(input: HTMLElement): HTMLElement[] {
  const doc = input.ownerDocument;
  const lbId = input.getAttribute("aria-controls") || input.getAttribute("aria-owns");
  const scope: ParentNode = (lbId && doc.getElementById(lbId)) || doc;
  return Array.from(scope.querySelectorAll<HTMLElement>("[role='option'], .select__option"));
}

/**
 * Searchable dropdowns (react-select on Greenhouse, Lever location autocomplete): open the menu,
 * optionally type to filter, then click the matching option.
 */
export async function setCombobox(input: HTMLInputElement, want: Want): Promise<boolean> {
  const control = (input.closest("[class*='control']") as HTMLElement | null) ?? input;
  const waitOptions = (ms: number) =>
    waitFor(() => {
      const o = visibleOptions(input);
      return o.length ? o : null;
    }, ms);
  const pick = async (target: HTMLElement) => {
    target.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    target.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    target.click();
    await sleep(80);
    return true;
  };
  const texts = (o: HTMLElement[]) => o.map((x) => x.textContent ?? "");

  input.focus();
  control.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
  input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
  const initial = await waitOptions(1200);

  // Short lists: every candidate can be checked against the open menu at once.
  if (initial && initial.length <= 15) {
    const i = matchOption(texts(initial), want);
    if (i >= 0) return pick(initial[i]!);
  }

  // Long lists (countries, schools) or no match yet: type each string candidate to filter, in priority order.
  for (const c of candidates(want)) {
    if (typeof c !== "string") continue;
    setNativeValue(input, c, { blur: false });
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })); // ensure menu is open
    await sleep(250);
    const filtered = await waitOptions(1500);
    const i = filtered ? matchOption(texts(filtered), c) : -1;
    if (i >= 0) return pick(filtered![i]!);
    setNativeValue(input, "", { blur: false });
  }

  input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  return false;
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
