import type { CollectProgress, CollectResult, InboxItem, PushResult } from "./collect.js";

/** Messages between the injected page script and the background worker. */
export type PageMessage =
  | { type: "push"; source: string; items: InboxItem[] }
  | ({ type: "progress" } & CollectProgress)
  | { type: "done"; source: string; result: CollectResult }
  | { type: "failed"; error: string };

export type PushResponse = PushResult | { error: string };
