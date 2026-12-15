import { z } from "zod";
import { and, eq, gte } from "drizzle-orm";
import { ingestedMessages } from "@cjs/core";
import { MODELS } from "@cjs/service/llm";
import type { RawPosting, Source, SourceBatch, SourceContext } from "../types.js";

/**
 * Shared Gmail fetch for alert-email sources. Headless Claude with the Gmail connector (read tools
 * only) searches the sender, reads each unseen message and extracts postings into a fixed schema.
 * The mailbox is never modified; processed message ids live in `ingested_messages`.
 *
 * A new email source = a spec: sender query plus extraction notes for that sender's format.
 */

/** claude.ai connector tool prefix as seen by headless `claude -p`. Override if the connector is renamed. */
const GMAIL = process.env.CJS_GMAIL_TOOL_PREFIX ?? "mcp__claude_ai_Gmail__";
export const GMAIL_READ_TOOLS = ["search_threads", "get_thread", "get_message"].map((t) => GMAIL + t);

export const ExtractedPosting = z.object({
  title: z.string(),
  company: z.string(),
  location: z.string().nullable(),
  url: z.string(),
  salary: z.string().nullable(),
});
export type ExtractedPosting = z.infer<typeof ExtractedPosting>;

export const EmailExtraction = z.object({
  /** False when the model had no Gmail tools: an error, not an empty inbox. */
  gmailAvailable: z.boolean(),
  messages: z.array(
    z.object({
      messageId: z.string(),
      /** ISO 8601 */
      receivedAt: z.string().nullable(),
      postings: z.array(ExtractedPosting),
    }),
  ),
});

export interface EmailSourceSpec {
  id: string;
  /** Gmail search, without the date bound (added from `lookbackDays`). */
  query: string;
  lookbackDays?: number;
  /** Sender-specific notes on where postings sit in the email and what to skip. */
  instructions: string;
  /** Final per-posting cleanup (canonical URL, external id). Return null to drop. */
  normalize(p: ExtractedPosting): RawPosting | null;
  /** Mailbox the alerts arrive in, stated in the prompt so the wrong account fails loudly. */
  mailbox?: string;
}

const SYSTEM = `You extract job postings from job-alert emails in the user's Gmail. Use only the Gmail read tools. Never send, draft, label, archive or delete anything. Respond only via the structured output.

Copy every field exactly as it appears in the email; do not infer, complete or reword. Use null for a field the email doesn't show. Return every message you read, including ones with zero postings. Set gmailAvailable to false (and return no messages) if you have no Gmail search tool.`;

export function buildPrompt(spec: EmailSourceSpec, seen: string[]): string {
  const days = spec.lookbackDays ?? 2;
  return [
    spec.mailbox ? `Mailbox: ${spec.mailbox}. If the connected Gmail account is a different address, return no messages.` : "",
    `Search Gmail for: ${spec.query} newer_than:${days}d`,
    seen.length ? `Skip these message ids (already processed): ${seen.join(", ")}` : "",
    "Read each remaining message in full and extract every job posting in it.",
    `Format notes for this sender:\n${spec.instructions}`,
  ]
    .filter(Boolean)
    .join("\n\n");
}

export function emailSource(spec: EmailSourceSpec): Source {
  return {
    id: spec.id,
    async fetch(ctx: SourceContext): Promise<SourceBatch> {
      const days = spec.lookbackDays ?? 2;
      const since = new Date(ctx.now.getTime() - (days + 1) * 86_400_000);
      const seen = new Set(
        ctx.db
          .select({ id: ingestedMessages.messageId })
          .from(ingestedMessages)
          .where(and(eq(ingestedMessages.source, spec.id), gte(ingestedMessages.ingestedAt, since)))
          .all()
          .map((r) => r.id),
      );

      const { data } = await ctx.llm({
        model: MODELS.triage,
        system: SYSTEM,
        prompt: buildPrompt(spec, [...seen]),
        schema: EmailExtraction,
        tools: "connectors",
        allowedTools: GMAIL_READ_TOOLS,
        timeoutMs: 300_000,
        retries: 1,
      });

      if (!data.gmailAvailable) throw new Error("Gmail connector tools unavailable to headless claude");
      const messages = data.messages.filter((m) => !seen.has(m.messageId));
      const postings = messages.flatMap((m) =>
        m.postings.flatMap((p) => {
          const r = spec.normalize(p);
          return r ? [{ ...r, postedAt: r.postedAt ?? (m.receivedAt ? new Date(m.receivedAt) : null) }] : [];
        }),
      );
      ctx.log(`${spec.id}: ${messages.length} new message(s), ${postings.length} posting(s)`);

      return {
        postings,
        commit() {
          for (const m of messages) {
            const at = m.receivedAt ? new Date(m.receivedAt) : null;
            ctx.db
              .insert(ingestedMessages)
              .values({ source: spec.id, messageId: m.messageId, receivedAt: at && !isNaN(+at) ? at : null, postings: m.postings.length })
              .onConflictDoNothing()
              .run();
          }
        },
      };
    },
  };
}
