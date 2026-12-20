CREATE TABLE `hop_runs` (
	`day` text PRIMARY KEY NOT NULL,
	`attempt` integer NOT NULL,
	`started` integer NOT NULL,
	`state` text NOT NULL,
	`detail` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `hop_snapshots` (
	`digest` text PRIMARY KEY NOT NULL,
	`checked` integer NOT NULL,
	`payload` text NOT NULL,
	`evidence` text NOT NULL,
	`items` integer NOT NULL
);
