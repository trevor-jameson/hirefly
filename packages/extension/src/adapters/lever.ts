import { genericSelect, ignoreCommonWidgets } from "./generic.js";
import type { AtsAdapter } from "./types.js";

/** Lever (jobs.lever.co). Selectors from the static fixture; not yet verified on a live, hydrated page. */
export const lever: AtsAdapter = {
  id: "lever",
  matches: (host) => /(^|\.)lever\.co$/.test(host),
  containers: ".application-question, fieldset",
  specificLabels: ".application-label",
  containerLabels: ".application-label, .text, legend, label",
  ignore: ignoreCommonWidgets,
  widgets: [genericSelect],
};
