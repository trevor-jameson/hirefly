import { pressReleaseOpen, selectDriver, type SelectOps } from "./combobox.js";
import { ignoreCommonWidgets } from "./generic.js";
import type { AtsAdapter } from "./types.js";

/**
 * Greenhouse job boards (job-boards.greenhouse.io, legacy boards.greenhouse.io, EU hosts, embeds).
 * Verified live on a job-boards.greenhouse.io board, 2026-12-10; see test/fixtures/greenhouse-hydrated-*.
 */

/** Greenhouse's react-select build: classNamePrefix "select", wrapped in .select__container > .select-shell. */
const root = (el: Element) => el.closest(".select__container, .select-shell");
const OPTIONS = "[role='option'], .select__option";
const ops: SelectOps = {
  // Greenhouse controls menuIsOpen itself and opens on mouseup / ArrowDown keyup, not react-select's
  // own mousedown/keydown, so send press + release pairs.
  open: pressReleaseOpen({ root, optionSelector: OPTIONS }),
  root,
  optionSelector: OPTIONS,
  valueSelector: ".select__single-value, .select__multi-value",
};

export const greenhouseSelect = selectDriver("greenhouse-react-select", ops, (el) => el.getAttribute("role") === "combobox" && !!root(el));

export const greenhouse: AtsAdapter = {
  id: "greenhouse",
  matches: (host) => /(^|\.)greenhouse\.io$/.test(host),
  containers: [".field-wrapper", ".field", ".select__container", ".text-input-wrapper", "fieldset"].join(","),
  specificLabels: null,
  containerLabels: "legend, label",
  ignore: ignoreCommonWidgets,
  widgets: [greenhouseSelect],
};
