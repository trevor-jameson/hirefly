import { and, eq, inArray, isNull } from "drizzle-orm";
import { discoveryInbox } from "@cjs/core";
import type { RawPosting, Source } from "../types.js";

/**
 * A push source: reads what the collector extension stored in `discovery_inbox` for this board.
 * `parse` turns one raw payload into a posting (null, or a throw, drops it; it is still marked consumed).
 * Rows are marked consumed only in `commit`, so a dry run or a crash leaves them for the next run.
 */
export function inboxSource(id: string, parse: (payload: unknown) => RawPosting | null): Source {
  return {
    id,
    async fetch({ db, log }) {
      const rows = db.select().from(discoveryInbox).where(and(eq(discoveryInbox.source, id), isNull(discoveryInbox.consumedAt))).all();
      const postings: RawPosting[] = [];
      for (const r of rows) {
        try {
          const p = parse(r.payload);
          if (p) postings.push(p);
        } catch (e) {
          log(`${id}: skipping inbox row ${r.externalId}: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
      return {
        postings,
        commit() {
          if (!rows.length) return;
          db.update(discoveryInbox)
            .set({ consumedAt: new Date() })
            .where(inArray(discoveryInbox.id, rows.map((r) => r.id)))
            .run();
        },
      };
    },
  };
}
