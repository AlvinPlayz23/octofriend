CREATE TABLE `sessions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`session_id` text NOT NULL,
	`name` text NOT NULL,
	`description` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`history` text NOT NULL,
	`model_override` text,
	`metadata` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `sessions_sessionId_unique` ON `sessions` (`session_id`);