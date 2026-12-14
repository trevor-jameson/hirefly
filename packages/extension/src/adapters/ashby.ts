import { sleep } from "../dom.js";
import { matchOption } from "../match.js";
import { genericSelect, ignoreCommonWidgets } from "./generic.js";
import type { AtsAdapter, WidgetDriver } from "./types.js";

/**
 * Ashby yes/no questions (verified live 2026-12-14): two <button>s ("Yes", "No") with aria-pressed,
 * over a display:none checkbox that the scanner reports as the control. A click selects.
 */
const yesNoBox = (el: Element) => el.closest(".ashby-application-form-input-yesno");
const yesNoButtons = (el: Element) => Array.from(yesNoBox(el)?.querySelectorAll<HTMLButtonElement>("button") ?? []);

export const ashbyYesNo: WidgetDriver = {
  name: "ashby-yes-no",
  detect: (el) => !!yesNoBox(el),
  isFilled: (el) => yesNoButtons(el).some((b) => b.getAttribute("aria-pressed") === "true"),
  async fill(el, want) {
    const buttons = yesNoButtons(el);
    const i = matchOption(buttons.map((b) => b.textContent ?? ""), want);
    if (i < 0) return false;
    buttons[i]!.click();
    await sleep(50);
    return buttons[i]!.getAttribute("aria-pressed") === "true";
  },
};

/** Ashby (jobs.ashbyhq.com). Verified on a live, hydrated page (Method) 2026-12-14. */
export const ashby: AtsAdapter = {
  id: "ashby",
  matches: (host) => host === "jobs.ashbyhq.com",
  containers: "[class*='fieldEntry'], .ashby-application-form-field-entry, fieldset",
  specificLabels: ".ashby-application-form-question-title, [class*='questionTitle']",
  containerLabels: ".ashby-application-form-question-title, [class*='questionTitle'], legend, label",
  // "Autofill from resume" uploader: not the application's resume field; an upload there starts Ashby's resume parse.
  ignore: (el) => ignoreCommonWidgets(el) || !!el.closest(".ashby-application-form-autofill-uploader"),
  // The yes/no widget's checkbox is display:none, but it's the control the scanner reports.
  scanHidden: (el) => !!yesNoBox(el),
  // Checkbox-group options each carry their own name.
  choiceGroup: (el) => el.closest(".ashby-application-form-input-checkbox-group, .ashby-application-form-input-radio-group"),
  widgets: [ashbyYesNo, genericSelect],
};
