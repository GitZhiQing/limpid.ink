-- Moments keep one text and a visibility instead of a draft and a public snapshot (plan 7.4).
--   published, unchanged since    -> public, as it is;
--   published, changed since      -> the public version stays public; the newer text and images become
--                                    a second moment, visible only to the owner, at the same time;
--   draft or withdrawn            -> visible only to the owner.
-- No text is lost. The time on the timeline (posted_at) is the publication time, or the creation time
-- for what was never published.
CREATE TABLE `moment_split` (`old_id` text PRIMARY KEY NOT NULL, `new_id` text NOT NULL);
--> statement-breakpoint
INSERT INTO `moment_split` (`old_id`, `new_id`)
SELECT m.`id`, lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' || substr('89ab', 1 + (random() & 3), 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6)))
FROM `moments` AS m
WHERE m.`public_text` IS NOT NULL AND m.`published_at` IS NOT NULL AND (
  m.`text` <> m.`public_text`
  OR (SELECT count(*) FROM `moment_media` AS d WHERE d.`moment_id` = m.`id` AND d.`scope` = 'draft') <> (SELECT count(*) FROM `moment_media` AS p WHERE p.`moment_id` = m.`id` AND p.`scope` = 'public')
  OR EXISTS (SELECT 1 FROM `moment_media` AS d WHERE d.`moment_id` = m.`id` AND d.`scope` = 'draft' AND NOT EXISTS (
    SELECT 1 FROM `moment_media` AS p WHERE p.`moment_id` = d.`moment_id` AND p.`scope` = 'public' AND p.`position` = d.`position`
      AND p.`media_id` = d.`media_id` AND p.`alt` = d.`alt` AND p.`caption` = d.`caption` AND p.`source` = d.`source`))
);
--> statement-breakpoint
CREATE TABLE `moments_next` (
  `id` text PRIMARY KEY NOT NULL,
  `text` text NOT NULL,
  `visibility` text DEFAULT 'public' NOT NULL,
  `posted_at` integer NOT NULL,
  `version` integer DEFAULT 1 NOT NULL,
  `created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
  `updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
  `deleted_at` integer,
  CONSTRAINT "moments_visibility" CHECK("moments_next"."visibility" IN ('public', 'private'))
);
--> statement-breakpoint
INSERT INTO `moments_next` (`id`, `text`, `visibility`, `posted_at`, `version`, `created_at`, `updated_at`)
SELECT `id`,
  CASE WHEN `public_text` IS NOT NULL AND `published_at` IS NOT NULL THEN `public_text` ELSE `text` END,
  CASE WHEN `public_text` IS NOT NULL AND `published_at` IS NOT NULL THEN 'public' ELSE 'private' END,
  coalesce(`published_at`, `created_at`), `version`, `created_at`, `updated_at`
FROM `moments`;
--> statement-breakpoint
INSERT INTO `moments_next` (`id`, `text`, `visibility`, `posted_at`, `version`, `created_at`, `updated_at`)
SELECT s.`new_id`, m.`text`, 'private', m.`published_at`, 1, m.`created_at`, m.`updated_at`
FROM `moment_split` AS s INNER JOIN `moments` AS m ON m.`id` = s.`old_id`;
--> statement-breakpoint
CREATE TABLE `moment_media_next` (
  `moment_id` text NOT NULL,
  `media_id` text NOT NULL,
  `position` integer NOT NULL,
  `alt` text NOT NULL,
  `caption` text NOT NULL,
  `source` text NOT NULL,
  PRIMARY KEY(`moment_id`, `position`),
  FOREIGN KEY (`moment_id`) REFERENCES `moments_next`(`id`) ON UPDATE no action ON DELETE restrict,
  FOREIGN KEY (`media_id`) REFERENCES `media`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
-- A public moment keeps its public images; every other moment keeps its draft images. The images of
-- a withdrawn snapshot go with the snapshot, whose text was already cleared when it was withdrawn.
INSERT INTO `moment_media_next` (`moment_id`, `media_id`, `position`, `alt`, `caption`, `source`)
SELECT mm.`moment_id`, mm.`media_id`, mm.`position`, mm.`alt`, mm.`caption`, mm.`source`
FROM `moment_media` AS mm INNER JOIN `moments` AS m ON m.`id` = mm.`moment_id`
WHERE mm.`scope` = CASE WHEN m.`public_text` IS NOT NULL AND m.`published_at` IS NOT NULL THEN 'public' ELSE 'draft' END;
--> statement-breakpoint
INSERT INTO `moment_media_next` (`moment_id`, `media_id`, `position`, `alt`, `caption`, `source`)
SELECT s.`new_id`, mm.`media_id`, mm.`position`, mm.`alt`, mm.`caption`, mm.`source`
FROM `moment_split` AS s INNER JOIN `moment_media` AS mm ON mm.`moment_id` = s.`old_id` AND mm.`scope` = 'draft';
--> statement-breakpoint
DROP TABLE `moment_split`;
--> statement-breakpoint
DROP TABLE `moment_media`;
--> statement-breakpoint
DROP TABLE `moments`;
--> statement-breakpoint
ALTER TABLE `moments_next` RENAME TO `moments`;
--> statement-breakpoint
ALTER TABLE `moment_media_next` RENAME TO `moment_media`;
--> statement-breakpoint
CREATE INDEX `moments_timeline_idx` ON `moments` (`posted_at`, `id`);
--> statement-breakpoint
CREATE INDEX `moments_deleted_idx` ON `moments` (`deleted_at`);
--> statement-breakpoint
CREATE INDEX `moment_media_lookup` ON `moment_media` (`media_id`);
