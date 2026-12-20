CREATE TABLE `org_budget` (
	`slot` integer PRIMARY KEY NOT NULL,
	`day` integer NOT NULL,
	`used` integer NOT NULL,
	`next` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `org_samples` (
	`org` text PRIMARY KEY NOT NULL,
	`state` text NOT NULL,
	`expires` integer NOT NULL,
	`payload` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `sample_state` ON `org_samples` (`state`,`expires`);