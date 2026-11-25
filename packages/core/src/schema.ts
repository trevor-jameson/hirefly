import { sql } from "drizzle-orm";
import { integer, real, sqliteTable, text, uniqueIndex, index } from "drizzle-orm/sqlite-core";

const now = sql`(unixepoch() * 1000)`;
const ts = (name: string) => integer(name, { mode: "timestamp_ms" });

export const ATS = ["greenhouse", "lever", "ashby", "other"] as const;
export const JOB_SOURCES = ["greenhouse", "lever", "ashby", "hn", "yc", "builtin", "linkedin_alert", "manual"] as const;
export const WORK_MODES = ["onsite", "hybrid", "remote", "unknown"] as const;
export const TRIAGE = ["pending", "rejected", "passed"] as const;
export const JOB_STATUS = ["new", "queued", "dismissed", "applied"] as const;
export const APP_STATUS = ["applied", "screen", "interview", "offer", "rejected", "withdrawn", "ghosted"] as const;
export const EVENT_TYPES = ["email", "calendar", "status_change", "note"] as const;

export const companies = sqliteTable(
  "companies",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    name: text("name").notNull(),
    ats: text("ats", { enum: ATS }).notNull().default("other"),
    atsToken: text("ats_token"),
    blocked: integer("blocked", { mode: "boolean" }).notNull().default(false),
    blockReason: text("block_reason"),
    notes: text("notes"),
    createdAt: ts("created_at").notNull().default(now),
  },
  (t) => [uniqueIndex("companies_name_uq").on(t.name)],
);

export const jobs = sqliteTable(
  "jobs",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    source: text("source", { enum: JOB_SOURCES }).notNull(),
    externalId: text("external_id"),
    companyId: integer("company_id").references(() => companies.id),
    companyName: text("company_name").notNull(),
    title: text("title").notNull(),
    location: text("location"),
    workMode: text("work_mode", { enum: WORK_MODES }).notNull().default("unknown"),
    url: text("url").notNull(),
    applyUrl: text("apply_url"),
    jdText: text("jd_text"),
    compMin: integer("comp_min"),
    compMax: integer("comp_max"),
    postedAt: ts("posted_at"),
    discoveredAt: ts("discovered_at").notNull().default(now),
    dedupeKey: text("dedupe_key").notNull(),
    triage: text("triage", { enum: TRIAGE }).notNull().default("pending"),
    triageReason: text("triage_reason"),
    fitScore: real("fit_score"),
    fitRationale: text("fit_rationale"),
    status: text("status", { enum: JOB_STATUS }).notNull().default("new"),
  },
  (t) => [uniqueIndex("jobs_dedupe_uq").on(t.dedupeKey), index("jobs_status_idx").on(t.status, t.triage)],
);

export const applications = sqliteTable("applications", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  jobId: integer("job_id").notNull().references(() => jobs.id),
  status: text("status", { enum: APP_STATUS }).notNull().default("applied"),
  appliedAt: ts("applied_at").notNull().default(now),
  updatedAt: ts("updated_at").notNull().default(now),
  notes: text("notes"),
});

/** Approved/draft answers to free-text application questions; the reuse cache. */
export const answers = sqliteTable(
  "answers",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    question: text("question").notNull(),
    questionNorm: text("question_norm").notNull(),
    answer: text("answer").notNull(),
    jobId: integer("job_id").references(() => jobs.id),
    companyName: text("company_name"),
    charLimit: integer("char_limit"),
    storyIds: text("story_ids", { mode: "json" }).$type<string[]>(),
    confidence: real("confidence"),
    approved: integer("approved", { mode: "boolean" }).notNull().default(false),
    createdAt: ts("created_at").notNull().default(now),
  },
  (t) => [index("answers_qnorm_idx").on(t.questionNorm)],
);

export const events = sqliteTable(
  "events",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    applicationId: integer("application_id").references(() => applications.id),
    type: text("type", { enum: EVENT_TYPES }).notNull(),
    sourceRef: text("source_ref"),
    summary: text("summary").notNull(),
    payload: text("payload", { mode: "json" }),
    occurredAt: ts("occurred_at").notNull().default(now),
  },
  (t) => [uniqueIndex("events_source_uq").on(t.type, t.sourceRef)],
);

export const connections = sqliteTable(
  "connections",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    firstName: text("first_name").notNull(),
    lastName: text("last_name").notNull(),
    company: text("company"),
    companyNorm: text("company_norm"),
    position: text("position"),
    url: text("url"),
    connectedOn: text("connected_on"),
  },
  (t) => [index("connections_company_idx").on(t.companyNorm)],
);

export type Company = typeof companies.$inferSelect;
export type Job = typeof jobs.$inferSelect;
export type NewJob = typeof jobs.$inferInsert;
export type Application = typeof applications.$inferSelect;
export type Answer = typeof answers.$inferSelect;
export type Event = typeof events.$inferSelect;
export type Connection = typeof connections.$inferSelect;
