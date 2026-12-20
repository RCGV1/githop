import { excluded } from "../public/accounts.js";

const isPerson = id => typeof id === "string" &&
  /^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/i.test(id) && !excluded(id);

// Coarse burst guard per worker isolate. No visitor or network identifiers.
const burst = new Map();
let minute = 0;
function limited(name) {
  const now = Math.floor(Date.now()/60000);
  if (minute !== now) { burst.clear(); minute = now; }
  const count = burst.get(name) || 0;
  if (count >= 60 || (!count && burst.size >= 10000)) return true;
  burst.set(name,count+1);
  return false;
}

export async function connectors(req, db) {
  const json = (data, status = 200) => Response.json(data, {
    status, headers: { "Cache-Control": "no-store" }
  });
  const url = new URL(req.url);
  if (req.method === "GET") {
    const login = url.searchParams.get("login");
    const period = url.searchParams.get("period") ?? "week";
    if (!["week","month","all"].includes(period) || (login !== null && !isPerson(login)))
      return json({},400);
    // Previous releases stored only all-time counts under 'connectors'.
    // New buckets have a separate prefix and exclude the current UTC day.
    const window = period === "all"
      ? "(day='connectors' OR (day >= 'path:' AND day < 'path:'||date('now')))"
      : "day >= 'path:'||date('now','-" + (period === "week" ? 7 : 30) +
        " days') AND day < 'path:'||date('now')";
    const query = "SELECT event AS login, (SUM(hits)/10)*10 AS hits FROM totals WHERE " +
      window + (login ? " AND event=?" : "") +
      " GROUP BY event HAVING SUM(hits)>=10 ORDER BY hits DESC,event LIMIT 10";
    const stmt = db.prepare(query);
    if (login) {
      const row = await stmt.bind(login.toLowerCase()).first();
      return json({ login, hits: row?.hits ?? null });
    }
    return json((await stmt.all()).results);
  }
  if (req.method !== "POST") return json({},405);
  if (req.headers.get("origin") !== url.origin ||
      req.headers.get("sec-fetch-site") === "cross-site" ||
      req.headers.get("content-type") !== "application/json" ||
      req.headers.get("dnt")==="1" || req.headers.get("sec-gpc")==="1") return json({},403);
  if (Number(req.headers.get("content-length")) > 64) return json({},413);
  const raw = await req.text();
  if (raw.length > 64) return json({},413);
  let id;
  try { id = JSON.parse(raw); } catch { return json({},400); }
  if (!isPerson(id)) return json({},400);
  const name=id.toLowerCase();
  if (limited(name)) return json({},429);
  await db.prepare("INSERT INTO totals(day,event,hits) VALUES('path:'||date('now'),?,1) ON CONFLICT(day,event) DO UPDATE SET hits=hits+1")
    .bind(name).run();
  return new Response(null,{status:204});
}
