-- Daily views now keep visits made with an owner session apart from reader visits.
-- Existing rows were recorded only for readers, so they all become visitor = 'reader'.
CREATE TABLE `page_views_daily_next` (
  `day` text NOT NULL,
  `page_type` text NOT NULL,
  `page_id` text NOT NULL,
  `visitor` text NOT NULL,
  `views` integer NOT NULL,
  PRIMARY KEY (`day`, `page_type`, `page_id`, `visitor`),
  CONSTRAINT `visitor_valid` CHECK (`visitor` IN ('reader', 'owner')),
  CONSTRAINT `page_type_valid` CHECK (`page_type` IN ('home', 'archive', 'about', 'moments', 'moment', 'article')),
  CONSTRAINT `views_positive` CHECK (`views` > 0)
);
--> statement-breakpoint
INSERT INTO `page_views_daily_next` (`day`, `page_type`, `page_id`, `visitor`, `views`)
SELECT `day`, `page_type`, `page_id`, 'reader', `views` FROM `page_views_daily`;
--> statement-breakpoint
DROP TABLE `page_views_daily`;
--> statement-breakpoint
ALTER TABLE `page_views_daily_next` RENAME TO `page_views_daily`;
