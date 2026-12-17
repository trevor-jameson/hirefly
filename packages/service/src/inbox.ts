import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { and, eq, inArray } from "drizzle-orm";
import { discoveryInbox, type DB } from "@cjs/core";

/**
 * Inbox for push sources: boards the cron can't fetch (bot protection), collected by the collector
 * extension while the user has the board open. Rows are stored raw; the board's discovery source
 * parses them. This endpoint is the only link between the collector and the discovery pipeline.
 */

export const InboxPush = z.object({
  source: z.string().regex(/^[a-z][a-z0-9_]{1,30}$/),
  items: z
    .array(z.object({ externalId: z.string().min(1).max(200), payload: z.record(z.string(), z.unknown()) }))
    .max(100),
});

export interface InboxResult {
  received: number;
  inserted: number;
  /** externalIds already in the inbox before this push. The collector stops paging when it sees any. */
  known: string[];
}

export function pushInbox(db: DB, body: z.infer<typeof InboxPush>): InboxResult {
  const ids = [...new Set(body.items.map((i) => i.externalId))];
  const known = ids.length
    ? db
        .select({ id: discoveryInbox.externalId })
        .from(discoveryInbox)
        .where(and(eq(discoveryInbox.source, body.source), inArray(discoveryInbox.externalId, ids)))
        .all()
        .map((r) => r.id)
    : [];
  const seen = new Set(known);
  let inserted = 0;
  for (const item of body.items) {
    if (seen.has(item.externalId)) continue;
    seen.add(item.externalId);
    db.insert(discoveryInbox).values({ source: body.source, externalId: item.externalId, payload: item.payload }).onConflictDoNothing().run();
    inserted++;
  }
  return { received: body.items.length, inserted, known };
}

export function registerInbox(app: FastifyInstance, db: DB) {
  app.post("/discovery/inbox", async (req) => pushInbox(db, InboxPush.parse(req.body)));
}
