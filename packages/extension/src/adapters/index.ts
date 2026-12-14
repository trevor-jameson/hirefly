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

/** The driver that operates a custom control, or the generic one. */
export function driverFor(adapter: AtsAdapter, el: Element): WidgetDriver {
  return adapter.widgets.find((w) => w.detect(el)) ?? genericSelect;
}
