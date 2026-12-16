CREATE TABLE `button_presses` (
	`id` text PRIMARY KEY NOT NULL,
	`pressed_at` integer NOT NULL,
	`ready_at` integer,
	`received_at` integer NOT NULL,
	`source_id` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `button_presses_source_pressed` ON `button_presses` (`source_id`,`pressed_at`);--> statement-breakpoint
CREATE INDEX `button_presses_pending` ON `button_presses` (`source_id`,`pressed_at`) WHERE "button_presses"."ready_at" is null;
