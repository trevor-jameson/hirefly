import { setNativeValue, sleep, waitFor } from "../dom.js";
import { candidates, matchOption, type Want } from "../match.js";
import type { WidgetDriver } from "./types.js";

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

/** How one searchable-select implementation behaves. Each ATS adapter supplies its own. */
export interface SelectOps {
  /** Open the menu. */
  open(input: HTMLInputElement): void;
  /** The widget around the input (control + menu), used to scope options and read the value. */
  root(input: Element): Element | null;
  /** Selector for an option row. */
  optionSelector: string;
  /** Selector for the element that shows the chosen value (the input only holds search text). */
  valueSelector: string;
}

/**
 * Options belonging to this widget only. Never search the whole document: other widgets keep
 * hidden option nodes in the page (Greenhouse's phone dial-code picker has ~244, "Isle of Man+44").
 * aria-controls names the listbox while the menu is open; otherwise use the widget's root.
 */
export function widgetOptions(input: HTMLElement, ops: Pick<SelectOps, "root" | "optionSelector">): HTMLElement[] {
  const lbId = input.getAttribute("aria-controls") || input.getAttribute("aria-owns");
  const scope: ParentNode | null = (lbId && input.ownerDocument.getElementById(lbId)) || ops.root(input);
  if (!scope) return [];
  return Array.from(scope.querySelectorAll<HTMLElement>(ops.optionSelector)).filter(
    // checkVisibility is Chrome-only (absent in jsdom); there it also catches display:none ancestors.
    (o) => !o.closest("[hidden], [aria-hidden='true']") && (o.checkVisibility?.() ?? true),
  );
}

/**
 * The shared algorithm for searchable dropdowns: open, then
 * - short list (≤15 options): match what's visible; never type, never wait;
 * - long local list: type each candidate query, 300 ms each;
 * - remote search (menu empty until typing): one query, the top-priority candidate, 3 s.
 * Results are always matched against all candidates in priority order.
 */
export async function searchSelect(input: HTMLInputElement, want: Want, ops: SelectOps): Promise<boolean> {
  const options = () => widgetOptions(input, ops);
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

  ops.open(input);
  const initial =
    (await waitFor(() => {
      const o = options();
      return o.length ? o : null;
    }, OPEN_TIMEOUT_MS)) ?? [];

  if (initial.length > 0 && initial.length <= 15) {
    const i = matchOption(texts(initial), want);
    return i >= 0 ? pick(initial[i]!) : close();
  }

  // The top-priority candidate is the site's own wording (e.g. "Rockville, Maryland, United
  // States"), which works whether the backend is a geocoder or a plain substring filter.
  const remote = initial.length === 0;
  const firstString = candidates(want).find((c): c is string => typeof c === "string");
  const queries = remote ? (firstString ? [firstString] : []) : searchQueries(want);
  for (const q of queries) {
    setNativeValue(input, q, { blur: false });
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })); // ensure menu is open
    const hit = await waitFor(() => {
      const opts = options();
      const i = matchOption(texts(opts), want);
      return i >= 0 ? opts[i] : null;
    }, remote ? REMOTE_SEARCH_TIMEOUT_MS : LOCAL_SEARCH_TIMEOUT_MS);
    if (hit) return pick(hit);
  }
  setNativeValue(input, "", { blur: false });
  return close();
}

/** Mouse press + release on the control, then ArrowDown press + release if nothing opened. */
export function pressReleaseOpen(ops: Pick<SelectOps, "root" | "optionSelector">) {
  return (input: HTMLInputElement) => {
    const control = (input.closest("[class*='control']") as HTMLElement | null) ?? input;
    input.focus();
    control.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
    control.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, cancelable: true, button: 0 }));
    if (!widgetOptions(input, ops).length) {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", keyCode: 40, bubbles: true }));
      input.dispatchEvent(new KeyboardEvent("keyup", { key: "ArrowDown", keyCode: 40, bubbles: true }));
    }
  };
}

/** Build a WidgetDriver for one searchable-select implementation. */
export function selectDriver(name: string, ops: SelectOps, detect: (el: Element) => boolean): WidgetDriver {
  return {
    name,
    detect,
    isFilled: (el) => !!ops.root(el)?.querySelector(ops.valueSelector)?.textContent?.trim() || ((el as HTMLInputElement).value ?? "").trim() !== "",
    fill: (el, want) => searchSelect(el as HTMLInputElement, want, ops),
  };
}
