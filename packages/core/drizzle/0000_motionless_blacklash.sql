CREATE TABLE `answers` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`question` text NOT NULL,
	`question_norm` text NOT NULL,
	`answer` text NOT NULL,
	`job_id` integer,
	`company_name` text,
	`char_limit` integer,
	`story_ids` text,
	`confidence` real,
	`approved` integer DEFAULT false NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`job_id`) REFERENCES `jobs`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `answers_qnorm_idx` ON `answers` (`question_norm`);--> statement-breakpoint
CREATE TABLE `applications` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`job_id` integer NOT NULL,
	`status` text DEFAULT 'applied' NOT NULL,
	`applied_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`notes` text,
	FOREIGN KEY (`job_id`) REFERENCES `jobs`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `companies` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`ats` text DEFAULT 'other' NOT NULL,
	`ats_token` text,
	`blocked` integer DEFAULT false NOT NULL,
	`block_reason` text,
	`notes` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `companies_name_uq` ON `companies` (`name`);--> statement-breakpoint
CREATE TABLE `connections` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`first_name` text NOT NULL,
	`last_name` text NOT NULL,
	`company` text,
	`company_norm` text,
	`position` text,
	`url` text,
	`connected_on` text
);
--> statement-breakpoint
CREATE INDEX `connections_company_idx` ON `connections` (`company_norm`);--> statement-breakpoint
CREATE TABLE `events` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`application_id` integer,
	`type` text NOT NULL,
	`source_ref` text,
	`summary` text NOT NULL,
	`payload` text,
	`occurred_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`application_id`) REFERENCES `applications`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `events_source_uq` ON `events` (`type`,`source_ref`);--> statement-breakpoint
CREATE TABLE `jobs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`source` text NOT NULL,
	`external_id` text,
	`company_id` integer,
	`company_name` text NOT NULL,
	`title` text NOT NULL,
	`location` text,
	`work_mode` text DEFAULT 'unknown' NOT NULL,
	`url` text NOT NULL,
	`apply_url` text,
	`jd_text` text,
	`comp_min` integer,
	`comp_max` integer,
	`posted_at` integer,
	`discovered_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`dedupe_key` text NOT NULL,
	`triage` text DEFAULT 'pending' NOT NULL,
	`triage_reason` text,
	`fit_score` real,
	`fit_rationale` text,
	`status` text DEFAULT 'new' NOT NULL,
	FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `jobs_dedupe_uq` ON `jobs` (`dedupe_key`);--> statement-breakpoint
CREATE INDEX `jobs_status_idx` ON `jobs` (`status`,`triage`);