ALTER TABLE `backup_files` ADD `cold_snapshot_id` text;--> statement-breakpoint
ALTER TABLE `backup_files` ADD `pruned_at` integer;--> statement-breakpoint
CREATE INDEX `backup_files_pack_prune_due` ON `backup_files` (`created_at`) WHERE "backup_files"."kind" = 'pack' and "backup_files"."pruned_at" is null;--> statement-breakpoint
ALTER TABLE `transcription_jobs` ADD `audio_tier` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE INDEX `transcription_jobs_tier_due` ON `transcription_jobs` (`audio_tier`,`completed_at`) WHERE "transcription_jobs"."state" = 'completed' and "transcription_jobs"."object_key" is not null and "transcription_jobs"."audio_tier" < 2;