import { setNativeValue, sleep, waitFor } from "../dom.js";
import { candidates, matchOption } from "../match.js";
import { REMOTE_SEARCH_TIMEOUT_MS } from "./combobox.js";
import { genericSelect, ignoreCommonWidgets, isSelect2Native } from "./generic.js";
import type { AtsAdapter, WidgetDriver } from "./types.js";

/**
 * Lever's "Current location" autocomplete (jQuery, /js/retrieveLocations.js), verified live 2026-12-14:
 * - search runs on keydown (not input), debounced 500 ms, then renders `.dropdown-location` rows
 *   like "Boston, MA, USA";
 * - a row is chosen on mousedown, which writes the text and the hidden selectedLocation JSON;
 * - blur while the dropdown is showing clears both, so a plain text fill always ends up empty.
 */
const locationField = (el: Element) => el.closest(".application-field") ?? el.parentElement;
const selectedLocation = (el: Element) => locationField(el)?.querySelector<HTMLInputElement>("input[name='selectedLocation']") ?? null;

export const leverLocation: WidgetDriver = {
  name: "lever-location",
  detect: (el) => el.matches("input.location-input"),
  isFilled: (el) => (selectedLocation(el)?.value ?? "").trim() !== "",
  async fill(el, want) {
    const input = el as HTMLInputElement;
    // The profile's own short form ("City, ST") is what Lever's search expects; matching then
    // tries every candidate, and "City, ST" prefix-matches the row "City, ST, USA".
    const query = candidates(want)
      .filter((c): c is string => typeof c === "string")
      .sort((a, b) => a.length - b.length)[0];
    if (!query) return false;
    setNativeValue(input, query, { blur: false });
    input.dispatchEvent(new KeyboardEvent("keydown", { key: query.slice(-1), bubbles: true }));
    const rows = () => Array.from(locationField(input)?.querySelectorAll<HTMLElement>(".dropdown-location") ?? []);
    const hit = await waitFor(() => {
      const r = rows();
      const i = matchOption(r.map((x) => x.textContent ?? ""), want);
      return i >= 0 ? r[i] : null;
    }, REMOTE_SEARCH_TIMEOUT_MS);
    if (!hit) {
      setNativeValue(input, "", { blur: true });
      return false;
    }
    hit.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
    await sleep(50);
    return leverLocation.isFilled(input);
  },
};

/** Lever (jobs.lever.co). Verified on a live, hydrated page (Wealthfront) 2026-12-14. */
export const lever: AtsAdapter = {
  id: "lever",
  matches: (host) => /(^|\.)lever\.co$/.test(host),
  containers: ".application-question, fieldset",
  specificLabels: ".application-label",
  containerLabels: ".application-label, .text, legend, label",
  ignore: ignoreCommonWidgets,
  scanHidden: isSelect2Native,
  widgets: [leverLocation, genericSelect],
};
