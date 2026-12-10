-- When each uploader last sent a valid 上廣 batch, per server: the drops page shows how many
-- contributed in the last 30 minutes. No secondary index: the table holds one row per uploader
-- ever, so the count scans it cheaply, and every extra index would be another written row.
CREATE TABLE contributors (
  server TEXT NOT NULL,
  user_id TEXT NOT NULL,
  last_at INTEGER NOT NULL,
  PRIMARY KEY (server, user_id)
) WITHOUT ROWID;
