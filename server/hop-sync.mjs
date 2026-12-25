import {learnedProfiles} from "./growth.mjs";
import {excluded} from "../public/accounts.js";

// The only input to the collector is reviewed deployment configuration.
// Public visitors cannot supply usernames, evidence, weights or refresh times.
const hopSources = [
  {login:"RCGV1",id:119711889,org:"meshtastic",sort:"updated"},
  {login:"garthvh",id:1795163,org:"meshtastic",sort:"comments"},
];
const hopDay = 86400000;
const hopDigest = async text => Array.from(new Uint8Array(await crypto.subtle.digest(
  "SHA-256",new TextEncoder().encode(text))),b=>b.toString(16).padStart(2,"0")).join("");

export async function collectHops(request=fetch) {
  const profiles=[], evidence=[];
  let calls=0;
  async function read(path) {
    if (++calls > 4) throw Error("budget");
    const r=await request("https://api.github.com/"+path,{
      headers:{"User-Agent":"GitHop-public-index","Accept":"application/vnd.github+json"},
      redirect:"manual",signal:AbortSignal.timeout(8000)
    });
    if(!r.ok) {
      const limited=r.headers.get("x-ratelimit-remaining")==="0" || r.status===429 || r.headers.has("retry-after");
      if(limited) throw Error("quota");
      if(r.status===403) {
        const info=await r.json().catch(()=>({}));
        if(/rate limit/i.test(info.message||""))throw Error("quota");
        throw Error("denied-"+calls);
      }
      throw Error("github-"+r.status);
    }
    return r.json();
  }
  for(const source of hopSources) {
    const {login,id,org,sort}=source;
    const user=await read("users/"+login);
    if(user.id!==id || user.type!=="User" || user.login!==login || excluded(login)) throw Error("identity");
    const params=new URLSearchParams({q:"is:public org:"+org+" commenter:"+login+" -author:"+login,sort,per_page:100});
    const pages=await read("search/issues?"+params);
    if(pages.incomplete_results || !Array.isArray(pages.items))throw Error("incomplete");
    const edges=[], seen=new Set();
    for(const item of pages.items.slice(0,100)) {
      const actor=item.user;
      const match=item.html_url?.match(/^https:\/\/github\.com\/([\w-]+)\/([\w.-]+)\/(pull|issues)\/(\d+)$/);
      if(!match || match[1].toLowerCase()!==org || actor?.type!=="User" ||
         !Number.isSafeInteger(actor.id) || !Number.isSafeInteger(item.id) ||
         actor.id===id || excluded(actor.login) || !/^[\w-]{1,39}$/.test(actor.login) || seen.has(item.id))continue;
      const url=match.slice(1).join("/");
      seen.add(item.id);
      edges.push([actor.login,login,match[3]==="pull"?"PRs":"Issues","Commented on "+url,url]);
      evidence.push([id,actor.id,item.id,url]);
    }
    if(!edges.length) throw Error("empty");
    edges.sort((a,b)=>a[4].localeCompare(b[4]));
    profiles.push({a:login,edges,groups:[],sharedHop:true});
  }
  const payload=JSON.stringify(profiles);
  if(new TextEncoder().encode(payload).length>131072)throw Error("oversize");
  return {payload,evidence:JSON.stringify(evidence),items:evidence.length,digest:await hopDigest(payload),calls};
}

let hopCache;
export const latestHop = db=>db.prepare("SELECT digest,checked,items FROM hop_snapshots ORDER BY checked DESC LIMIT 1").first();
export async function refreshHops(db,request=fetch,now=Date.now()) {
  const day=new Date(now).toISOString().slice(0,10);
  const previous=await db.prepare("SELECT day,state,attempt,detail,started FROM hop_runs WHERE day=?").bind(day).first();
  // One extra recovery slot for legacy transport failures only. A quota
  // or permission response stops collection until the next UTC day.
  const transient = ["unavailable","github-403","github-502","github-503","github-504"].includes(previous?.detail);
  const cooldown = transient ? (previous.attempt === 1 ? 60000 : 120000) : 6*3600000;
  const limit = transient ? 3 : /^(quota|denied-)/.test(previous?.detail) ? 1 : 2;
  if(previous && (previous.state==="ok" || previous.attempt>=limit || previous.started>now-cooldown)){
    const {started,...status}=previous;
    return {...status,snapshot:await latestHop(db)};
  }
  // D1 serializes this claim across isolates. Bounded retries only.
  const claim=await db.prepare(`INSERT INTO hop_runs(day,attempt,started,state,detail) VALUES(?,1,?,'running','')
    ON CONFLICT(day) DO UPDATE SET attempt=attempt+1, started=excluded.started,state='running',detail=''
    WHERE attempt<? AND state!='ok' AND started<=? RETURNING attempt`).bind(day,now,limit,now-cooldown).first();
  if(claim){
    try {
      const snap=await collectHops(request);
      const old=await latestHop(db);
      if(old && snap.items<old.items/2)throw Error("coverage");
      await db.batch([
        db.prepare("INSERT OR REPLACE INTO hop_snapshots(digest,checked,payload,evidence,items) VALUES(?,?,?,?,?)")
          .bind(snap.digest,now,snap.payload,snap.evidence,snap.items),
        db.prepare("DELETE FROM hop_snapshots WHERE digest NOT IN (SELECT digest FROM hop_snapshots ORDER BY checked DESC LIMIT 2)"),
        db.prepare("UPDATE hop_runs SET state='ok',detail=? WHERE day=?").bind(String(snap.calls),day),
        db.prepare("DELETE FROM hop_runs WHERE day < date(?,'-30 days')").bind(day)
      ]);
      hopCache=undefined;
    } catch(e) {
      console.error("Index sync failed",e.name,String(e.message).slice(0,120));
      const reason=/^(github-\d+|denied-\d+|quota|identity|budget|coverage|empty|oversize|incomplete)$/.test(e.message)?e.message:"unavailable";
      await db.prepare("UPDATE hop_runs SET state='failed',detail=? WHERE day=?").bind(reason,day).run();
    }
  }
  const run=await db.prepare("SELECT day,state,attempt,detail FROM hop_runs WHERE day=?").bind(day).first();
  return {...run,snapshot:await latestHop(db)};
}

// Reading a snapshot must never enqueue upstream traffic or retire a
// known connection based solely on the time since the last manual import.
export async function hopFeed(db,{compact=false}={}) {
  const now=Date.now();
  if(hopCache?.db===db && hopCache.compact===compact && hopCache.until>now) return hopCache.value;
  const row=await db.prepare("SELECT payload FROM hop_snapshots ORDER BY checked DESC LIMIT 1").first();
  const learned=await learnedProfiles(db,now,compact);
  const value=compact ? JSON.stringify({v:2,snapshot:JSON.parse(row?.payload ?? "[]"),samples:learned}) : learned.length ? JSON.stringify([...JSON.parse(row?.payload ?? "[]"),...learned]) : row?.payload ?? "null";
  hopCache={db,compact,until:now+60000,value};
  return value;
}
