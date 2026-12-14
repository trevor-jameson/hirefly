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
  /** Tried in order; the first whose detect() matches operates the control. */
  widgets: WidgetDriver[];
}
