CREATE TABLE `site_settings` (
	`singleton` integer PRIMARY KEY DEFAULT 1 NOT NULL,
	`value` text NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT "single_settings_only" CHECK("site_settings"."singleton" = 1)
);
--> statement-breakpoint
ALTER TABLE `categories` ADD `version` integer DEFAULT 1 NOT NULL;--> statement-breakpoint
CREATE TABLE `moments_content_upgrade` (
  `id` text PRIMARY KEY NOT NULL,
  `text` text NOT NULL,
  `public_text` text,
  `published_at` integer,
  `ever_published` integer DEFAULT false NOT NULL,
  `version` integer DEFAULT 1 NOT NULL,
  `created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
  `updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL
);--> statement-breakpoint
INSERT INTO `moments_content_upgrade` (`id`, `text`, `public_text`, `published_at`, `ever_published`, `version`, `created_at`, `updated_at`)
SELECT `id`, `text`, CASE WHEN `published_at` IS NOT NULL THEN `text` ELSE NULL END,
       `published_at`, CASE WHEN `published_at` IS NOT NULL THEN 1 ELSE 0 END, `version`,
       coalesce(`published_at`, unixepoch() * 1000), coalesce(`published_at`, unixepoch() * 1000)
FROM `moments`;--> statement-breakpoint
DROP TABLE `moments`;--> statement-breakpoint
ALTER TABLE `moments_content_upgrade` RENAME TO `moments`;--> statement-breakpoint
CREATE INDEX `moments_cursor_idx` ON `moments` (`published_at`,`id`);--> statement-breakpoint
ALTER TABLE `tags` ADD `version` integer DEFAULT 1 NOT NULL;