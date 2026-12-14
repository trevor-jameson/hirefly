import { genericSelect, ignoreCommonWidgets } from "./generic.js";
import type { AtsAdapter } from "./types.js";

/** Ashby (jobs.ashbyhq.com). Not yet verified live; yes/no button questions still unsupported. */
export const ashby: AtsAdapter = {
  id: "ashby",
  matches: (host) => host === "jobs.ashbyhq.com",
  containers: "[class*='fieldEntry'], .ashby-application-form-field-entry, fieldset",
  specificLabels: ".ashby-application-form-question-title, [class*='questionTitle']",
  containerLabels: ".ashby-application-form-question-title, [class*='questionTitle'], legend, label",
  ignore: ignoreCommonWidgets,
  widgets: [genericSelect],
};
