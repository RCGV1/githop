# Audience and sharing

Open [the testing link](https://githop.app/contact#testing) once per browser profile before manual QA. It enables the existing site opt-out, removes the local date and strips the fragment. Re-enable counting on Contact if needed. WebDriver, known automated agents, preview requests and non-production origins are excluded automatically. The server requires the same-origin browser signal and activity header, and checks Cloudflare bot signals when available. A sophisticated bot can still imitate a browser. Unmarked manual tests are indistinguishable from ordinary visits.

Only the first trusted pointer, touch, click, wheel or keyboard action on a visible page releases queued events. A browser records the UTC day locally after a successful report. Web Locks coordinate tabs where available. A return means activity on a previous UTC day within 30 days. The other bucket includes new browsers, cleared storage and longer absences. The source is the first active page’s coarse referrer category. Direct includes missing referrers. No URL, visitor key or stored date is submitted. Treat this as estimated daily active browsers. Summing across days yields browser-days, never distinct people over the period. Passive views and privacy opt-outs are absent.

Only filtered reports use the `v2:` prefix. Earlier unfiltered totals remain separate. Query the private D1 database with this read-only report.

```sql
SELECT day, sum(hits) AS active_browsers,
       sum(CASE WHEN event LIKE 'v2:visitor:return:%' THEN hits ELSE 0 END) AS returning,
       sum(CASE WHEN event LIKE 'v2:visitor:new:%' THEN hits ELSE 0 END) AS new_or_lapsed
FROM totals WHERE day BETWEEN date('now','-29 days') AND date('now')
AND event LIKE 'v2:visitor:%' GROUP BY day ORDER BY day DESC;

SELECT day,event,hits FROM totals
WHERE day BETWEEN date('now','-29 days') AND date('now')
AND (event LIKE 'v2:visitor:%' OR event LIKE 'v2:share%' OR event LIKE 'v2:invite%')
ORDER BY day DESC,event;
```

`share_native` and `invite_native` mean the browser resolved the share action. Delivery and public posts cannot be confirmed. Clipboard events count successful writes. Opening an X draft, starting a download and opening the share dialog each have their own counter. Avoid adding these together as completed shares.

# Search metrics

Each completed lookup posts one allowlisted event to the existing daily totals counter. The event contains only an outcome and the number of GitHub fetch attempts during the lookup, capped at 20. A completed search replaces the old separate search and empty events. Only the current activity protocol writes filtered counters. Browser opt-out, Do Not Track, Global Privacy Control and the server statistics switch apply.

- `route:index:0` counts a match from precomputed evidence or a static featured result.
- `route:cache:0` counts other successful lookups requiring no GitHub fetch, including repeated searches.
- `route:found:N` counts successes with GitHub requests, including checks for shorter paths.
- `route:miss:N` counts completed lookups with no route. New zero-call misses distinguish repeat legend results (repeat), two featured accounts (featured), and local evidence (local). A feed suffix takes precedence when the shared index was unavailable after retry. These flags describe conditions, not causality. Missing counts use route:miss:unknown. Older zeroes cannot be classified retroactively.
- `route_error` counts errors separately. Superseded searches do not submit outcomes.

These aggregate counters measure completed lookups and include shared routes, repeat visits and legend switches. Use the separate daily browser counters for audience estimates. Client reports are untrusted. Do not use them for verified rankings, billing or quota enforcement. Concurrent cancellations can affect fetch counts if a prior lookup still has queued reads. A cached response, the initial graph and the shared hop feed do not consume a GitHub fetch in this measurement.

Run the following read-only query against D1 for daily rates. The UTC date filter excludes leaderboard rows.

```sql
WITH outcomes AS (
  SELECT day, substr(event,4) AS event, hits,
         CAST(substr(event, 10 + instr(substr(event, 10), ':')) AS INTEGER) AS calls
  FROM totals
  WHERE day >= date('now','-29 days') AND day <= date('now')
    AND event LIKE 'v2:route:%'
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
