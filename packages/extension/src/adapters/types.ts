import type { Want } from "../match.js";
import type { Ats } from "../types.js";

/**
 * Operates one kind of custom control (a react-select build, a yes/no button group, …).
 * Board-specific behavior lives here so a fix for one ATS can't change another.
 */
export interface WidgetDriver {
  name: string;
  /** Is this element (a scanned control) one this driver operates? */
  detect(el: Element): boolean;
  /** Has the user (or a fill) already given this control a value? */
  isFilled(el: Element): boolean;
  /** Choose the best option for `want`. Resolves false if nothing matched. */
  fill(el: HTMLElement, want: Want): Promise<boolean>;
}

/**
 * Everything that differs between job boards. Classification, value choice, option matching and
 * the React-safe setters are shared and live outside the adapters.
 */
export interface AtsAdapter {
  id: Ats | "generic";
  /** Hostname check; the content script only runs on hosts listed in manifest.json. */
  matches(host: string): boolean;
  /** Selector for one question's wrapper. */
  containers: string;
  /** Question-title selectors preferred over any wrapping <label> (cleaner on Lever/Ashby). */
  specificLabels: string | null;
  /** Label selectors searched inside a container as a fallback. */
  containerLabels: string;
  /** Controls that belong to a widget's internals, never a question. */
  ignore(el: Element): boolean;
  /** Real controls a widget library hides visually (select2's <select>); scanned despite looking hidden. */
  scanHidden?(el: Element): boolean;
  /** The element holding one radio/checkbox question's options, where they don't share a name
   * (Ashby names each checkbox after its own option). Default: group by name. */
  choiceGroup?(el: Element): Element | null;
  /** Tried in order on every control; the first whose detect() matches operates it. Unmatched
   * comboboxes fall back to the generic searchable-select driver; other kinds use the built-in setters. */
  widgets: WidgetDriver[];
}
