-- Uploads stop writing reports: who reported a drop moves onto the drop row (by1 created it,
-- by2 confirmed it), and the per-user hour/day counts behind the upload caps move onto
-- contributors (UTC buckets: hour = floor(ms / 3600000), day = 'YYYY-MM-DD'). No indexes:
-- each one would be another written row. reports stays until 0006 so a rollback still has it;
-- the previous Worker never names these columns, so it keeps working after this migration.
ALTER TABLE drops ADD COLUMN by1 TEXT;
ALTER TABLE drops ADD COLUMN by2 TEXT;
ALTER TABLE contributors ADD COLUMN hour INTEGER;
ALTER TABLE contributors ADD COLUMN hour_n INTEGER NOT NULL DEFAULT 0;
ALTER TABLE contributors ADD COLUMN day TEXT;
ALTER TABLE contributors ADD COLUMN day_n INTEGER NOT NULL DEFAULT 0;

-- by1: the report that created the drop (at set since 0002), else the earliest one. by2: the
-- earliest other reporter. SET sees the old row, so by2 repeats the by1 choice.
UPDATE drops SET
  by1 = (SELECT user_id FROM reports r WHERE r.drop_id = drops.id ORDER BY r.at IS NULL, r.rowid LIMIT 1),
  by2 = (SELECT user_id FROM reports r WHERE r.drop_id = drops.id
    AND r.user_id <> (SELECT user_id FROM reports x WHERE x.drop_id = drops.id ORDER BY x.at IS NULL, x.rowid LIMIT 1)
    ORDER BY r.rowid LIMIT 1)
WHERE EXISTS (SELECT 1 FROM reports r WHERE r.drop_id = drops.id);
