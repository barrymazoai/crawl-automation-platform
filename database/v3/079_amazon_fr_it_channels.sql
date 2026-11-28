BEGIN;
-- KAN-301 (owner 2026-11-27): amazon.fr and amazon.it are their own channels, `amazon-fr` and `amazon-it`, the same way
-- amazon.es became `amazon-es` (077): an ASIN sold on several storefronts keeps one listing, capture history and
-- listing state per storefront. Every existing row stays as it is. Both queues start paused like every channel:
-- nothing runs on amazon.fr or amazon.it until someone resumes them. Each table holds at most a few hundred thousand
-- rows (2026-11-27: listing_state_observation 257,263), so re-checking a constraint takes well under a second.

ALTER TABLE brand_source DROP CONSTRAINT brand_source_channel_check;
ALTER TABLE brand_source ADD CONSTRAINT brand_source_channel_check
  CHECK (channel IN ('amazon', 'amazon-in', 'amazon-uk', 'amazon-ca', 'amazon-de', 'amazon-es', 'amazon-fr', 'amazon-it', 'gnc', 'swanson', 'dtc', 'costco', 'wholefoods'));

ALTER TABLE queue_control DROP CONSTRAINT queue_control_channel_check;
ALTER TABLE queue_control ADD CONSTRAINT queue_control_channel_check
  CHECK (channel IN ('amazon', 'amazon-in', 'amazon-uk', 'amazon-ca', 'amazon-de', 'amazon-es', 'amazon-fr', 'amazon-it', 'gnc', 'swanson', 'dtc', 'costco', 'wholefoods'));
INSERT INTO queue_control (channel) VALUES ('amazon-fr'), ('amazon-it');

ALTER TABLE brand_scan DROP CONSTRAINT brand_scan_channel_check;
ALTER TABLE brand_scan ADD CONSTRAINT brand_scan_channel_check
  CHECK (channel IN ('amazon', 'amazon-in', 'amazon-uk', 'amazon-ca', 'amazon-de', 'amazon-es', 'amazon-fr', 'amazon-it', 'gnc', 'swanson', 'dtc', 'costco', 'wholefoods'));

ALTER TABLE listing_state_observation DROP CONSTRAINT listing_state_observation_channel_check;
ALTER TABLE listing_state_observation ADD CONSTRAINT listing_state_observation_channel_check
  CHECK (channel IN ('amazon', 'amazon-in', 'amazon-uk', 'amazon-ca', 'amazon-de', 'amazon-es', 'amazon-fr', 'amazon-it', 'gnc', 'swanson', 'dtc', 'costco', 'wholefoods'));

ALTER TABLE formula_link DROP CONSTRAINT formula_link_channel_check;
ALTER TABLE formula_link ADD CONSTRAINT formula_link_channel_check
  CHECK (channel IN ('amazon', 'amazon-in', 'amazon-uk', 'amazon-ca', 'amazon-de', 'amazon-es', 'amazon-fr', 'amazon-it', 'gnc', 'swanson', 'dtc', 'costco', 'wholefoods'));

ALTER TABLE product_sync DROP CONSTRAINT product_sync_channel_check;
ALTER TABLE product_sync ADD CONSTRAINT product_sync_channel_check
  CHECK (channel IN ('amazon', 'amazon-in', 'amazon-uk', 'amazon-ca', 'amazon-de', 'amazon-es', 'amazon-fr', 'amazon-it', 'gnc', 'swanson', 'wholefoods', 'costco'));

ALTER TABLE cross_market_check DROP CONSTRAINT cross_market_check_channel_check;
ALTER TABLE cross_market_check ADD CONSTRAINT cross_market_check_channel_check
  CHECK (channel IN ('amazon', 'amazon-in', 'amazon-uk', 'amazon-ca', 'amazon-de', 'amazon-es', 'amazon-fr', 'amazon-it'));
COMMIT;
