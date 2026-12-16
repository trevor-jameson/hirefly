CREATE TABLE `discovery_inbox` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`source` text NOT NULL,
	`external_id` text NOT NULL,
	`payload` text NOT NULL,
	`received_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`consumed_at` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `discovery_inbox_uq` ON `discovery_inbox` (`source`,`external_id`);--> statement-breakpoint
CREATE INDEX `discovery_inbox_pending_idx` ON `discovery_inbox` (`source`,`consumed_at`);