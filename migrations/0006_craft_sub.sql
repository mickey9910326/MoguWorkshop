-- Group crafted items into series (same rules as src/drops/craft.js craftSeries).
-- Crafts were stored with sub = ''. Re-assign every craft row, then rebuild the craft
-- daily/totals rows from drops (visible rows only), so rows the new Worker already wrote
-- under a series merge with the old ones instead of doubling up.
UPDATE drops SET sub = CASE
  WHEN item LIKE '靈魂解放者%' THEN '靈魂解放者系列'
  WHEN item LIKE '布里安安%' THEN '布里安安系列'
  WHEN item LIKE '破滅長袍%' OR item LIKE '深淵長袍%' THEN '破滅長袍'
  ELSE '其他'
END
WHERE kind = '製作';

DELETE FROM daily WHERE kind = '製作';
INSERT INTO daily (server, kind, sub, item, day, n, last_at)
SELECT server, kind, sub, item, strftime('%Y-%m-%d', (at + 28800000) / 1000, 'unixepoch'), count(*), max(at)
FROM drops WHERE kind = '製作' AND hidden = 0
GROUP BY server, kind, sub, item, strftime('%Y-%m-%d', (at + 28800000) / 1000, 'unixepoch');

DELETE FROM totals WHERE kind = '製作';
INSERT INTO totals (server, kind, sub, item, n, last_at)
SELECT server, kind, sub, item, count(*), max(at)
FROM drops WHERE kind = '製作' AND hidden = 0
GROUP BY server, kind, sub, item;
