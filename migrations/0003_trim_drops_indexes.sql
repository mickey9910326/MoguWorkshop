-- Trim drops indexes 8 -> 4 to cut D1 rows-written (each secondary index counts as a
-- written row on INSERT). The dropped four served only the stats page's kind/sub feed
-- calls; with the table small and reads edge-cached 60s, those queries fall back to
-- drops_at / drops_server_at with a residual kind/sub filter and NO sort. Kept: drops_dedup
-- (upload dedup hot path), drops_at (最新·全部), drops_server_at (最新·server), drops_item_at (物品頁).
DROP INDEX drops_kind_at;
DROP INDEX drops_kind_sub_at;
DROP INDEX drops_server_kind_at;
DROP INDEX drops_server_kind_sub_at;
