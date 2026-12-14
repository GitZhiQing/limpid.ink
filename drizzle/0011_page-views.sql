-- Site-level coverage is independent of traffic: an enabled day can have no views.
CREATE TABLE `page_view_periods` (
  `start_day` text PRIMARY KEY NOT NULL,
  `end_day` text
);
--> statement-breakpoint
CREATE TABLE `page_views_daily` (
  `day` text NOT NULL,
  `page_type` text NOT NULL,
  `page_id` text NOT NULL,
  `views` integer NOT NULL,
  PRIMARY KEY (`day`, `page_type`, `page_id`),
  CONSTRAINT `page_type_valid` CHECK (`page_type` IN ('home', 'archive', 'about', 'moments', 'moment', 'article')),
  CONSTRAINT `views_positive` CHECK (`views` > 0)
);
