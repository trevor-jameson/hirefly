import type { Collector } from "../collect.js";
import { jobanniCollector } from "./jobanni.js";

/** Registered collectors, one per push board. Each id must match an `inboxSource` in packages/discovery. */
export const COLLECTORS: Collector[] = [jobanniCollector];

export function collectorFor(url: URL | string): Collector | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  return COLLECTORS.find((c) => c.matches(u)) ?? null;
}
