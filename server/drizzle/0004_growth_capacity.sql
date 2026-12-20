ALTER TABLE `org_samples` ADD `items` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `org_samples` ADD `category` text DEFAULT 'discussion' NOT NULL;--> statement-breakpoint
ALTER TABLE `org_samples` ADD `gain` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE INDEX `sample_rank` ON `org_samples` (`state`,`category`,`expires`,`gain`);
--> statement-breakpoint
UPDATE org_samples SET items=json_array_length(payload),
 category=CASE WHEN instr(org,'/')>0 AND org NOT GLOB '*/*/*' THEN 'list' ELSE 'discussion' END
 WHERE state='verified';
--> statement-breakpoint
-- Replace the previous success-only hour delay. Never shorten error backoff.
UPDATE org_budget SET next=next-3570000 WHERE outcome IN ('verified','empty');
