CREATE TABLE `integrity_runs` (
  `id` text PRIMARY KEY NOT NULL,
  `actor_id` text NOT NULL REFERENCES `users`(`id`) ON DELETE RESTRICT,
  `ok` integer NOT NULL,
  `code` text,
  `report` text NOT NULL,
  `created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `integrity_runs_created_idx` ON `integrity_runs` (`created_at`);
--> statement-breakpoint
CREATE TABLE `media_repairs` (
  `id` text PRIMARY KEY NOT NULL,
  `media_id` text NOT NULL REFERENCES `media`(`id`) ON DELETE RESTRICT,
  `state` text NOT NULL,
  `variants` text NOT NULL,
  `reserved_bytes` integer NOT NULL,
  `error_code` text,
  `actor_id` text NOT NULL REFERENCES `users`(`id`) ON DELETE RESTRICT,
  `created_at` integer NOT NULL,
  `updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `media_repairs_media_idx` ON `media_repairs` (`media_id`);
