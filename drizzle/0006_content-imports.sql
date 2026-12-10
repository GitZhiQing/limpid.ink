CREATE TABLE `content_imports` (
  `id` text PRIMARY KEY NOT NULL,
  `actor_id` text NOT NULL REFERENCES `users`(`id`) ON DELETE RESTRICT,
  `state` text NOT NULL,
  `source_hash` text NOT NULL,
  `plan` text NOT NULL,
  `result` text,
  `created_at` integer NOT NULL
);
