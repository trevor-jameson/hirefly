import { ashby } from "./ashby.js";
import { generic, genericSelect } from "./generic.js";
import { greenhouse } from "./greenhouse.js";
import { lever } from "./lever.js";
import type { AtsAdapter, WidgetDriver } from "./types.js";

export type { AtsAdapter, WidgetDriver } from "./types.js";
export { ashby, generic, greenhouse, lever };

const ADAPTERS: AtsAdapter[] = [greenhouse, lever, ashby];

export function adapterFor(host: string): AtsAdapter {
  return ADAPTERS.find((a) => a.matches(host)) ?? generic;
}

/** The adapter's driver for this control, if it is a custom widget. */
export function customDriver(adapter: AtsAdapter, el: Element): WidgetDriver | undefined {
  return adapter.widgets.find((w) => w.detect(el));
}

/** The driver that operates a combobox: the adapter's own, or the generic one. */
export function driverFor(adapter: AtsAdapter, el: Element): WidgetDriver {
  return customDriver(adapter, el) ?? genericSelect;
}
