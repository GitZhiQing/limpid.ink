CREATE TABLE `article_revisions` (
	`id` text PRIMARY KEY NOT NULL,
	`article_id` text NOT NULL,
	`number` integer NOT NULL,
	`title` text NOT NULL,
	`slug` text NOT NULL,
	`markdown` text NOT NULL,
	`search_text` text NOT NULL,
	`category_id` text,
	`pinned` integer DEFAULT false NOT NULL,
	`published_at` integer,
	`hash` text NOT NULL,
	`content_hash` text NOT NULL,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`article_id`) REFERENCES `articles`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`category_id`) REFERENCES `categories`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "revision_positive_number" CHECK("article_revisions"."number" >= 1)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `revision_article_number_unique` ON `article_revisions` (`article_id`,`number`);--> statement-breakpoint
CREATE INDEX `revision_article_idx` ON `article_revisions` (`article_id`);--> statement-breakpoint
CREATE TABLE `articles` (
	`id` text PRIMARY KEY NOT NULL,
	`slug` text NOT NULL,
	`draft_slug` text NOT NULL,
	`draft_revision_id` text,
	`published_revision_id` text,
	`version` integer DEFAULT 1 NOT NULL,
	`first_published_at` integer,
	`public_updated_at` integer,
	`public_content_hash` text,
	`pinned` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`draft_revision_id`) REFERENCES `article_revisions`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`published_revision_id`) REFERENCES `article_revisions`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "article_positive_version" CHECK("articles"."version" >= 1),
	CONSTRAINT "article_publish_dates" CHECK("articles"."published_revision_id" IS NULL OR ("articles"."first_published_at" IS NOT NULL AND "articles"."public_updated_at" IS NOT NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `articles_slug_unique` ON `articles` (`slug`);--> statement-breakpoint
CREATE UNIQUE INDEX `articles_draft_slug_unique` ON `articles` (`draft_slug`);--> statement-breakpoint
CREATE INDEX `articles_published_time_idx` ON `articles` (`first_published_at`);--> statement-breakpoint
CREATE INDEX `articles_public_updated_idx` ON `articles` (`public_updated_at`);--> statement-breakpoint
CREATE TABLE `categories` (
	`id` text PRIMARY KEY NOT NULL,
	`slug` text NOT NULL,
	`name` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `categories_slug_unique` ON `categories` (`slug`);--> statement-breakpoint
CREATE TABLE `moments` (
	`id` text PRIMARY KEY NOT NULL,
	`text` text NOT NULL,
	`published_at` integer,
	`version` integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
CREATE INDEX `moments_cursor_idx` ON `moments` (`published_at`,`id`);--> statement-breakpoint
CREATE TABLE `redirects` (
	`from_slug` text PRIMARY KEY NOT NULL,
	`article_id` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`article_id`) REFERENCES `articles`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE TABLE `revision_tags` (
	`revision_id` text NOT NULL,
	`tag_id` text NOT NULL,
	PRIMARY KEY(`revision_id`, `tag_id`),
	FOREIGN KEY (`revision_id`) REFERENCES `article_revisions`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`tag_id`) REFERENCES `tags`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE INDEX `revision_tag_lookup_idx` ON `revision_tags` (`tag_id`,`revision_id`);--> statement-breakpoint
CREATE TABLE `tags` (
	`id` text PRIMARY KEY NOT NULL,
	`slug` text NOT NULL,
	`name` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `tags_slug_unique` ON `tags` (`slug`);