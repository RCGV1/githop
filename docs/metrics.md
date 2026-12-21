# Search metrics

Each completed lookup posts one allowlisted event to the existing daily totals counter. The event contains only an outcome and the number of GitHub fetch attempts during the lookup, capped at 20. A completed search replaces the old separate search and empty events. The server still accepts those events from older clients. Browser opt-out, Do Not Track, Global Privacy Control and the server statistics switch apply.

- `route:index:0` counts a match from precomputed evidence or a static featured result.
- `route:cache:0` counts other successful lookups requiring no GitHub fetch, including repeated searches.
- `route:found:N` counts successes with GitHub requests, including checks for shorter paths.
- `route:miss:N` counts completed lookups with no route.
- `route_error` counts errors separately. Superseded searches do not submit outcomes.

These aggregate counters measure completed lookups and include shared routes, repeat visits and legend switches. They cannot measure unique visitors, and client reports are untrusted. Do not use them for verified rankings, billing or quota enforcement. Concurrent cancellations can affect fetch counts if a prior lookup still has queued reads. A cached response, the initial graph and the shared hop feed do not consume a GitHub fetch in this measurement.

Run the following read-only query against D1 for daily rates. The UTC date filter excludes leaderboard rows.

```sql
WITH outcomes AS (
  SELECT day, event, hits,
         CAST(substr(event, 7 + instr(substr(event, 7), ':')) AS INTEGER) AS calls
  FROM totals
  WHERE day >= date('now','-29 days') AND day <= date('now')
    AND event LIKE 'route:%'
)
SELECT day, SUM(hits) AS completed,
       round(100.0 * SUM(hits * (event NOT LIKE 'route:miss:%')) / SUM(hits), 2) AS success_pct,
       round(100.0 * SUM(hits * (event = 'route:index:0')) / SUM(hits), 2) AS index_pct,
       round(1.0 * SUM(hits * calls) / SUM(hits), 2) AS avg_github_calls
FROM outcomes GROUP BY day ORDER BY day DESC;
```

For the distribution, select `day, event, hits` with the same filter. Compare the index rate and request distribution together with success to see whether more people can find a connection as the graph grows.

## Verification yield

The `allocation` field of `/hop-status` reports today's category targets, actual GitHub reads per category, estimated newly connected accounts and the estimate divided by actual reads. The source is the server's `growth:bridge`, `growth:expand`, `growth:explore`, `growth:recheck` and `growth:connected` daily counters. Browser event submissions cannot write these counters. The reservation ledger enforces the 500-call cap separately and may include interrupted jobs.

The estimate counts accounts newly able to reach any featured destination from the bounded verified feed plus one verified sample. It excludes improvements to accounts already connected. The five-minute working copy can miss concurrent changes. Expiry, feed eviction or re-verification can cause the same account to count again. This is an indicator of verification yield, not a count of unique visitors or a permanent graph census.
