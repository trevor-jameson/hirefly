import { pressReleaseOpen, selectDriver, type SelectOps } from "./combobox.js";
import type { AtsAdapter } from "./types.js";

/**
 * Fallback for boards without their own adapter, and the default behavior Lever/Ashby start from.
 * Its selectors are the union of every board's, which is what all boards used before adapters.
 */

/** intl-tel-input (phone dial-code picker, a common library): its search box is never a question. */
export const ignoreCommonWidgets = (el: Element) => !!el.closest(".iti__dropdown-content, .iti__country-container");

/** select2 (a jQuery library) hides the real <select> with aria-hidden behind its own widget. The
 * <select> is still the control to read and set: a native value + change event updates select2. */
export const isSelect2Native = (el: Element) => el instanceof HTMLSelectElement && el.classList.contains("select2-hidden-accessible");

/** react-select style widget root: container > control > value-container > input-container > input. */
const root = (el: Element) => el.closest(".select__container, .select-shell") ?? el.closest("[class*='control']")?.parentElement ?? null;
const OPTIONS = "[role='option'], .select__option";
const ops: SelectOps = {
  // Not verified off Greenhouse: tailor per board once its live behavior is known.
  open: pressReleaseOpen({ root, optionSelector: OPTIONS }),
  root,
  optionSelector: OPTIONS,
  valueSelector: ".select__single-value, .select__multi-value, [class*='singleValue'], [class*='multiValue']",
};

export const genericSelect = selectDriver("generic-searchable-select", ops, (el) => el.getAttribute("role") === "combobox");

export const GENERIC_CONTAINERS = [
  ".application-question", // lever
  ".field-wrapper", ".field", ".select__container", ".text-input-wrapper", // greenhouse (new + legacy)
  "[class*='fieldEntry']", ".ashby-application-form-field-entry", // ashby
  "fieldset",
].join(",");

export const generic: AtsAdapter = {
  id: "generic",
  matches: () => true,
  containers: GENERIC_CONTAINERS,
  specificLabels: ".application-label, .ashby-application-form-question-title, [class*='questionTitle']",
  containerLabels: [
    ".application-label", ".text", // lever
    "legend", "label", // generic / greenhouse
    ".ashby-application-form-question-title", "[class*='questionTitle']", // ashby
  ].join(","),
  ignore: ignoreCommonWidgets,
  scanHidden: isSelect2Native,
  widgets: [genericSelect],
};
