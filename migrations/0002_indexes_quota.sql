-- Feed filters (newest first per kind/sub, with and without a server).
CREATE INDEX drops_kind_at ON drops (kind, at);
CREATE INDEX drops_kind_sub_at ON drops (kind, sub, at);
CREATE INDEX drops_server_kind_at ON drops (server, kind, at);
CREATE INDEX drops_server_kind_sub_at ON drops (server, kind, sub, at);

-- Stats 7d/30d read only the days in range; all-time stats over every server.
CREATE INDEX daily_kind_day ON daily (kind, day, sub);
CREATE INDEX daily_server_kind_day ON daily (server, kind, day, sub);
CREATE INDEX totals_kind_sub ON totals (kind, sub);

-- Per-user hourly cap on new drops: reports.at is the server receive time, set only on
-- the report that created the drop (2nd reports leave it NULL and stay out of the index).
ALTER TABLE reports ADD COLUMN at INTEGER;
CREATE INDEX reports_user_at ON reports (user_id, at) WHERE at IS NOT NULL;
