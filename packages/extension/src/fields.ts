import { adapterFor, customDriver, driverFor, type AtsAdapter } from "./adapters/index.js";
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
  { key: "relocate", re: /^(?!.*(assistance|package|reimburs|stipend)).*relocat/, maxLen: 100 },
  // Choice questions may run long: "…Are you currently commutable distance or interested in relocating to one of these locations?"
  { key: "relocate", re: /^(?!.*(assistance|package|reimburs|stipend)).*relocat/, maxLen: 300, kinds: ["radio", "select", "checkbox", "combobox"] },
  // "This position is based in NYC. Are you … able to commute into the NYC office 2x a week?" Postings word
  // this freely; fill.ts answers only when the label names the variant's city.
  { key: "commute", re: /commut|\bbased (in|out of)\b.*\b(able|willing|open) to\b|\bbased (in|out of)\b.*\b(can|could|would) you\b/, kinds: ["radio", "select", "combobox"] },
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
  { key: "officeLocation", re: /(location|office)s? (are you|you are|you're) applying (for|to)|which office|preferred office|office location/, maxLen: 60, kinds: ["select", "radio", "combobox"] },
  { key: "location", re: /^location|current location|^city|where are you (currently )?(located|based)/, maxLen: 60 },
  { key: "country", re: /^country( of residence)?$/, maxLen: 30 },
  { key: "school", re: /^school|university|college/, maxLen: 40 },
  { key: "degree", re: /^degree|highest (level of )?(education|degree)|education(al)? (level|completed)|level of education/, maxLen: 40 },
  { key: "discipline", re: /^discipline|\bmajor\b|field of study|area of study/, maxLen: 40 },
  { key: "earlyStage", re: /series [a-e]\b|early[- ]stage (company|startup)|start-?up (company|experience|environment)|worked (at|for) an? (early[- ]stage )?start-?up/, maxLen: 120, kinds: ["radio", "select", "checkbox", "combobox"] },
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

function text(el: Element | null | undefined): string {
  return el ? cleanLabel(el.textContent ?? "") : "";
}

export function labelFor(el: Control, doc: Document, a: AtsAdapter): string {
  const by = el.getAttribute("aria-labelledby");
  if (by) {
    const t = by.split(/\s+/).map((id) => text(doc.getElementById(id))).join(" ").trim();
    if (t) return t;
  }
  // Radios/checkboxes: the group question lives on the container, not the option label.
  const isOption = el instanceof HTMLInputElement && (el.type === "radio" || el.type === "checkbox");
  const forLabel = el.id ? doc.querySelector(`label[for="${CSS.escape(el.id)}"]`) : null;
  if (!isOption && forLabel && text(forLabel)) return text(forLabel);
  // ATS-specific question titles are cleaner than a wrapping <label> (Lever wraps input + helper text).
  const specific = a.specificLabels ? el.closest(a.containers)?.querySelector(a.specificLabels) : null;
  if (specific && text(specific)) return text(specific);
  if (!isOption) {
    const wrap = el.closest("label");
    if (wrap && text(wrap)) return text(wrap);
  }
  const box = el.closest(a.containers);
  if (box) {
    const l = box.querySelector(a.containerLabels);
    if (l && text(l)) return text(l);
  }
  // A lone checkbox ("I agree") is labeled by its own <label for>.
  if (forLabel && text(forLabel)) return text(forLabel);
  return cleanLabel(el.getAttribute("aria-label") ?? el.getAttribute("placeholder") ?? el.getAttribute("name") ?? "");
}

function optionLabel(el: HTMLInputElement, doc: Document): string {
  if (el.id) {
    const l = doc.querySelector(`label[for="${CSS.escape(el.id)}"]`);
    if (l) return text(l);
  }
  return text(el.closest("label")) || el.value;
}

function isRequired(el: Control, doc: Document, a: AtsAdapter): boolean {
  if (el.required || el.getAttribute("aria-required") === "true") return true;
  const box = el.closest(a.containers);
  const rawLabel =
    (el.id && doc.querySelector(`label[for="${CSS.escape(el.id)}"]`)?.textContent) ||
    box?.querySelector(a.containerLabels)?.textContent ||
    "";
  return /[*✱]/.test(rawLabel) || !!box?.querySelector(".required, [class*='required'], abbr[title='required']");
}

function isHidden(el: Element, kind: ControlKind, a: AtsAdapter): boolean {
  if (a.scanHidden?.(el)) return false;
  if (el.closest("[hidden], [aria-hidden='true']") || a.ignore(el)) return true;
  const s = el.ownerDocument.defaultView?.getComputedStyle(el as HTMLElement);
  if (s?.display === "none" || s?.visibility === "hidden") return true;
  // Also catch display:none ancestors (Chrome only; absent in jsdom). Not for radios/checkboxes,
  // which custom-styled forms often hide behind their labels while still being the real control.
  return (kind === "text" || kind === "textarea" || kind === "combobox") && (el as HTMLElement).checkVisibility?.() === false;
}

function isFilled(el: Control, a: AtsAdapter): boolean {
  if (el instanceof HTMLInputElement && el.type === "file") return (el.files?.length ?? 0) > 0;
  const custom = customDriver(a, el);
  if (custom) return custom.isFilled(el);
  if (el instanceof HTMLSelectElement) return el.selectedIndex > 0 || (el.value !== "" && el.options[0]?.value !== el.value);
  if (el.getAttribute("role") === "combobox") return driverFor(a, el).isFilled(el);
  return el.value.trim() !== "";
}

/** File inputs often have a generic label ("Attach"); use id/name/nearby heading too. */
function fileHint(el: Control, label: string, a: AtsAdapter): string {
  const box = el.closest(a.containers) ?? el.parentElement?.parentElement;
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

/** Scan with the adapter for `doc`'s host (generic when unknown); pass one to override. */
export function scanFields(root: ParentNode, doc: Document = document, a: AtsAdapter = adapterFor(doc.location?.hostname ?? "")): ScannedField[] {
  const out: ScannedField[] = [];
  const seenGroups = new Set<string>();
  const seenGroupEls = new Set<Element>();
  const controls = Array.from(root.querySelectorAll<Control>("input, textarea, select"));

  for (const el of controls) {
    const kind = kindOf(el);
    if (!kind) continue;
    // File inputs are routinely visually hidden behind "Attach" buttons; keep them unless ignored.
    if (kind === "file" ? a.ignore(el) : isHidden(el, kind, a)) continue;

    if (kind === "radio" || kind === "checkbox") {
      const name = el.getAttribute("name");
      const group = a.choiceGroup?.(el) ?? null;
      if (group && seenGroupEls.has(group)) continue;
      const groupKey = !group && name ? `${kind}:${name}` : null;
      if (groupKey && seenGroups.has(groupKey)) continue;
      const members = group
        ? Array.from(group.querySelectorAll<HTMLInputElement>(`input[type="${kind}"]`))
        : name
          ? Array.from(root.querySelectorAll<HTMLInputElement>(`input[type="${kind}"][name="${CSS.escape(name)}"]`))
          : [el as HTMLInputElement];
      if (group) seenGroupEls.add(group);
      if (groupKey) seenGroups.add(groupKey);
      const groupId = stamp(members[0]!);
      members.forEach((m) => m.setAttribute(ATTR, groupId));
      const label = labelFor(el, doc, a);
      out.push({
        id: groupId,
        key: classify(label, kind),
        kind,
        label,
        required: isRequired(el, doc, a),
        options: members.map((m) => optionLabel(m, doc)),
        filled: customDriver(a, el)?.isFilled(el) ?? members.some((m) => m.checked),
      });
      continue;
    }

    const label = labelFor(el, doc, a);
    const max = (el as HTMLInputElement).maxLength;
    const classifyText = kind === "file" ? fileHint(el, label, a) : label;
    out.push({
      id: stamp(el),
      key: classify(classifyText, kind),
      kind,
      label,
      required: isRequired(el, doc, a),
      maxLength: max && max > 0 ? max : undefined,
      options: el instanceof HTMLSelectElement ? Array.from(el.options).map((o) => o.text.trim()).filter(Boolean) : undefined,
      filled: isFilled(el, a),
    });
  }
  return out;
}

/** Choice controls the user must answer if a fill left them empty: a pick, not free text. */
const CHOICE_KINDS: ControlKind[] = ["select", "radio", "checkbox", "combobox"];

/**
 * The side panel's "Needs you" list: unrecognized fields, plus required choice questions still
 * empty (no profile value, an office that isn't the variant's, no matching option).
 * Free-text questions are listed separately, for the answer engine.
 */
export function needsYou(fields: ScannedField[]): ScannedField[] {
  return fields.filter((f) => !f.filled && (f.key === "unknown" || (f.required && f.key !== "question" && CHOICE_KINDS.includes(f.kind))));
}

export function findById(id: string, root: ParentNode = document): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(`[${ATTR}="${CSS.escape(id)}"]`));
}
