ALTER TABLE `articles` ADD `deleted_at` integer;
--> statement-breakpoint
CREATE INDEX `articles_deleted_idx` ON `articles` (`deleted_at`);
