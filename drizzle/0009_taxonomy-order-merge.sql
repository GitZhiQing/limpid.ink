-- Categories get an order the owner chooses (used by the editor, the sidebar and the public archive),
-- and categories and tags can be merged into another one: the merged item stays, pointing at its
-- target, so history keeps its references and old archive links can redirect.
ALTER TABLE `categories` ADD `position` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE `categories` ADD `merged_into` text REFERENCES `categories`(`id`) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE `tags` ADD `merged_into` text REFERENCES `tags`(`id`) ON DELETE RESTRICT;
--> statement-breakpoint
-- The order so far was by name; keep it.
UPDATE `categories` SET `position` = (SELECT count(*) FROM `categories` AS earlier WHERE earlier.`name` < `categories`.`name` OR (earlier.`name` = `categories`.`name` AND earlier.`id` < `categories`.`id`));
--> statement-breakpoint
CREATE INDEX `categories_position_idx` ON `categories` (`position`);
--> statement-breakpoint
-- An article's address follows its title ('auto') until it is typed by hand or published.
ALTER TABLE `articles` ADD `slug_mode` text DEFAULT 'manual' NOT NULL;
--> statement-breakpoint
-- Drafts never published that still have the address given at creation follow their title from now on.
UPDATE `articles` SET `slug_mode` = 'auto' WHERE `first_published_at` IS NULL AND `draft_slug` GLOB 'post-[0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f]';
