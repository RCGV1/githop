CREATE TABLE `inquiries` (
	`id` integer PRIMARY KEY NOT NULL,
	`created` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`team` text NOT NULL,
	`email` text NOT NULL,
	`message` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `expire_inquiries` ON `inquiries` (`created`);--> statement-breakpoint
CREATE TABLE `totals` (
	`day` text NOT NULL,
	`event` text NOT NULL,
	`hits` integer NOT NULL,
	PRIMARY KEY(`day`, `event`)
);
