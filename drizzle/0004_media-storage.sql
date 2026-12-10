CREATE TABLE `media` (
	`id` text PRIMARY KEY NOT NULL,
	`original_name` text NOT NULL,
	`original_path` text NOT NULL,
	`mime` text NOT NULL,
	`bytes` integer NOT NULL,
	`stored_bytes` integer NOT NULL,
	`width` integer NOT NULL,
	`height` integer NOT NULL,
	`hash` text NOT NULL,
	`variants` text DEFAULT '[]' NOT NULL,
	`state` text NOT NULL,
	`alt` text DEFAULT '' NOT NULL,
	`caption` text DEFAULT '' NOT NULL,
	`source` text DEFAULT '' NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "media_positive_size" CHECK("media"."bytes" > 0 AND "media"."stored_bytes" >= "media"."bytes")
);
--> statement-breakpoint
CREATE INDEX `media_created_idx` ON `media` (`created_at`);--> statement-breakpoint
CREATE TABLE `moment_media` (
	`moment_id` text NOT NULL,
	`media_id` text NOT NULL,
	`scope` text NOT NULL,
	`position` integer NOT NULL,
	`alt` text NOT NULL,
	`caption` text NOT NULL,
	`source` text NOT NULL,
	PRIMARY KEY(`moment_id`, `scope`, `position`),
	FOREIGN KEY (`moment_id`) REFERENCES `moments`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`media_id`) REFERENCES `media`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE INDEX `moment_media_lookup` ON `moment_media` (`media_id`);--> statement-breakpoint
CREATE TABLE `revision_media` (
	`revision_id` text NOT NULL,
	`media_id` text NOT NULL,
	PRIMARY KEY(`revision_id`, `media_id`),
	FOREIGN KEY (`revision_id`) REFERENCES `article_revisions`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`media_id`) REFERENCES `media`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE INDEX `revision_media_lookup` ON `revision_media` (`media_id`);--> statement-breakpoint
CREATE TABLE `settings_media` (
	`media_id` text PRIMARY KEY NOT NULL,
	FOREIGN KEY (`media_id`) REFERENCES `media`(`id`) ON UPDATE no action ON DELETE restrict
);
