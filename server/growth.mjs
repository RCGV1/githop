import {profilesFor} from "../public/feed.js";
import {extendReach} from "./reach.mjs";
import { excluded } from "../public/accounts.js";

const dayMs=86400000;
const dailyCalls=500, jobInterval=30000, pendingLimit=256;
const publicName = name => typeof name==="string" && /^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/i.test(name);
const userAccount = user => user?.type==="User" && Number.isSafeInteger(user.id) && user.id>0 &&
  publicName(user.login) && !excluded(user.login);

// A key identifies one public list, organization or thread. No account pair,
// arbitrary URL, route, or proposed relationship is accepted.
function threadKey(name) {
  if(typeof name!=="string")return;
  const match=/^([^/]+)\/([\w.-]{1,100})\/(issues|pull)\/([1-9]\d{0,9})$/i.exec(name);
  if(!match || !publicName(match[1]) || /^\.+$/.test(match[2]))return;
  return {repo:match[1]+"/"+match[2],pull:match[3].toLowerCase()==="pull",number:Number(match[4])};
}

export function verifiedThread(path,item,comments){
  const key=threadKey(path);
  const owner=item?.user;
  if(!key || !userAccount(owner) || !Number.isSafeInteger(item.id) || item.id<=0 ||
    item.number!==key.number || item.html_url?.toLowerCase()!=="https://github.com/"+path ||
    (key.pull ? item.base?.repo?.private!==false || item.base.repo.full_name?.toLowerCase()!==key.repo :
      item.pull_request || item.repository_url?.toLowerCase()!=="https://api.github.com/repos/"+key.repo))return [];
  const seen=new Set(), links=[];
  function add(writer,mode,commentId){
    if(!userAccount(writer) || writer.id===owner.id || writer.login.toLowerCase()===owner.login.toLowerCase() ||
       seen.has(writer.id) || links.length>=12)return;
    seen.add(writer.id);
    links.push({owner:owner.login,writer:writer.login,mode,path,ids:[owner.id,writer.id,item.id,commentId]});
  }
  if(key.pull && item.merged===true && item.merged_at)add(item.merged_by,"Reviews",null);
  for(const comment of comments.slice(0,100)){
    if(!Number.isSafeInteger(comment?.id) || comment.id<=0 ||
       comment.html_url!==item.html_url+"#issuecomment-"+comment.id ||
       comment.issue_url?.toLowerCase()!=="https://api.github.com/repos/"+key.repo+"/issues/"+key.number)continue;
    add(comment.user,key.pull?"PRs":"Issues",comment.id);
  }
  return links;
}

// The client cannot specify actors, evidence, a URL, or a score. Reconstruct
// relationships from GitHub's public event records, never issue body text.
export function verifiedDiscussions(org,events) {
  const links=[], seen=new Set();
  for(const e of events.slice(0,100)){
    if(e?.type!=="IssueCommentEvent" || e.public!==true || e.payload?.action!=="created" ||
        e.org?.login?.toLowerCase()!==org || !Number.isSafeInteger(e.org.id))continue;
    const {issue,comment}=e.payload;
    const owner=issue?.user, writer=comment?.user;
    if(!userAccount(owner) || !userAccount(writer) || owner.id===writer.id || owner.login.toLowerCase()===writer.login.toLowerCase() ||
       e.actor?.id!==writer.id || writer.login.toLowerCase()!==e.actor.login?.toLowerCase())continue;
    const name=e.repo?.name;
    if(!Number.isSafeInteger(e.repo?.id) || !/^[\w-]+\/[\w.-]+$/.test(name) ||
       name.split("/")[0].toLowerCase()!==org || !Number.isSafeInteger(issue.id) ||
       !Number.isSafeInteger(issue.number) || !Number.isSafeInteger(comment.id))continue;
    const type=issue.pull_request?"pull":"issues";
    const path=name+"/"+type+"/"+issue.number;
    if(issue.html_url!=="https://github.com/"+path ||
       comment.html_url!==issue.html_url+"#issuecomment-"+comment.id)continue;
    const key=issue.id+"/"+writer.id;
    if(seen.has(key))continue;
    seen.add(key);
    links.push({owner:owner.login,writer:writer.login,ids:[owner.id,writer.id,e.repo.id,issue.id,comment.id],
      mode:type==="pull"?"PRs":"Issues",path});
    if(links.length===12)break;
  }
  return links;
}

function listKey(key){
  if(typeof key!=="string")return;
  const match=/^(followers|following|members)\/([^/]+)$/.exec(key);
  if(!match || !publicName(match[2]) || (match[1]!=="members" && excluded(match[2])))return;
  return {kind:match[1],name:match[2]};
}

function listLinks(list,anchor,users){
  if(!Array.isArray(users))throw Error("missing page");
  const seen=new Set(), links=[];
  for(const user of users.slice(0,100)){
    if(!userAccount(user)||seen.has(user.id)||user.id===anchor?.id||
       user.login.toLowerCase()===list.name)continue;
    seen.add(user.id);
    if(list.kind==="members"){
      links.push({mode:"Orgs",org:list.name,member:user.login,ids:[user.id]});
    }else{
      // The person followed can travel to their follower, never the reverse.
      const [from,to]=list.kind==="followers"?[anchor,user]:[user,anchor];
      links.push({mode:"Social",owner:from.login,writer:to.login,ids:[from.id,to.id]});
    }
  }
  return links;
}

function callCost(key){
  return threadKey(key) || /^(following|followers)\//.test(key) ? 2 : 1;
}

// Estimated new ordered pairs per previously disconnected person. A new
// incoming edge inherits the anchor's downstream reach, and vice versa.
// Project reach is only a proxy until GitHub identifies the participants.
function anchorKey(key){
  const list=listKey(key), thread=threadKey(key);
  return list ? (list.kind==="members"?key:"user/"+list.name) :
    thread ? "repo/"+thread.repo : "members/"+key;
}
export function estimatedGain(key,index){
  const list=listKey(key);
  const [up,down]=index[anchorKey(key)]??[1,1];
  const gain=list?.kind==="following"?down:list?.kind==="followers"?up:up+down;
  return gain/callCost(key);
}

// No account IDs or verification metadata cross the wire. The only
// numeric identifier retained is the public comment permalink fragment.
export function packSample(links){
  links=links.filter(l=>l.mode==="Orgs"?!excluded(l.member):!excluded(l.owner)&&!excluded(l.writer));
  const first=links[0];
  if(first?.mode==="Orgs" && links.every(l=>l.mode==="Orgs" && l.org===first.org))
    return ["o",first.org,links.map(l=>l.member)];
  if(first?.mode==="Social" && links.every(l=>l.mode==="Social")){
    if(links.every(l=>l.writer===first.writer))return ["w",first.writer,links.map(l=>l.owner)];
    if(links.every(l=>l.owner===first.owner))return ["f",first.owner,links.map(l=>l.writer)];
  }
  return ["e",links.map(l=>[l.owner,l.writer,l.mode,l.path,l.mode==="Reviews"?null:l.ids?.at(-1)])];
}

export async function learnedProfiles(db,now=Date.now(),compact=false){
  // Reserve space for short-lived rosters independently of thread expiry.
  const day=Math.floor(now/dayMs);
  const selected=[];
  // Limit both D1 response size and browser graph growth. Favor recent,
  // useful samples and keep each resource whole. Never page by visitor.
  const limits=compact ? [["discussion",1024],["list",1024]] : [["discussion",384],["list",256]];
  for(const [category,limit] of limits){
    let remaining=category==="discussion"?640000:860000;
    // Fill leftover space only after serving user-triggered checks.
    let slots=limit;
    const included=new Set();
    for(const source of [category,"idle-"+category]){
      for(let offset=0;offset<limit && slots>0 && remaining>=128;offset+=96){
        const {results}=await db.prepare(`SELECT payload FROM org_samples
          WHERE state='verified' AND category=? AND expires>?
          ORDER BY expires DESC,gain DESC,rowid DESC LIMIT 96 OFFSET ?`)
          .bind(source,day,offset).all();
        for(const row of results){
          const links=JSON.parse(row.payload);
          if(compact){
            // ASCII-only public identifiers. Count serialized rows including
            // a separator, and admit entire resources in legacy priority order.
            const sample=packSample(links);
            const bytes=JSON.stringify(sample).length+1;
            if(bytes>remaining)continue;
            remaining-=bytes;
            selected.push(sample);
            if(--slots===0)break;
            continue;
          }
          // Each account gets one wrapper across all selected lists.
          // Reserve the punctuation and labels plus every occurrence of
          // each ASCII handle. Only charge for a wrapper after admission.
          const added=new Set();
          let size=0;
          for(const l of links){
            const name=l.member ?? l.writer;
            if(!included.has(name) && !added.has(name)){
              added.add(name);
              size+=52+name.length;
            }
            if(l.mode==="Social")size+=48+2*l.owner.length+3*l.writer.length;
            else if(l.mode==="Orgs")size+=30+2*l.org.length;
            else size+=108+2*l.owner.length+4*l.writer.length+2*l.path.length;
          }
          if(size>remaining)continue;
          for(const name of added)included.add(name);
          remaining-=size;
          selected.push(...links);
          if(--slots===0)break;
        }
        if(results.length<96 || remaining<128)break;
      }
    }
  }
  return compact ? selected : profilesFor(selected);
}

// Repeated work in a disconnected community is a useful signal even
// without search histories. Require distinct collaborators AND threads.
// Neither a repeated hint nor a crowd on one issue earns extra priority.
export function disconnectedWork(profiles,index) {
  const records = new Map();
  for(const {edges} of profiles)for(const [a,b,mode,,url] of edges) {
    if(!["Issues","PRs","Reviews"].includes(mode) || !url)continue;
    const thread=url.split("#")[0].toLowerCase();
    for(const [id,other] of [[a.toLowerCase(),b.toLowerCase()],[b.toLowerCase(),a.toLowerCase()]]) {
      if(index["user/"+id]?.[2] || id===other || excluded(id) || excluded(other))continue;
      if(!records.has(id))records.set(id,{people:new Set(),threads:new Set()});
      const record=records.get(id);
      record.people.add(other);
      record.threads.add(thread);
    }
  }
  const gaps=new Map();
  for(const [id,{people,threads}] of records) {
    const count=Math.min(people.size,threads.size);
    if(count>=2)gaps.set(id,count);
  }
  return gaps;
}

// Targets are in requests, not jobs. Borrow unused capacity for new
// evidence, never for rechecks. No client supplies a lane or a score.
export const targets={bridge:250,expand:150,explore:75,recheck:25};
export function chooseJob(rows,index,spent,day,left,gaps=new Map()){
  const choices=[];
  for(const row of rows){
    const cost=callCost(row.org);
    if(cost>left)continue;
    const tag=index[anchorKey(row.org)]?.[2];
    const list=listKey(row.org);
    const lane=row.refresh ? "recheck" :
      !tag ? "explore" : list?.kind==="following" ? "expand" :
      list?.kind==="followers" ? "explore" : "bridge";
    const used=spent[lane]??0;
    if(row.refresh && used+cost>targets.recheck)continue;
    const age=row.refresh ? 0 : Math.min(7,Math.max(0,day+7-row.expires));
    // A follower of an isolated account can lead outward to a root.
    const gap=list?.kind==="followers" && !tag ? gaps.get(list.name)??0 : 0;
    const score=Math.log2(1+estimatedGain(row.org,index))+3*age+Math.min(4,gap)+
      (tag===1 ? 4 : tag===2 ? 2 : 0);
    choices.push({key:row.org,lane,score,ratio:used/targets[lane],refresh:!!row.refresh});
  }
  return choices.sort((a,b)=>a.ratio-b.ratio || b.score-a.score)[0];
}

const growthCache=new WeakMap();
async function coverage(db,base,now){
  const cached=growthCache.get(db);
  if(cached && cached.until>now && cached.base===base)return cached;
  const profiles=await learnedProfiles(db,now);
  const result={base,profiles,index:extendReach(base,profiles),until:now+300000};
  growthCache.set(db,result);
  return result;
}

async function usage(db,date){
  const {results}=await db.prepare("SELECT event,hits FROM totals WHERE day=? AND event LIKE 'growth:%'").bind(date).all();
  return Object.fromEntries(results.map(r=>[r.event.slice(7),r.hits]));
}
function counter(db,date,name,value){
  return db.prepare(`INSERT INTO totals(day,event,hits) VALUES(?,?,?)
    ON CONFLICT(day,event) DO UPDATE SET hits=hits+excluded.hits`).bind(date,"growth:"+name,value);
}

let nextCheck=0;
const recentlySeen=new Set();
let localWindow=0;
// Dedicated OAuth app credentials for public data only. No user token,
// OAuth sign-in, or client-visible configuration is needed.
export function publicGithub(env,send=fetch) {
  const id=env.GITHUB_OAUTH_CLIENT_ID, secret=env.GITHUB_OAUTH_CLIENT_SECRET;
  if(!id || !secret)return send;
  return (url,options)=>{
    const dest=new URL(url);
    if(dest.origin!=="https://api.github.com" || !/^\/(orgs|repos|users)\//.test(dest.pathname))
      throw Error("Invalid public API endpoint");
    const headers=new Headers(options.headers);
    headers.set("Authorization","Basic "+btoa(id+":"+secret));
    return send(url,{...options,headers,redirect:"manual"});
  };
}

export async function suggestOrg(req,db,ctx,request=fetch,reach) {
  const url=new URL(req.url);
  if(req.method!=="POST"||url.search||req.headers.get("origin")!==url.origin ||
    req.headers.get("sec-fetch-site")==="cross-site" || req.headers.get("dnt")==="1" ||
    req.headers.get("sec-gpc")==="1" || req.headers.get("content-type")!=="application/json")
    return new Response(null,{status:403});
  if(Number(req.headers.get("content-length"))>160)return new Response(null,{status:413});
  const raw=await req.text();
  let name;
  try{name=JSON.parse(raw)}catch{}
  if(raw.length>160||(!publicName(name)&&!threadKey(name)&&!listKey(name)))return new Response(null,{status:400});
  const org=name.toLowerCase(), now=Date.now();
  if(now>=localWindow){recentlySeen.clear();localWindow=now+30000;}
  if(!recentlySeen.has(org)&&recentlySeen.size<pendingLimit){
    recentlySeen.add(org);
    ctx.waitUntil(queueOrg(db,org,now,request,reach).catch(()=>{recentlySeen.delete(org)}));
  }
  return new Response(null,{status:204});
}

export async function queueOrg(db,org,now=Date.now(),request=fetch,reach){
  const day=Math.floor(now/dayMs);
  await enqueue(db,org,day);
  if(now<nextCheck)return;
  nextCheck=now+jobInterval;
  try {
    const until=await drainOne(db,now,request,reach);
    if(until)nextCheck=until;
  } catch(e){nextCheck=now+jobInterval;throw e;}
}

async function enqueue(db,org,day){
  // One row per public resource. A duplicate never increments popularity.
  await db.prepare(`INSERT INTO org_samples(org,state,expires,payload)
    SELECT ?,'pending',?,'[]' WHERE (SELECT count(*) FROM org_samples WHERE state='pending' AND expires>?)<${pendingLimit}
    ON CONFLICT(org) DO UPDATE SET state='pending',expires=excluded.expires,payload='[]',items=0,gain=0
    WHERE org_samples.expires<=?`).bind(org,day+7,day,day).run();
}

// The last 200 reads are never available to background work. Release a
// little capacity each six-minute tick instead of front-loading the day.
export const demandReserve=200, idleLimit=dailyCalls-demandReserve;
const tickMs=360000;
export function idleEnabled(env) {
  return env.GITHOP_VERIFY==="on" && env.GITHOP_IDLE!=="off" &&
    !!env.GITHUB_OAUTH_CLIENT_ID && !!env.GITHUB_OAUTH_CLIENT_SECRET;
}
async function idleResource(db,pools,now,day,gaps,available) {
  const tick=Math.floor((now%dayMs)/tickMs);
  const hour=Math.floor(tick/10), slot=tick%10;
  const choices=[];
  // A disconnected collaborator needs followers, the reverse of expansion
  // from someone already connected. Require multiple verified work items.
  if(slot===3 && available>=2)
    for(const [id] of [...gaps].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0])).slice(0,4))
      if(publicName(id)&&!excluded(id))choices.push("followers/"+id);
  const kind=slot===0?"events":slot===2||slot===7?"members":"following";
  // Save fractional headroom for the next two-read follow check.
  const order=kind==="following" && tick<239 ? ["following"] : new Set([kind,"following","members","events"]);
  for(const type of order) {
    const pool=pools[type];
    if(!pool?.length || (type==="following" && available<2))continue;
    const perHour=type==="events"?1:type==="members"?2:7;
    const position=type==="events"?0:type==="members"?Number(slot>=7):[1,3,4,5,6,8,9].indexOf(slot);
    const start=(day%7)+(hour*perHour+Math.max(0,position))*7;
    // Neighboring days start on different ranks. Skip cached pages in
    // one bounded database query, without spending a GitHub request.
    for(let i=0;i<Math.min(8,pool.length);i++) {
      const name=pool[(start+i)%pool.length];
      if(publicName(name)&&!excluded(name))choices.push(type==="events"?name:type+"/"+name);
    }
  }
  if(!choices.length)return;
  const {results}=await db.prepare("SELECT org FROM org_samples WHERE expires>? AND org IN ("+
    choices.map(()=>"?").join(",")+")").bind(day,...choices).all();
  const seen=new Set(results.map(row=>row.org));
  return choices.find(key=>!seen.has(key));
}

// Idle samples and real work share the same atomic reservation and backoff.
export async function drainOne(db,now=Date.now(),request=fetch,reach=()=>({}),pools=null){
  const day=Math.floor(now/dayMs);
  const budget=await db.prepare("SELECT day,used,next FROM org_budget WHERE slot=1").first();
  const left=dailyCalls-(budget?.day===day?budget.used:0);
  if(left<=0 || now+jobInterval>=(day+1)*dayMs)return Math.max(budget?.next??0,(day+1)*dayMs);
  if(budget?.next>now)return budget.next;
  const {results}=await db.prepare("SELECT org,expires FROM org_samples WHERE state='pending' AND expires>? ORDER BY expires,random() LIMIT ?").bind(day,pendingLimit).all();
  const jobs=results.filter(row=>callCost(row.org)<=left);
  const idle=!jobs.length;
  if(idle && (!pools || results.length || left<=demandReserve))return;
  const date=new Date(now).toISOString().slice(0,10);
  const spent=await usage(db,date);
  // Only refresh useful evidence when there is real demand. Keep the old
  // evidence available until the replacement is verified or it expires.
  const pace=Math.ceil((Math.floor((now%dayMs)/tickMs)+1)*idleLimit*tickMs/dayMs);
  const available=Math.min(left-demandReserve,pace-(spent.idle??0));
  if(idle && available<1)return;
  if(!idle && (spent.recheck??0)<targets.recheck){
    const stale=await db.prepare(`SELECT org,expires,1 AS refresh FROM org_samples
      WHERE state='verified' AND category IN ('discussion','list') AND expires=? AND gain>0 ORDER BY gain DESC LIMIT 8`).bind(day+1).all();
    jobs.push(...stale.results);
  }
  const baseIndex=await reach();
  const view=await coverage(db,baseIndex,now);
  const {index}=view;
  if(!view.gaps)view.gaps=disconnectedWork(view.profiles,index);
  const seed=idle ? await idleResource(db,pools,now,day,view.gaps,available) : undefined;
  if(idle && (!seed || callCost(seed)>available))return;
  const {key,lane,refresh}=idle ? {key:seed,lane:"idle",refresh:false} : chooseJob(jobs,index,spent,day,left,view.gaps);
  const thread=threadKey(key), list=listKey(key);
  // Reserve both reads up front. On failure a crashed isolate may waste a
  // slot, but can never spend an unreserved call. Refund unused reads below.
  const reserved=callCost(key), next=now+jobInterval;
  // Slot 2 deduplicates cron retries without blocking demand on slot 1.
  if(idle) {
    const lease=await db.prepare(`INSERT INTO org_budget(slot,day,used,next) VALUES(2,?,0,?)
      ON CONFLICT(slot) DO UPDATE SET day=excluded.day,next=excluded.next
      WHERE org_budget.next<excluded.next RETURNING slot`)
      .bind(day,Math.floor(now/tickMs)).first();
    if(!lease)return;
  }
  const claim=await db.prepare(`INSERT INTO org_budget(slot,day,used,next,outcome) VALUES(1,?,?,?,'checking')
    ON CONFLICT(slot) DO UPDATE SET day=excluded.day,next=excluded.next,outcome=excluded.outcome,
    used=CASE WHEN org_budget.day=excluded.day THEN org_budget.used+excluded.used ELSE excluded.used END
    WHERE org_budget.next<=? AND org_budget.day<=excluded.day AND (org_budget.day<excluded.day OR org_budget.used+excluded.used<=${idle?idleLimit:dailyCalls}) RETURNING used`)
    .bind(day,reserved,next,now).first();
  if(!claim)return;
  let calls=0, phase="database", until=next, outcome;
  async function finish(status,added=0,writes=[]){
    if(status.endsWith("-error") || /^github-5/.test(status))until=Math.max(until,now+300000);
    await db.batch([...writes,counter(db,date,lane,calls),
      ...(added ? [counter(db,date,"connected",added)] : []),
      db.prepare("UPDATE org_budget SET next=?,outcome=?,used=used-? WHERE slot=1 AND next=?")
        .bind(until,status,reserved-calls,next)]);
    return until;
  }
  async function read(path){
    if(calls>=reserved)throw Error("budget");
    phase="network";
    calls++;
    const res=await request("https://api.github.com/"+path,{
      headers:{"User-Agent":"GitHop-public-index","Accept":"application/vnd.github+json"},
      redirect:"manual",signal:AbortSignal.timeout(8000)
    });
    phase="response";
    if(res.status===403||res.status===429){
      const reset=Number(res.headers.get("x-ratelimit-reset"))*1000 || 0;
      const retry=Number(res.headers.get("retry-after")) || 0;
      until=Math.max(now+3600000,reset,now+retry*1000);
      const limited=res.status===429 || res.headers.get("x-ratelimit-remaining")==="0" ||
        res.headers.has("retry-after") || /rate limit/i.test((await res.json().catch(()=>({})))?.message??"");
      outcome=limited?"rate-limited":"github-403";
      throw Error("defer");
    }
    if(!res.ok){
      outcome="github-"+res.status;
      if([301,302,404,410,422].includes(res.status))return null;
      throw Error("defer");
    }
    return res.json();
  }
  try {
    await db.prepare("DELETE FROM org_samples WHERE expires<=?").bind(day).run();
    let links=[];
    if(list?.kind==="members"){
      const members=await read("orgs/"+list.name+"/public_members?per_page=100");
      if(members)links=listLinks(list,null,members);
    }else if(list){
      const anchor=await read("users/"+list.name);
      if(userAccount(anchor) && anchor.login.toLowerCase()===list.name){
        const users=await read("users/"+list.name+"/"+list.kind+"?per_page=100");
        if(users)links=listLinks(list,anchor,users);
      }
    }else if(thread){
      const base="repos/"+thread.repo+"/";
      const item=await read(base+(thread.pull?"pulls/":"issues/")+thread.number);
      if(item && userAccount(item.user)){
        const comments=item.comments===0 ? [] :
          await read(base+"issues/"+thread.number+"/comments?per_page=100");
        if(comments)links=verifiedThread(key,item,comments);
      }
    }else if(publicName(key)){
      const events=await read("orgs/"+key+"/events?per_page=100");
      if(events)links=verifiedDiscussions(key,events);
    }else return finish("invalid");
    phase="database";
    const state=links.length?"verified":"empty";
    const lifetime=links.length && !list ? 30 : 7;
    const profiles=links.length ? view.profiles.concat(profilesFor(links)) : view.profiles;
    const updated=links.length ? extendReach(view.base,profiles) : index;
    const added=Object.keys(updated).filter(k=>updated[k][2] && !index[k]?.[2]).length;
    const gain=Math.round(estimatedGain(key,index)*links.length);
    const writes=idle ? [db.prepare(`INSERT INTO org_samples(org,state,expires,payload,items,category,gain)
      VALUES(?,?,?,?,?,?,?) ON CONFLICT(org) DO NOTHING`)
      .bind(key,state,day+7,JSON.stringify(links),links.length,list?"idle-list":"idle-discussion",added)]
      : [db.prepare("UPDATE org_samples SET state=?,expires=?,payload=?,items=?,category=?,gain=? WHERE org=? AND state=?")
      .bind(state,day+lifetime,JSON.stringify(links),links.length,list?"list":"discussion",gain,key,refresh?"verified":"pending")];
    const done=await finish(outcome??state,added,writes);
    const gaps = !idle && !list && !refresh && links.length && !added
      ? disconnectedWork(profiles,updated) : undefined;
    if(refresh)growthCache.delete(db);
    else if(links.length)growthCache.set(db,{...view,profiles,index:updated,gaps});
    // Expand at most one new collaborator per verified discussion sample.
    // Follow lists and rechecks cannot trigger more expansion.
    if(!idle && !list && !refresh && added){
      const candidates=new Map();
      for(const link of links)for(const name of [link.owner,link.writer]){
        const id=name.toLowerCase(), k="user/"+id;
        if(updated[k]?.[2] && !index[k]?.[2])
          candidates.set(id,(candidates.get(id)??0)+(link.mode==="Reviews"?2:1));
      }
      const best=[...candidates].sort((a,b)=>b[1]-a[1])[0];
      if(best)await enqueue(db,"following/"+best[0],day).catch(()=>{});
    }else if(gaps){
      // Only nominate someone just verified, never recursively crawl lists.
      const touched=new Set(links.flatMap(l=>[l.owner.toLowerCase(),l.writer.toLowerCase()]));
      const candidate=[...touched].filter(id=>gaps.has(id))
        .sort((a,b)=>gaps.get(b)-gaps.get(a) || a.localeCompare(b))[0];
      // An unconnected PR can also reveal a maintainer directly. Require
      // two distinct verified participants and a reply or merge by the
      // repository owner. Never infer participation from a repository name.
      const owner=thread?.pull && links.length>=2 ? thread.repo.split("/")[0] : null;
      const participant=owner && !updated["user/"+owner]?.[2] &&
        links.some(link=>link.writer.toLowerCase()===owner);
      const anchor=candidate ?? (participant ? owner : null);
      if(anchor)await enqueue(db,"followers/"+anchor,day).catch(()=>{});
    }
    return done;
  } catch {
    return finish(outcome??phase+"-error");
  }
}

export async function growthStatus(db,now=Date.now()){
  const day=Math.floor(now/dayMs);
  const budget=await db.prepare("SELECT used,day,outcome,next FROM org_budget WHERE slot=1").first();
  const counts=await db.prepare(`SELECT count(*) FILTER(WHERE state='pending') AS pending,
    count(*) FILTER(WHERE state='verified') AS verified,
    coalesce(sum(items) FILTER(WHERE state='verified'),0) AS activeRecords FROM org_samples WHERE expires>?`).bind(day).first();
  const wait=budget?.day===day && budget.used>=dailyCalls ? Math.max(budget.next,(day+1)*dayMs) : budget?.next;
  return {dailyLimit:dailyCalls,...(counts.pending ? {retryAfterMinutes:Math.max(0,Math.ceil(((wait??0)-now)/60000))} : {}),requestsToday:budget?.day===day?budget.used:0,lastCheck:budget?.outcome??"none",...counts};
}


export async function growthMetrics(db,now=Date.now()){
  const {connected=0,...requests}=await usage(db,new Date(now).toISOString().slice(0,10));
  const total=Object.values(requests).reduce((a,b)=>a+b,0);
  return {targets,idleLimit,demandReserve,requests,connected,connectedPerRequest:total?Number((connected/total).toFixed(3)):null};
}
