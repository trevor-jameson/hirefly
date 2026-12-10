import type { ControlKind, FieldKey, ScannedField } from "./types.js";

/**
 * Generic form scanner. ATS-agnostic: works off label text, with container selectors
 * covering Greenhouse, Lever, and Ashby markup. Pure DOM, so it's unit-testable under jsdom.
 */

const ATTR = "data-cjs-id";

interface Rule {
  key: FieldKey;
  re: RegExp;
  maxLen?: number;
  kinds?: ControlKind[];
}

const TEXTISH: ControlKind[] = ["text", "textarea", "combobox"];
const CHOICE: ControlKind[] = ["select", "radio", "combobox", "checkbox"];

// Order matters: first match wins.
const RULES: Rule[] = [
  { key: "coverLetter", re: /cover letter/, kinds: ["file"] },
  { key: "resume", re: /resume|\bcv\b/, kinds: ["file"] },
  { key: "sponsorship", re: /sponsor/ },
  { key: "workAuth", re: /authori[sz]ed to work|legally (authorized|eligible|able) to work|work authori[sz]ation|right to work|eligible to work/ },
  { key: "relocate", re: /relocat/, maxLen: 100 },
  { key: "startDate", re: /start date|when can you start|earliest.*start|available to start|availability to start/, maxLen: 120 },
  { key: "salary", re: /salary|compensation expectation|desired (pay|compensation|salary)|expected (compensation|salary|pay)/, maxLen: 160 },
  { key: "howHeard", re: /how did you (hear|find|learn)|hear about (us|this)|^source$/, maxLen: 120 },
  { key: "eeoHispanic", re: /hispanic|latin[oax]/, kinds: CHOICE },
  { key: "eeoGender", re: /\bgender\b/, kinds: CHOICE },
  { key: "eeoRace", re: /\brace\b|ethnicity/, kinds: CHOICE },
  { key: "eeoVeteran", re: /veteran/, kinds: CHOICE },
  { key: "eeoDisability", re: /disabilit/, kinds: CHOICE },
  { key: "preferredName", re: /preferred (first )?name/, maxLen: 50 },
  { key: "firstName", re: /\bfirst name\b|given name/, maxLen: 40 },
  { key: "lastName", re: /\blast name\b|family name|surname/, maxLen: 40 },
  { key: "fullName", re: /^(full |legal |your )?(full )?name$/, maxLen: 30 },
  { key: "email", re: /e-?mail/, maxLen: 40, kinds: TEXTISH },
  // Text only: phone widgets (intl-tel-input) contain a dial-code search combobox that inherits the "Phone" label.
  { key: "phone", re: /phone|mobile/, maxLen: 40, kinds: ["text"] },
  { key: "linkedin", re: /linkedin/, maxLen: 60, kinds: TEXTISH },
  { key: "github", re: /github/, maxLen: 60, kinds: TEXTISH },
  { key: "website", re: /website|portfolio|personal (site|url)|other (url|link)/, maxLen: 60, kinds: TEXTISH },
  { key: "currentCompany", re: /current (company|employer)|^company$|^organization$|^employer$/, maxLen: 40 },
  { key: "currentTitle", re: /current (job )?title|current role|^title$/, maxLen: 40 },
  { key: "location", re: /^location|current location|^city|where are you (currently )?(located|based)/, maxLen: 60 },
  { key: "country", re: /^country( of residence)?$/, maxLen: 30 },
  { key: "school", re: /^school|university|college/, maxLen: 40 },
  { key: "degree", re: /^degree/, maxLen: 40 },
  { key: "discipline", re: /^(discipline|major|field of study|area of study)/, maxLen: 40 },
  { key: "yearsExperience", re: /years of (professional |relevant )?(software )?experience/, maxLen: 100, kinds: ["text", "select", "combobox"] },
];

export function cleanLabel(s: string): string {
  return s.replace(/[*✱]/g, " ").replace(/\(required\)/i, "").replace(/\s+/g, " ").trim();
}

export function classify(label: string, kind: ControlKind): FieldKey {
  const l = cleanLabel(label).toLowerCase();
  for (const r of RULES) {
    if (r.kinds && !r.kinds.includes(kind)) continue;
    if (r.maxLen && l.length > r.maxLen) continue;
    if (r.re.test(l)) return r.key;
  }
  if (kind === "textarea") return "question";
  const PROMPT = /^(tell us|tell me|describe|explain|share|walk us|give an example|please (describe|explain|share|tell|provide))|^(what|why|how)\b/;
  if (kind === "text" && (l.endsWith("?") || l.length > 50 || PROMPT.test(l))) return "question";
  return "unknown";
}

type Control = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;

function kindOf(el: Control): ControlKind | null {
  if (el instanceof HTMLTextAreaElement) return "textarea";
  if (el instanceof HTMLSelectElement) return "select";
  const t = (el.getAttribute("type") ?? "text").toLowerCase();
  if (el.getAttribute("role") === "combobox") return "combobox";
  if (t === "file") return "file";
  if (t === "radio") return "radio";
  if (t === "checkbox") return "checkbox";
  if (["text", "email", "tel", "url", "number", "search", ""].includes(t)) return "text";
  return null; // hidden, submit, button, date pickers, etc.
}

const CONTAINERS = [
  ".application-question", // lever
  ".field-wrapper", ".field", ".select__container", ".text-input-wrapper", // greenhouse (new + legacy)
  "[class*='fieldEntry']", ".ashby-application-form-field-entry", // ashby
  "fieldset",
].join(",");

const SPECIFIC_LABELS = ".application-label, .ashby-application-form-question-title, [class*='questionTitle']";

const CONTAINER_LABELS = [
  ".application-label", ".text", // lever
  "legend", "label", // generic / greenhouse
  ".ashby-application-form-question-title", "[class*='questionTitle']", // ashby
].join(",");

function text(el: Element | null | undefined): string {
  return el ? cleanLabel(el.textContent ?? "") : "";
}

export function labelFor(el: Control, doc: Document): string {
  const by = el.getAttribute("aria-labelledby");
  if (by) {
    const t = by.split(/\s+/).map((id) => text(doc.getElementById(id))).join(" ").trim();
    if (t) return t;
  }
  if (el.id) {
    const l = doc.querySelector(`label[for="${CSS.escape(el.id)}"]`);
    if (l && text(l)) return text(l);
  }
  // ATS-specific question titles are cleaner than a wrapping <label> (Lever wraps input + helper text).
  const specific = el.closest(CONTAINERS)?.querySelector(SPECIFIC_LABELS);
  if (specific && text(specific)) return text(specific);
  // Radios/checkboxes: the group question lives on the container, not the option label.
  const isOption = el instanceof HTMLInputElement && (el.type === "radio" || el.type === "checkbox");
  if (!isOption) {
    const wrap = el.closest("label");
    if (wrap && text(wrap)) return text(wrap);
  }
  const box = el.closest(CONTAINERS);
  if (box) {
    const l = box.querySelector(CONTAINER_LABELS);
    if (l && text(l)) return text(l);
  }
  return cleanLabel(el.getAttribute("aria-label") ?? el.getAttribute("placeholder") ?? el.getAttribute("name") ?? "");
}

function optionLabel(el: HTMLInputElement, doc: Document): string {
  if (el.id) {
    const l = doc.querySelector(`label[for="${CSS.escape(el.id)}"]`);
    if (l) return text(l);
  }
  return text(el.closest("label")) || el.value;
}

function isRequired(el: Control, doc: Document): boolean {
  if (el.required || el.getAttribute("aria-required") === "true") return true;
  const box = el.closest(CONTAINERS);
  const rawLabel =
    (el.id && doc.querySelector(`label[for="${CSS.escape(el.id)}"]`)?.textContent) ||
    box?.querySelector(CONTAINER_LABELS)?.textContent ||
    "";
  return /[*✱]/.test(rawLabel) || !!box?.querySelector(".required, [class*='required'], abbr[title='required']");
}

/** intl-tel-input's dial-code search box: an internal widget part, never a form question. */
const WIDGET_INTERNALS = ".iti__dropdown-content, .iti__country-container";

function isHidden(el: Element, kind: ControlKind): boolean {
  if (el.closest(`[hidden], [aria-hidden='true'], ${WIDGET_INTERNALS}`)) return true;
  const s = el.ownerDocument.defaultView?.getComputedStyle(el as HTMLElement);
  if (s?.display === "none" || s?.visibility === "hidden") return true;
  // Also catch display:none ancestors (Chrome only; absent in jsdom). Not for radios/checkboxes,
  // which custom-styled forms often hide behind their labels while still being the real control.
  return (kind === "text" || kind === "textarea" || kind === "combobox") && (el as HTMLElement).checkVisibility?.() === false;
}

/**
 * The whole react-select widget (control + menu) around a combobox input. Not a generic
 * "[class*=container]": react-select's inner "input-container"/"value-container" would match first.
 * Structure: container > control > value-container > (single-value, input-container > input).
 */
export function comboRoot(input: Element): Element | null {
  return input.closest(".select__container, .select-shell") ?? input.closest("[class*='control']")?.parentElement ?? null;
}

/** Selected-value display of a react-select-style combobox; its input only holds search text. */
const COMBO_VALUE = ".select__single-value, .select__multi-value, [class*='singleValue'], [class*='multiValue']";

function isFilled(el: Control): boolean {
  if (el instanceof HTMLInputElement && el.type === "file") return (el.files?.length ?? 0) > 0;
  if (el instanceof HTMLSelectElement) return el.selectedIndex > 0 || (el.value !== "" && el.options[0]?.value !== el.value);
  if (el.getAttribute("role") === "combobox" && comboRoot(el)?.querySelector(COMBO_VALUE)?.textContent?.trim()) return true;
  return el.value.trim() !== "";
}

/** File inputs often have a generic label ("Attach"); use id/name/nearby heading too. */
function fileHint(el: Control, label: string): string {
  const box = el.closest(CONTAINERS) ?? el.parentElement?.parentElement;
  const heading = box?.querySelector("label, legend, [class*='label'], h3, h4")?.textContent ?? "";
  return [label, el.id, el.getAttribute("name") ?? "", heading].join(" ").replace(/[_-]/g, " ");
}

let seq = 0;
function stamp(el: Element): string {
  let id = el.getAttribute(ATTR);
  if (!id) {
    id = `f${++seq}`;
    el.setAttribute(ATTR, id);
  }
  return id;
}

export function scanFields(root: ParentNode, doc: Document = document): ScannedField[] {
  const out: ScannedField[] = [];
  const seenGroups = new Set<string>();
  const controls = Array.from(root.querySelectorAll<Control>("input, textarea, select"));

  for (const el of controls) {
    const kind = kindOf(el);
    if (!kind) continue;
    // File inputs are routinely visually hidden behind "Attach" buttons; keep them.
    if (kind !== "file" && isHidden(el, kind)) continue;

    if (kind === "radio" || kind === "checkbox") {
      const name = el.getAttribute("name");
      const groupKey = name ? `${kind}:${name}` : null;
      if (groupKey && seenGroups.has(groupKey)) continue;
      const members = name
        ? Array.from(root.querySelectorAll<HTMLInputElement>(`input[type="${kind}"][name="${CSS.escape(name)}"]`))
        : [el as HTMLInputElement];
      if (groupKey) seenGroups.add(groupKey);
      const groupId = stamp(members[0]!);
      members.forEach((m) => m.setAttribute(ATTR, groupId));
      const label = labelFor(el, doc);
      out.push({
        id: groupId,
        key: classify(label, kind),
        kind,
        label,
        required: isRequired(el, doc),
        options: members.map((m) => optionLabel(m, doc)),
        filled: members.some((m) => m.checked),
      });
      continue;
    }

    const label = labelFor(el, doc);
    const max = (el as HTMLInputElement).maxLength;
    const classifyText = kind === "file" ? fileHint(el, label) : label;
    out.push({
      id: stamp(el),
      key: classify(classifyText, kind),
      kind,
      label,
      required: isRequired(el, doc),
      maxLength: max && max > 0 ? max : undefined,
      options: el instanceof HTMLSelectElement ? Array.from(el.options).map((o) => o.text.trim()).filter(Boolean) : undefined,
      filled: isFilled(el),
    });
  }
  return out;
}

export function findById(id: string, root: ParentNode = document): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(`[${ATTR}="${CSS.escape(id)}"]`));
}
