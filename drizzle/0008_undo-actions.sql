CREATE TABLE `undo_actions` (
  `id` text PRIMARY KEY NOT NULL,
  `actor_id` text NOT NULL REFERENCES `users`(`id`) ON DELETE RESTRICT,
  `kind` text NOT NULL,
  `resource_id` text NOT NULL,
  `before` text NOT NULL,
  `after` text NOT NULL,
  `created_at` integer NOT NULL,
  `expires_at` integer NOT NULL,
  `used_at` integer
);
--> statement-breakpoint
CREATE INDEX `undo_actions_expires_idx` ON `undo_actions` (`expires_at`);
