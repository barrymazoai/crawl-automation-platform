-- KAN-314 (owner 2026-12-04): the AI report service keeps 15 of the 50 concurrent ScraperAPI requests, so the crawler
-- stays within 35: product pages 30 here, brand-list scans 5 (`brandScans.runner.concurrent` in the API's private
-- config). Applied by hand on Server 一 the same day; recorded here for every database.
BEGIN;
SET LOCAL search_path=public;
UPDATE resource_capacity SET capacity = 30 WHERE resource_id = 'scraperapi-lane';
COMMIT;
