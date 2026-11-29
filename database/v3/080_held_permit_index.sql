BEGIN;

-- Owner 2026-11-29: every reservation and release sums the units still held on a resource
-- (postgres-resource-admission.ts) while it holds that resource's `resource_capacity` row. Finding the held permits
-- scanned all of `resource_permit` (1,430,614 rows, 702 MB, 16 held; 0.3 s and ~520 MB read each time on Server 一),
-- so reservations queued behind one another, releases missed their 45 s limit and finished OCR results went
-- unregistered (RECEIPT.OCR_UNCONFIRMED, hundreds an hour from 2026-11-29 08:00). The index holds only the permits
-- still held, matching `released_at IS NULL` in every such query. No row is changed; building it briefly blocks
-- writes to `resource_permit`, so it is applied while the queues are paused.
CREATE INDEX resource_permit_held ON resource_permit (permit_id) WHERE released_at IS NULL;

COMMIT;
