import {automated} from "../public/audience.js";
import {connectors} from "./connectors.mjs";
import {intake} from "./intake.mjs";
import {suggestOrg,publicGithub,growthStatus,growthMetrics,idleEnabled} from "./growth.mjs";
import {latestHop,hopFeed} from "./hop-sync.mjs";

// Public responses have a fixed set of cache keys. Never cache visitor queries,
// submissions, cookies or headers. Concurrent misses share a single D1 read.
const responseSlots=new Map();
const minuteLoad=new Map();
async function sharedRead(key,ttl,load){
  const now=Date.now(), slot=responseSlots.get(key);
  if(slot && slot.until>now)return slot.body;
  const body=Promise.resolve().then(load);
  responseSlots.set(key,{until:now+ttl,body});
  try{return await body}
  catch(e){if(responseSlots.get(key)?.body===body)responseSlots.delete(key);throw e}
}
function busy(route,max){
  const minute=Math.floor(Date.now()/60000);
  let state=minuteLoad.get(route);
  if(state?.minute!==minute){state={minute,used:0};minuteLoad.set(route,state)}
  return ++state.used>max;
}
export const apiPaths=new Set(["/connectors","/events","/inquiries","/project-hint","/hop-status","/hop-index"]);
// Discard old clients, link previews and known automation. Cloudflare bot
// signals are optional. Never persist agent strings, scores or request IPs.
function engagedBrowser(req){
  const h=req.headers, ua=h.get("user-agent"), bot=req.cf?.botManagement;
  return h.get("x-githop-activity")==="2" && h.get("sec-fetch-site")==="same-origin" &&
    !!ua && !automated(ua) && !bot?.verifiedBot && !(bot?.score>=1 && bot.score<30) &&
    !/prefetch|prerender/i.test([h.get("purpose"),h.get("sec-purpose")].join(" "));
}
export async function serveApi(req,env,ctx,reach){
  const {origin,pathname:path,search,searchParams}=new URL(req.url);
  const empty=status=>new Response(null,{status});
  const limited=()=>new Response(null,{status:429,headers:{"Retry-After":"60"}});
  const json=(body,seconds)=>new Response(body,{headers:{
    "Content-Type":"application/json","Cache-Control":"private, max-age="+seconds,
    "X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer"}});
  if(!apiPaths.has(path))return empty(404);
  if(search.length>128)return empty(400);
  if(req.method==="GET"){
    if(path==="/connectors"){
      for(const key of searchParams.keys()){
        if(!["login","period"].includes(key)||searchParams.getAll(key).length!==1)return empty(400);
      }
      const period=searchParams.get("period")??"week";
      if(searchParams.has("login")||!["all","week","month"].includes(period)){
        if(busy("lookup",600))return limited();
        return connectors(req,env.DB);
      }
      const rows=await sharedRead("board/"+period,300000,async()=>{
        const result=await connectors(req,env.DB);
        return result.text();
      });
      return json(rows,120);
    }
    const compact=path==="/hop-index" && search==="?v=2";
    if(search && !compact)return empty(400);
    if(path==="/hop-index"){
      try {
        // A browser may cancel its 2.5s request while another still needs
        // the shared D1 result. Keep the originating read alive until settled.
        const pending=sharedRead(compact?"feed2":"feed",60000,()=>hopFeed(env.DB,{compact}));
        ctx?.waitUntil?.(pending.catch(()=>{}));
        return json(await pending,300);
      } catch {
        // Never let a transient D1 error turn into a cached empty graph.
        return new Response(null,{status:503,headers:{"Cache-Control":"no-store","Retry-After":"1"}});
      }
    }
    if(path==="/hop-status")return json(await sharedRead("status",30000,async()=>JSON.stringify({
      mode:idleEnabled(env)?"on-demand+background":env.GITHOP_VERIFY==="on"?"on-demand":"paused",snapshot:await latestHop(env.DB),growth:await growthStatus(env.DB),
      scheduled:env.GITHOP_VERIFY==="on",allocation:await growthMetrics(env.DB)
    })),30);
    return empty(405);
  }
  if(req.method!=="POST"||path.startsWith("/hop-"))return empty(405);
  if(search || req.headers.get("origin")!==origin || req.headers.get("sec-fetch-site")==="cross-site")return empty(403);
  if(req.headers.get("content-type")!=="application/json")return empty(415);
  const maxBytes={"/inquiries":8192,"/events":96,"/project-hint":160,"/connectors":64}[path];
  const length=Number(req.headers.get("content-length"));
  if(!Number.isSafeInteger(length)||length<1||length>maxBytes||!req.body)return empty(413);
  if(req.headers.has("content-encoding"))return empty(415);
  if(env.GITHOP_STATS==="off" && (path==="/events"||path==="/connectors"))return empty(204);
  if(path!=="/inquiries" && (req.headers.get("sec-gpc")==="1"||req.headers.get("dnt")==="1"))return empty(204);
  // Best-effort protection per warm worker, separate from the atomic GitHub cap.
  const ceiling={"/inquiries":30,"/events":6000,"/connectors":6000,"/project-hint":600}[path];
  if(busy(path,ceiling))return limited();
  if(path==="/project-hint" && env.GITHOP_VERIFY!=="on")return empty(204);
  const count=path!=="/events" || engagedBrowser(req);
  // Bound actual bytes even on transports that do not enforce Content-Length.
  const reader=req.body.getReader(), bytes=new Uint8Array(length);
  let used=0;
  try{
    while(true){
      const {value,done}=await reader.read();
      if(done)break;
      if(used+value.byteLength>length){await reader.cancel();return empty(413)}
      bytes.set(value,used);
      used+=value.byteLength;
    }
    if(used!==length)return empty(400);
    const raw=new TextDecoder("utf-8",{fatal:true}).decode(bytes);
    req=new Request(req.url,{method:"POST",headers:req.headers,body:raw});
  }catch{return empty(400)}
  if(path==="/project-hint"){
    return suggestOrg(req,env.DB,ctx,publicGithub(env),reach);
  }
  if(path==="/connectors")return connectors(req,env.DB);
  return empty(await intake(path,await req.text(),(q,args)=>{
    if(!count)return;
    // Keep filtered counts separate from historical, unfiltered totals.
    if(path==="/events")args[0]="v2:"+args[0];
    return env.DB.prepare(q).bind(...args).run();
  }));
}
