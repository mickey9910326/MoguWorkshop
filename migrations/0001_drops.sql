CREATE TABLE drops (
  id INTEGER PRIMARY KEY,
  server TEXT NOT NULL,
  kind TEXT NOT NULL,
  sub TEXT NOT NULL DEFAULT '',
  name TEXT NOT NULL,
  item TEXT NOT NULL,
  channel INTEGER,
  at INTEGER NOT NULL,
  text TEXT NOT NULL,
  reporters INTEGER NOT NULL DEFAULT 1,
  confirmed INTEGER NOT NULL DEFAULT 0,
  hidden INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX drops_dedup ON drops (server, text, at);
CREATE INDEX drops_server_at ON drops (server, at);
CREATE INDEX drops_at ON drops (at);
CREATE INDEX drops_item_at ON drops (item, at);

CREATE TABLE reports (
  drop_id INTEGER,
  user_id TEXT,
  PRIMARY KEY (drop_id, user_id)
);

CREATE TABLE daily (
  server TEXT,
  kind TEXT,
  sub TEXT,
  item TEXT,
  day TEXT,
  n INTEGER,
  last_at INTEGER,
  PRIMARY KEY (server, kind, sub, item, day)
);

CREATE TABLE totals (
  server TEXT,
  kind TEXT,
  sub TEXT,
  item TEXT,
  n INTEGER,
  last_at INTEGER,
  PRIMARY KEY (server, kind, sub, item)
);

CREATE TABLE banned (
  user_id TEXT PRIMARY KEY,
  reason TEXT,
  at INTEGER
);
