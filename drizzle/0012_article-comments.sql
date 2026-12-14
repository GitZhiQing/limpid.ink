ALTER TABLE `articles` ADD COLUMN `comments_enabled` integer NOT NULL DEFAULT 1;
--> statement-breakpoint
CREATE TABLE `comments` (
  `id` text PRIMARY KEY NOT NULL,
  `article_id` text NOT NULL REFERENCES `articles`(`id`) ON DELETE CASCADE,
  `parent_id` text REFERENCES `comments`(`id`) ON DELETE SET NULL,
  `author_hash` text NOT NULL,
  `name` text NOT NULL,
  `markdown` text NOT NULL,
  `visibility` text NOT NULL DEFAULT 'public',
  `hidden` integer NOT NULL DEFAULT 0,
  `pinned` integer NOT NULL DEFAULT 0,
  `created_at` integer NOT NULL,
  CONSTRAINT `comment_visibility` CHECK (`visibility` IN ('public', 'private')),
  CONSTRAINT `comment_pin` CHECK (`pinned` = 0 OR (`visibility` = 'public' AND `hidden` = 0))
);
--> statement-breakpoint
CREATE INDEX `comments_article_idx` ON `comments` (`article_id`, `hidden`, `pinned`, `created_at`, `id`);
--> statement-breakpoint
CREATE INDEX `comments_parent_idx` ON `comments` (`parent_id`);
--> statement-breakpoint
CREATE INDEX `comments_time_idx` ON `comments` (`created_at`, `id`);
