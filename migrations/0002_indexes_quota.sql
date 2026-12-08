-- Feed filters (newest first per kind/sub, with and without a server).
CREATE INDEX drops_kind_at ON drops (kind, at);
CREATE INDEX drops_kind_sub_at ON drops (kind, sub, at);
CREATE INDEX drops_server_kind_at ON drops (server, kind, at);
CREATE INDEX drops_server_kind_sub_at ON drops (server, kind, sub, at);

-- Stats 7d/30d read only the days in range; all-time stats over every server.
CREATE INDEX daily_kind_day ON daily (kind, day, sub);
CREATE INDEX daily_server_kind_day ON daily (server, kind, day, sub);
CREATE INDEX totals_kind_sub ON totals (kind, sub);
