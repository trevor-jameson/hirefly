import type { CollectMode, CollectProgress, CollectResult, InboxItem, PushResult } from "./collect.js";

/** Messages between the injected page script and the background worker. */
export type PageMessage =
  | { type: "push"; source: string; items: InboxItem[] }
  | ({ type: "progress"; mode: CollectMode } & CollectProgress)
  | { type: "done"; source: string; mode: CollectMode; result: CollectResult }
  | { type: "failed"; error: string };

export type PushResponse = PushResult | { error: string };
