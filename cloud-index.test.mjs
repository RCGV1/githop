import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {refreshHops,hopFeed} from './server/hop-sync.mjs';
import {browserRoutes} from './public/routes.js';
import {modes} from './public/graph.js';
function store(){
 const sql=new DatabaseSync(":memory:");
 sql.exec(readFileSync("server/drizzle/0000_brief_tag.sql","utf8"));
 sql.exec(readFileSync("server/drizzle/0002_sour_typhoid_mary.sql","utf8"));
 sql.exec(readFileSync("server/drizzle/0003_verification_status.sql","utf8"));
 sql.exec(readFileSync("server/drizzle/0001_powerful_brother_voodoo.sql","utf8"));
 sql.exec(readFileSync("server/drizzle/0004_growth_capacity.sql","utf8"));
 return {sql,prepare(q){
   const s=sql.prepare(q);
   const wrap=(...args)=>({all:()=>({results:s.all(...args)}),first:()=>s.get(...args),run:()=>s.run(...args),bind:wrap});
   return wrap();
 },batch:qs=>qs.map(q=>q.run())}
}
const t=Date.now();
function fake(url) {
 if(url.includes("users/"))return Response.json(url.endsWith("RCGV1")?
   {login:"RCGV1",type:"User",id:119711889}:{login:"garthvh",type:"User",id:1795163});
 assert.match(new URL(url).searchParams.get("q"),/is:public org:meshtastic/);
 const item={id:101,user:{login:"friend",type:"User",id:5},html_url:"https://github.com/meshtastic/project/issues/12",body:"discard me"};
 return Response.json({items:[item,item,{...item,id:103,user:{id:42,login:"robot",type:"Bot"}}]});
}
test("Concurrent daily refreshes share a claim, store IDs privately and publish only work links",async()=>{
 const db=store();let calls=0;
 const run=()=>refreshHops(db,url=>{calls++;return fake(url)},t);
 await Promise.all(Array.from({length:24},run));
 const status=await run();
 assert.equal(calls,4);
 assert.equal(status.snapshot.items,2);
 assert.equal(status.state,"ok");
 const body=await hopFeed(db,{waitUntil(){}});
 assert.doesNotMatch(body,/119711889|discard me|robot/);
 assert.equal(JSON.parse(body)[0].edges.length,1);
 const next=await refreshHops(db,fake,t+86400000);
 assert.equal(next.snapshot.digest,status.snapshot.digest);
 assert.equal(db.sql.prepare("SELECT count(*) n FROM hop_snapshots").get().n,1);
});
test("Failure keeps last snapshot, caps retries and rejects identity changes",async()=>{
 const db=store();let calls=0;
 // Keep the four probes within one UTC day regardless of the test runner clock.
 const t=Date.UTC(2026,11,20);
 const ok=await refreshHops(db,fake,t);
 const run=hours=>refreshHops(db,()=>{calls++;return Response.json({id:6,type:"User",login:"RCGV1"})},t+hours*3600000);
 for(const hours of [24,25,30,31]){
   const r=await run(hours);assert.equal(r.detail,"identity");assert.equal(r.snapshot.digest,ok.snapshot.digest);
 }
 assert.equal(calls,2);
 await run(48);
 assert.equal(calls,3);
});
test("Shared sources reach legends without upstream calls and retain direction",async()=>{
 const base=[{a:"member",sharedHop:true,groups:[],edges:[["member","peer","PRs"],["peer","legend","Social"]]}];
 const run=browserRoutes({base,legends:[["legend"]],api:{social:async()=>{throw Error("unexpected GitHub request")}}});
 const result=await run({a:"Member",b:"legend",enabled:modes});
 assert.equal(result.partial,undefined);
 assert.deepEqual(result.paths.legend.map(e=>e.to),["peer","legend"]);
 assert.equal(result.communityEligible,true);
});
test("A quota response preserves the last good generation and stops retries for that UTC day",async()=>{
 const db=store(), day=Date.UTC(2026,11,20);
 const before=await refreshHops(db,fake,day);
 let calls=0;
 for(const h of [24,25,36,47]){
   const result=await refreshHops(db,()=>{calls++;return new Response(null,{status:403,headers:{"x-ratelimit-remaining":"0"}})},day+h*3600000);
   assert.equal(result.detail,"quota");
   assert.deepEqual(result.snapshot,before.snapshot);
 }
 assert.equal(calls,1);
 const after=await refreshHops(db,fake,day+48*3600000);
 assert.equal(after.state,"ok");
 assert.equal(after.snapshot.checked,day+48*3600000);
});
test("Budget stays bounded during persistent upstream failures and rejects partial data",async()=>{
 const db=store(), day=Date.UTC(2026,11,20);
 let calls=0;
 for (const h of [0,1,2,3,8,12,23])
   await refreshHops(db,()=>{calls++;return new Response(null,{status:503})},day+h*3600000);
 assert.equal(calls,3);
 const broken=await refreshHops(db,url=>url.includes("users/")?fake(url):Response.json({incomplete_results:true}),day+86400000);
 assert.equal(broken.detail,"incomplete");
 assert.equal(broken.snapshot,undefined);
});
test("Reading a month-old index keeps its evidence and never starts a job",async()=>{
 const db=store();
 await refreshHops(db,fake,t-30*86400000);
 const value=await hopFeed(db,{waitUntil(){assert.fail("unexpected job")}});
 assert.equal(JSON.parse(value).length,2);
 assert.equal(db.sql.prepare("SELECT count(*) AS n FROM hop_runs").get().n,1);
});

import {growthStatus,verifiedDiscussions, learnedProfiles, queueOrg, drainOne, suggestOrg} from './server/growth.mjs';
const issueURL="https://github.com/team/project/issues/3";
const discussion={public:true,type:"IssueCommentEvent",org:{login:"team",id:5},
 repo:{name:"team/project",id:12},actor:{id:2,login:"peer"},
 payload:{action:"created",issue:{id:77,number:3,user:{type:"User",id:1,login:"author"},html_url:issueURL},
 comment:{id:8,user:{login:"peer",type:"User",id:2},html_url:issueURL+"#issuecomment-8",body:"never store me"}}};
test("Public discussion verification requires matching participants, project, event and URL",()=>{
 const invalid=[];
 for(const change of [e=>e.public=false,e=>e.org.login="other",e=>e.repo.name="other/project",
 e=>e.payload.issue.user.type="Bot",e=>e.actor.id=11,e=>e.payload.issue.user.id=2,
 e=>e.payload.comment.html_url="other",e=>e.payload.issue.user.login="ghost"]){
   const copy=structuredClone(discussion); change(copy); invalid.push(copy);
 }
 assert.deepEqual(verifiedDiscussions("team",invalid),[]);
 assert.equal(verifiedDiscussions("team",[discussion,discussion]).length,1);
});
test("A new browser reuses a verified discussion to reach a legend without GitHub",async()=>{
 const db=store();let calls=0;
 const request=url=>{
   assert.equal(url,"https://api.github.com/orgs/team/events?per_page=100");
   calls++;return Response.json([discussion]);
 };
 await queueOrg(db,"team",t,request);
 await queueOrg(db,"team",t+3600001,request);
 assert.equal(calls,1);
 const feed=await hopFeed(db);
 assert.doesNotMatch(feed,/never store me|ids/);
 const base=[...JSON.parse(feed),{a:"legend",groups:[],edges:[["peer","bridge","Social"],["bridge","legend","Social"]]}];
 const run=browserRoutes({base,legends:[["legend"]],api:{social(){throw Error("unexpected request")}}});
 const result=await run({a:"author",b:"legend",enabled:modes});
 assert.deepEqual(result.paths.legend.map(e=>e.to),["peer","bridge","legend"]);
 assert.equal(result.partial,undefined);
 assert.deepEqual(await learnedProfiles(db,t+30*86400000),[]);
});
test("Atomic worker allowance limits simultaneous arrivals and rolls over daily",async()=>{
 const db=store(), day=Date.UTC(2027,0,1),minute=60000;
 for(let i=0;i<525;i++)db.sql.prepare("INSERT INTO org_samples(org,state,expires,payload) VALUES(?,?,?,?)").run("org"+i,"pending",99999,"[]");
 let calls=0;
 const run=h=>drainOne(db,day+h*minute,()=>{calls++;return Response.json([])});
 await Promise.all(Array.from({length:25},()=>run(0)));
 assert.equal(calls,1);
 for(let h=1;h<510;h++)await run(h);
 assert.equal(calls,500);
 assert.equal((await growthStatus(db,day)).requestsToday,500);
 await run(1440);
 assert.equal(calls,501);
});
test("Only one name may be suggested and privacy signals disable ingestion",async()=>{
 const origin="https://example.org";
 const send=(data,extra={})=>suggestOrg(new Request(origin+"/project-hint",{method:"POST",
 headers:{"Content-Type":"application/json",origin,...extra},body:JSON.stringify(data)}),null,{waitUntil(){assert.fail()}});
 for(const body of [["name","target"],{org:"team"},"name/target"])assert.equal((await send(body)).status,400);
 for(const signal of [{"sec-gpc":"1"},{dnt:"1"},{origin:"https://another.org"}])assert.equal((await send("team",signal)).status,403);
});
test("Only the starting account's project can be suggested, excluding both endpoints",async()=>{
 const api={social:async()=>({edges:[],groups:[]}),code:async id=>({edges:[],groups:[],orgHints:["alice","bob",id+"team"]})};
 const run=browserRoutes({base:[],legends:[],api});
 const result=await run({a:"alice",b:"bob",enabled:["Files"]});
 assert.deepEqual(result.orgHints,["aliceteam"]);
});
test("Rate limits pause the whole queue and expose only aggregate status",async()=>{
 const db=store(),day=Date.UTC(2027,0,1);
 db.sql.prepare("INSERT INTO org_samples(org,state,expires,payload) VALUES(?,?,?,?)").run("team","pending",99999,"[]");
 await drainOne(db,day,()=>new Response(null,{status:429,headers:{"retry-after":"8000"}}));
 let calls=0;
 await drainOne(db,day+7200000,()=>{calls++});
 assert.equal(calls,0);
 assert.deepEqual(await growthStatus(db,day),{dailyLimit:500,activeRecords:0,requestsToday:1,lastCheck:"rate-limited",retryAfterMinutes:134,pending:1,verified:0});
 await drainOne(db,day+8000000,()=>Response.json([discussion]));
 assert.deepEqual(await growthStatus(db,day),{dailyLimit:500,activeRecords:1,requestsToday:2,lastCheck:"verified",pending:0,verified:1});
});

import {verifiedThread} from "./server/growth.mjs";
const person=(id,login)=>({type:"User",id,login});
const prPath="team/project/pull/3";
const pull={id:52,user:person(3,"owner"),number:3,merged:true,merged_at:"2026-11-01",
 merged_by:person(4,"maintainer"),base:{repo:{private:false,full_name:"Team/Project"}},
 html_url:"https://github.com/Team/Project/pull/3",comments:6};
const reply=(user,id=901)=>({id,user,body:"private local fixture",
 html_url:pull.html_url+"#issuecomment-"+id,issue_url:"https://api.github.com/repos/Team/Project/issues/3"});
const replies=[reply(person(5,"visitor")),reply(person(5,"visitor"),902),reply(pull.user,903),
 reply(pull.merged_by,904),reply({...person(6,"automated"),type:"Bot"},905),
 {...reply(person(7,"someone"),906),issue_url:"other"}];
const enqueue=(db,key)=>db.sql.prepare("INSERT INTO org_samples(org,state,expires,payload) VALUES(?,?,?,?)").run(key,"pending",99999,"[]");
test("A browser suggests source work independently of the chosen path and omits endpoint handles",async()=>{
 const api={social:async()=>({edges:[],groups:[]}),comments:async id=>id==="visitor"?[
  ["owner","visitor","PRs","",prPath],["target","visitor","Issues","","team/project/issues/5"],
  ["owner","visitor","Issues","","visitor/project/issues/6"],["other","visitor","PRs","","target/project/pull/7"]
 ]:[["other","target","PRs","","team/project/pull/99"]]};
 const run=browserRoutes({base:[],legends:[],api});
 const result=await run({a:"visitor",b:"target",enabled:["Issues","PRs"]});
 assert.deepEqual(result.resourceHints,[prPath]);
});
test("Two reads recover a merger and a commenter, and another search can reuse both",async()=>{
 const db=store();enqueue(db,prPath);
 const urls=[];
 const request=url=>{urls.push(url);return Response.json(url.includes("/pulls/")?pull:replies)};
 await Promise.all(Array.from({length:24},()=>drainOne(db,t,request)));
 assert.deepEqual(urls,["https://api.github.com/repos/team/project/pulls/3",
  "https://api.github.com/repos/team/project/issues/3/comments?per_page=100"]);
 const feed=await hopFeed(db);
 assert.doesNotMatch(feed,/private local fixture|someone|automated/);
 const base=JSON.parse(feed);
 assert.deepEqual(base.map(p=>p.edges[0][4]),[prPath,prPath+"#issuecomment-901"]);
 const result=await browserRoutes({base,legends:[["maintainer"]],api:{}})({a:"visitor",b:"maintainer",enabled:modes});
 assert.deepEqual(result.paths.maintainer.map(e=>e.to),["owner","maintainer"]);
 assert.equal(result.partial,undefined);
 await queueOrg(db,prPath,t+7200000,request);
 assert.equal(urls.length,2);
});
test("Public issue authors connect only to commenters on their exact thread",()=>{
 const issue={...discussion.payload.issue,repository_url:"https://api.github.com/repos/team/project"};
 const comment={...discussion.payload.comment,issue_url:issue.repository_url+"/issues/3"};
 const path="team/project/issues/3";
 assert.equal(verifiedThread(path,issue,[comment])[0].mode,"Issues");
 assert.deepEqual(verifiedThread(path,{...issue,number:4},[comment]),[]);
 assert.deepEqual(verifiedThread(prPath,{...pull,base:{repo:{private:true,full_name:"team/project"}}},replies),[]);
 assert.deepEqual(verifiedThread(prPath,{...pull,merged:false},[]),[]);
});
test("A comment-free merge refunds a read and two reads cannot overrun the last daily slot",async()=>{
 const db=store(),day=Date.UTC(2027,0,1);
 enqueue(db,prPath);
 await drainOne(db,day,()=>Response.json({...pull,comments:0}));
 assert.equal((await growthStatus(db,day)).requestsToday,1);
 db.sql.exec("UPDATE org_budget SET used=499");
 enqueue(db,"team/project/issues/4");let calls=0;
 await drainOne(db,day+3600000,()=>{calls++;return Response.json([])});
 assert.equal(calls,0);
 enqueue(db,"team");
 await drainOne(db,day+3600000,()=>{calls++;return Response.json([])});
 assert.equal(calls,1);
 assert.equal((await growthStatus(db,day)).requestsToday,500);
});
test("An interrupted comment lookup stays pending without partial writes and retries after the cooldown",async()=>{
 const db=store(),day=Date.UTC(2027,0,1);
 enqueue(db,prPath);
 const request=url=>url.includes("/pulls/")?Response.json(pull):Response.json({message:"API rate limit exceeded"},{status:403});
 await drainOne(db,day,request);
 assert.equal((await growthStatus(db,day)).lastCheck,"rate-limited");
 assert.deepEqual(await learnedProfiles(db,day),[]);
 await drainOne(db,day+3600000,url=>Response.json(url.includes("/pulls/")?pull:replies));
 assert.equal((await growthStatus(db,day+3600000)).verified,1);
});
test("Fresh custom search joins independently learned segments with no GitHub reads",async()=>{
 const segment=(a,b)=>({a,learned:true,groups:[],edges:[[a,b,"PRs","",a+"/repo/pull/1"]]});
 const base=[segment("alex","bo"),segment("cy","bo"),segment("dee","cy")];
 let calls=0;
 const run=browserRoutes({base,legends:[],api:{social(){calls++;throw Error("unexpected call")}}});
 const result=await run({a:"alex",b:"dee",enabled:modes});
 assert.deepEqual(result.paths.dee.map(e=>e.to),["bo","cy","dee"]);
 assert.equal(calls,0);
 assert.equal(result.resourceHints,undefined);
});
test("A missing work link after a follow takes priority over unrelated source projects",async()=>{
 const api={social:async()=>({edges:[["alex","bo","Social"]],groups:[]}),
  comments:async id=>id==="alex"?[["other","alex","Issues","","team/repo/issues/5"]]:[],
  cachedFollowerWork:async()=>[{a:"bo",groups:[],edges:[["cy","bo","PRs","",prPath]]}]};
 const base=[{a:"cy",groups:[],edges:[["cy","legend","Social"]]}];
 const run=browserRoutes({base,legends:[["legend"]],api});
 const result=await run({a:"alex",b:"legend",enabled:["Social","PRs","Issues"]});
 assert.deepEqual(result.paths.legend.map(e=>e.to),["bo","cy","legend"]);
 assert.deepEqual(result.resourceHints,[prPath,"following/bo"]);
});

import {publicGithub} from "./server/growth.mjs";
test("Dedicated public OAuth quota is optional, server-only and retains the daily budget",async()=>{
 const db=store(),day=Date.UTC(2027,0,1);
 enqueue(db,prPath);
 const sent=[];
 const send=(url,options)=>{sent.push(options);return Response.json(url.includes("/pulls/")?pull:replies)};
 assert.equal(publicGithub({},send),send);
 const request=publicGithub({GITHUB_OAUTH_CLIENT_ID:"fixture",GITHUB_OAUTH_CLIENT_SECRET:"placeholder"},send);
 await drainOne(db,day,request);
 assert.equal(sent.length,2);
 for(const opt of sent){
   assert.equal(opt.headers.get("authorization"),"Basic "+btoa("fixture:placeholder"));
   assert.equal(opt.redirect,"manual");
 }
 assert.equal((await growthStatus(db,day)).requestsToday,2);
 assert.doesNotMatch(JSON.stringify(await learnedProfiles(db,day)),/placeholder|fixture|Basic/);
});

import {estimatedGain} from "./server/growth.mjs";
import {reachIndex} from "./server/reach.mjs";
const socialDay=Date.UTC(2028,0,1);
test("Following + followers yield exactly the permitted direction, with real IDs, expiry and no bot edges",async()=>{
 const db=store(),calls=[];
 const request=url=>{
   calls.push(url);
   if(url.includes("/following?"))return Response.json([person(2,"alex"),person(2,"alex"),person(1,"bridge"),
      person(5,"ghost"),{...person(6,"service"),type:"Bot"}]);
   if(url.includes("/followers?"))return Response.json([person(3,"lin")]);
   return Response.json(person(1,"Bridge"));
 };
 enqueue(db,"following/bridge");await drainOne(db,socialDay,request);
 enqueue(db,"followers/bridge");await drainOne(db,socialDay+3600000,request);
 const base=await learnedProfiles(db,socialDay);
 assert.deepEqual(base.flatMap(p=>p.edges).map(e=>e.slice(0,3)).sort(),[["Bridge","lin","Social"],["alex","Bridge","Social"]]);
 const run=browserRoutes({base,legends:[],api:{social:async()=>({edges:[],groups:[]})}});
 const result=await run({a:"alex",b:"lin",enabled:["Social"]});
 assert.deepEqual(result.paths.lin.map(e=>e.to),["Bridge","lin"]);
 assert.equal((await run({a:"lin",b:"alex",enabled:["Social"]})).paths.alex,null);
 assert.equal(calls.length,4);
 assert.deepEqual(await learnedProfiles(db,socialDay+7*86400000),[]);
});
test("One public roster costs one read and stores memberships linearly, even with 100 members",async()=>{
 const db=store();enqueue(db,"members/team");
 const calls=[];
 await drainOne(db,socialDay,url=>{
  calls.push(url);return Response.json(Array.from({length:100},(_,i)=>person(i+1,"member"+i)));
 });
 assert.deepEqual(calls,["https://api.github.com/orgs/team/public_members?per_page=100"]);
 const base=await learnedProfiles(db,socialDay);
 assert.equal(base.length,100);
 assert.equal(base.flatMap(p=>p.edges).length,0);
 const run=browserRoutes({base,legends:[],api:{}});
 const result=await run({a:"member5",b:"member89",enabled:["Orgs"]});
 assert.equal(result.paths.member89[0].m,"Orgs");
 assert.equal(result.partial,undefined);
});
test("A bot or renamed account uses only one request and cannot supply a follow list",async()=>{
 for(const account of [{...person(1,"bridge"),type:"Bot"},person(1,"newname")]){
  const db=store();enqueue(db,"following/bridge");
  await drainOne(db,socialDay,()=>Response.json(account));
  assert.equal((await growthStatus(db,socialDay)).requestsToday,1);
  assert.deepEqual(await learnedProfiles(db,socialDay),[]);
 }
});
test("Reach estimates honor direction, shared groups and loops. A high reach roster gets the first slot",async()=>{
 const index=reachIndex([{a:"alex",edges:[["alex","bo","Social"],["bo","cy","Issues"],["cy","bo","Social"]],groups:[]},
 {a:"cy",edges:[],groups:[["Orgs","team"]]},{a:"dee",edges:[],groups:[["Orgs","team"]]}]);
 assert.deepEqual(index["user/alex"],[1,4]);
 assert.deepEqual(index["members/team"],[4,3]);
 assert.ok(estimatedGain("following/alex",index)>estimatedGain("followers/alex",index));
 const db=store();
 for(const key of ["following/alex","members/team","members/unknown"])enqueue(db,key);
 let url;
 await drainOne(db,socialDay,u=>{url=u;return Response.json([])},()=>index);
 assert.equal(url,"https://api.github.com/orgs/team/public_members?per_page=100");
});
test("Suggestions favor the missing follow or public roster on a path without including endpoints",async()=>{
 const base=[{a:"bridge",edges:[["bridge","lin","Social"]],groups:[]}];
 const social=async()=>({edges:[["alex","bridge","Social"]],groups:[]});
 const run=browserRoutes({base,legends:[["lin"]],api:{social}});
 const result=await run({a:"alex",b:"lin",enabled:["Social"]});
 assert.deepEqual(result.resourceHints,["following/bridge"]);
 const member=async()=>({edges:[],groups:[["Orgs","Team","orgs/Team/people"]]});
 const orgRun=browserRoutes({base:[],legends:[],api:{social:member}});
 const orgResult=await orgRun({a:"alex",b:"lin",enabled:["Orgs"]});
 assert.deepEqual(orgResult.resourceHints,["members/team"]);
});
test("A follow involving only the two search fields produces no account hint",async()=>{
 const run=browserRoutes({base:[],legends:[["lin"]],api:{social:async()=>({edges:[["alex","lin","Social"]],groups:[]})}});
 assert.equal((await run({a:"alex",b:"lin",enabled:["Social"]})).resourceHints,undefined);
});
test("An older low-reach job can outrank a new suggestion, and an org fits the final slot",async()=>{
 const db=store();
 enqueue(db,"members/known");enqueue(db,"members/older");
 db.sql.prepare("UPDATE org_samples SET expires=? WHERE org=?").run(socialDay/86400000+7,"members/known");
 db.sql.prepare("UPDATE org_samples SET expires=? WHERE org=?").run(socialDay/86400000+1,"members/older");
 let url;
 await drainOne(db,socialDay,u=>{url=u;return Response.json([])},()=>({"members/known":[10000,10000]}));
 assert.equal(url,"https://api.github.com/orgs/older/public_members?per_page=100");
 db.sql.exec("UPDATE org_budget SET used=499");
 enqueue(db,"following/bridge");
 await drainOne(db,socialDay+3600000,u=>{url=u;return Response.json([])});
 assert.equal(url,"https://api.github.com/orgs/known/public_members?per_page=100");
 assert.equal((await growthStatus(db,socialDay)).requestsToday,500);
});
test("The 500-call budget admits 250 two-read jobs without losing verified memberships at rollover",async()=>{
 const db=store(),day=Date.UTC(2028,1,1);
 for(let i=0;i<251;i++)enqueue(db,"following/bridge"+i);
 let calls=0;
 const read=url=>{
  calls++;
  const name=new URL(url).pathname.split("/")[2];
  return Response.json(url.includes("/following?")?[person(1,"alex")]:person(2+Number(name.slice(6)),name));
 };
 for(let i=0;i<252;i++)await drainOne(db,day+i*30000,read);
 const status=await growthStatus(db,day+8000000);
 assert.equal(calls,500);assert.equal(status.verified,250);
 assert.equal(status.activeRecords,250);
 assert.equal(status.pending,1);
 assert.equal((await learnedProfiles(db,day)).length,250);
 await drainOne(db,day+86400000,read);
 assert.equal((await growthStatus(db,day+86400000)).activeRecords,251);
});
test("Do not begin a verification during the midnight crossover window",async()=>{
 const db=store(),day=Date.UTC(2028,2,1);enqueue(db,"members/team");
 let calls=0;
 const request=()=>{calls++;return Response.json([])};
 await drainOne(db,day-10000,request);assert.equal(calls,0);
 await drainOne(db,day,request);assert.equal(calls,1);
});
test("The CLA service is excluded from existing discussion samples and future public checks",async()=>{
 const db=store();
 const old=[{owner:"owner",writer:"CLAassistant"},{owner:"owner",writer:"peer"}];
 db.sql.prepare("INSERT INTO org_samples(org,state,expires,payload,items,gain) VALUES(?,'verified',99999,?,2,10)").run(prPath,JSON.stringify(old));
 db.sql.exec(readFileSync("server/drizzle/0005_exclude_cla_service.sql","utf8"));
 const row=db.sql.prepare("SELECT payload,items,gain FROM org_samples").get();
 assert.deepEqual(JSON.parse(row.payload),[old[1]]);
 assert.equal(row.items,1);assert.equal(row.gain,5);
 assert.deepEqual(verifiedThread(prPath,{...pull,merged:false},[reply(person(45,"CLAassistant"))]),[]);
});

test("an outdated worker clock cannot reopen yesterday's verification allowance",async()=>{
 const db=store(),day=Date.UTC(2028,2,2);
 db.sql.prepare("INSERT INTO org_budget(slot,day,used,next) VALUES(1,?,500,0)").run(day/86400000);
 enqueue(db,"members/team");
 let calls=0;
 await drainOne(db,day-60000,()=>{calls++;return Response.json([])});
 assert.equal(calls,0);
 assert.equal((await growthStatus(db,day)).requestsToday,500);
});

import {chooseJob,targets,growthMetrics} from "./server/growth.mjs";
test("Mixed demand splits actual reads 250/150/75/25 and never borrows for rechecks",()=>{
  const day=10, index={"user/anchor":[1,1,1],"members/known":[2,2,1]};
  const rows=[{org:"members/known"},{org:"following/anchor"},{org:"unknown"},{org:"expired",refresh:true}]
    .map(row=>({...row,expires:day+7}));
  const used={bridge:0,expand:0,explore:0,recheck:0};
  for(let left=500;left;){
    const {lane}=chooseJob(rows,index,used,day,left);
    const cost=lane==="expand"?2:1;
    used[lane]+=cost;
    left-=cost;
  }
  assert.deepEqual(used,targets);
  assert.equal(chooseJob([rows[3]],index,used,day,5),undefined);
  assert.equal(chooseJob([rows[2]],index,used,day,1).lane,"explore");
});
test("A verified merge unlocks another account and queues only one directed expansion",async()=>{
  const db=store(), day=Date.UTC(2027,2,4);
  const index={"user/maintainer":[1,1,1],"repo/team/project":[1,1,1]};
  enqueue(db,prPath);
  const seen=[];
  const request=url=>{
    seen.push(url);
    if(url.includes("/pulls/"))return Response.json({...pull,comments:0});
    if(url.includes("/following?"))return Response.json([person(51,"newcomer")]);
    return Response.json(pull.user);
  };
  await Promise.all(Array.from({length:40},()=>drainOne(db,day,request,()=>index)));
  assert.equal(seen.length,1);
  assert.equal(db.sql.prepare("SELECT org FROM org_samples WHERE state='pending'").get().org,"following/owner");
  await drainOne(db,day+60000,request,()=>index);
  assert.match(seen.at(-1),/users\/owner\/following/);
  assert.deepEqual(await growthMetrics(db,day),{requests:{bridge:1,expand:2},targets,idleLimit:300,demandReserve:200,connected:2,connectedPerRequest:0.667});
  assert.equal((await growthStatus(db,day)).pending,0);
  await drainOne(db,day+120000,request,()=>index);
  assert.equal(seen.length,3);
  const base=await learnedProfiles(db,day);
  base.push({a:"maintainer",edges:[["maintainer","torvalds","Issues","work","example/code/issues/1"]],groups:[]});
  const run=browserRoutes({base,legends:[["torvalds"]],api:{}});
  const result=await run({a:"newcomer",b:"torvalds",enabled:modes});
  assert.equal(result.precomputed,true);
  assert.deepEqual(result.paths.torvalds.map(e=>e.to),["owner","maintainer","torvalds"]);
});
test("A paused recheck keeps the original evidence and costs a read, idle days never refresh",async()=>{
  const db=store(), day=Date.UTC(2027,2,4), d=day/86400000;
  db.sql.prepare("INSERT INTO org_samples(org,state,expires,payload,items,gain) VALUES(?,'verified',?,?,1,30)")
    .run(prPath,d+1,JSON.stringify(verifiedThread(prPath,pull,[])));
  let calls=0;
  const request=()=>{calls++;return new Response(null,{status:429})};
  const reach=()=>({"repo/team/project":[100,100,1]});
  await drainOne(db,day,request,reach);
  assert.equal(calls,0);
  enqueue(db,"unknown");
  await drainOne(db,day,request,reach);
  assert.equal((await growthMetrics(db,day)).requests.recheck,1);
  assert.equal((await learnedProfiles(db,day)).length,1);
  assert.equal((await growthStatus(db,day)).pending,1);
});
test("A failed route can nominate an intermediate discussion without sending endpoints",async()=>{
  const api={social:async()=>({groups:[],edges:[]}),comments:async id=>id==="start"?
    [["other","start","Issues","","start/code/issues/1"]]:
    [["writer","other","Issues","","unrelated/code/issues/2"]]};
  const run=browserRoutes({base:[],legends:[["target"]],api});
  const result=await run({a:"start",b:"target",enabled:["Issues"]});
  assert.equal(result.paths.target,null);
  assert.deepEqual(result.resourceHints,["unrelated/code/issues/2"]);
});
test("Growth counters cannot be forged through the public event allowlist",async()=>{
  const {intake}=await import("./server/intake.mjs");
  for(const event of ["growth:connected","growth:expand","growth:recheck"]){
    assert.equal(await intake("/events",JSON.stringify({event}),()=>assert.fail()),400);
  }
});

import {disconnectedWork} from "./server/growth.mjs";
test("A recurring gap needs multiple verified collaborators and artifacts",()=>{
  const row=(id,n)=>["alice",id,"Issues","work","team/project/issues/"+n+"#issuecomment-1"];
  const gaps=edges=>disconnectedWork([{edges}],{});
  assert.equal(gaps([row("bob",1),row("cy",1)]).size,0);
  assert.equal(gaps([row("bob",1),row("bob",2)]).size,0);
  const edges=[row("bob",1),row("cy",2),row("ghost",3)];
  const repeated=gaps(edges);
  assert.deepEqual([...repeated],[["alice",2]]);
  assert.equal(disconnectedWork([{edges}],{"user/alice":[1,1,1]}).size,0);
  const choices=["followers/other","followers/alice"].map(org=>({org,expires:17}));
  assert.equal(chooseJob(choices,{}, {},10,2,repeated).key,"followers/alice");
});

test("Two disconnected verified threads can queue a single outward lookup and unlock the community",async()=>{
  const db=store(),day=Date.UTC(2027,4,5);
  const index={"user/linus":[1,1,1]};
  const request=url=>{
    if(url.endsWith("/users/owner"))return Response.json(pull.user);
    if(url.includes("/owner/followers?"))return Response.json([person(99,"linus")]);
    const number=Number(url.split("/").at(-1));
    return Response.json({...pull,number,id:100+number,comments:0,
      merged_by:person(1000+number,"peer"+number),html_url:"https://github.com/team/project/pull/"+number});
  };
  for(let i=1;i<=2;i++){
    enqueue(db,"team/project/pull/"+i);
    await drainOne(db,day+i*60000,request,()=>index);
    assert.equal((await growthStatus(db,day)).pending,i-1);
  }
  assert.equal(db.sql.prepare("SELECT org FROM org_samples WHERE state='pending'").get().org,"followers/owner");
  await drainOne(db,day+180000,request,()=>index);
  assert.equal((await growthMetrics(db,day)).connected,3);
  assert.equal((await growthStatus(db,day)).requestsToday,4);
  assert.equal((await growthStatus(db,day)).pending,0);
});

test("An isolated multi-person PR can expand once through the verified repository owner's followers",async()=>{
  for(const participated of [true,false]){
    const db=store(), day=Date.UTC(2027,3,1), maintainer=person(80,"team");
    const index={"user/bridge":[1,1,1]};
    enqueue(db,prPath);
    const request=url=>{
      if(url.endsWith("/users/team"))return Response.json(maintainer);
      if(url.includes("/team/followers?"))return Response.json([person(81,"bridge")]);
      if(url.includes("/pulls/"))return Response.json({...pull,merged:false,merged_at:null});
      return Response.json([reply(person(82,"peer")),reply(participated?maintainer:person(83,"someone"),902)]);
    };
    await drainOne(db,day,request,()=>index);
    assert.equal((await growthStatus(db,day)).pending,Number(participated));
    if(!participated)continue;
    await drainOne(db,day+3600000,request,()=>index);
    const base=await learnedProfiles(db,day+3600000);
    const run=browserRoutes({base,legends:[],api:{}});
    const result=await run({a:"owner",b:"bridge",enabled:modes});
    assert.deepEqual(result.paths.bridge.map(e=>e.to),["team","bridge"]);
    const status=await growthStatus(db,day);
    assert.equal(status.pending,0);
    assert.equal(status.requestsToday,4);
  }
});

test("Idle verification shares real evidence without creating visitor events or recursive work",async()=>{
  const db=store(), day=Date.UTC(2027,5,1), hour=3600000, calls=[];
  const index={"members/team":[1,1,1],"user/author":[1,1,1]};
  const request=url=>{
    calls.push(url);
    if(url.endsWith("/users/author"))return Response.json(person(1,"author"));
    if(url.includes("/author/following?"))return Response.json([person(13,"neighbor"),{...person(15,"bot"),type:"Bot"}]);
    return Response.json([discussion]);
  };
  const run=(now,idle=true)=>drainOne(db,now,request,()=>index,idle && {events:["team"],following:["author"]});
  await run(day,false);
  assert.equal(calls.length,0);
  await Promise.all(Array.from({length:12},()=>run(day)));
  await run(day+60000);
  assert.deepEqual(calls,["https://api.github.com/orgs/team/events?per_page=100"]);
  await run(day+hour);
  assert.equal(calls.length,3);
  assert.equal((await growthMetrics(db,day)).requests.idle,3);
  assert.equal((await growthStatus(db,day)).pending,0);
  assert.equal(db.sql.prepare("SELECT count(*) n FROM totals WHERE event NOT LIKE 'growth:%'").get().n,0);
  const base=await learnedProfiles(db,day+hour);
  assert.equal(base.flatMap(p=>p.edges).length,2);
  const runSearch=browserRoutes({base,legends:[],api:{}});
  const r=await runSearch({a:"neighbor",b:"peer",enabled:modes});
  assert.deepEqual(r.paths.peer.map(e=>e.to),["author","peer"]);
  assert.deepEqual(await learnedProfiles(db,day+7*86400000),[]);
});

test("Background reads are paced, obey backoff and reserve 200 reads for demand",async()=>{
  const db=store(), day=Date.UTC(2027,5,1), hour=3600000;
  const index={};
  const pools={events:[],members:[],following:[]};
  for(let i=0;i<500;i++){
    index["members/team"+i]=[1,1,1];
    index["user/person"+i]=[1,1,1];
    pools.events.push("team"+i);
    pools.members.push("team"+i);
    pools.following.push("person"+i);
  }
  let calls=0;
  const request=url=>{
    calls++;
    const match=url.match(/users\/(person\d+)$/);
    return Response.json(match ? person(7,match[1]) : []);
  };
  for(let i=0;i<240;i++){
    await drainOne(db,day+i*360000,request,()=>index,pools);
    assert.ok(calls<=Math.ceil((i+1)*300/240));
  }
  assert.equal(calls,300);
  assert.equal((await growthStatus(db,day)).requestsToday,300);
  assert.equal((await growthMetrics(db,day)).requests.idle,300);
  const next=day+86400000;
  db.sql.prepare("UPDATE org_budget SET used=299,day=? WHERE slot=1").run(next/86400000);
  await drainOne(db,next,request,()=>index,{following:pools.following});
  assert.equal(calls,300);
  await drainOne(db,next+720000,request,()=>index,pools);
  assert.equal(calls,301);
  await drainOne(db,next+1800000,request,()=>index,pools);
  assert.equal(calls,301);
  enqueue(db,"visitororg");
  await drainOne(db,next+hour,url=>{
    assert.match(url,/orgs\/visitororg\//);
    return new Response(null,{status:429,headers:{"retry-after":"7400"}});
  },()=>index,pools);
  assert.equal((await growthStatus(db,next+hour)).lastCheck,"rate-limited");
  await drainOne(db,next+2*hour,request,()=>index,pools);
  assert.equal(calls,301);
});

test("Background jobs require enabled verification and both OAuth bindings",async()=>{
  const {idleEnabled}=await import("./server/growth.mjs");
  const env={GITHOP_VERIFY:"on",GITHUB_OAUTH_CLIENT_ID:"test",GITHUB_OAUTH_CLIENT_SECRET:"fixture"};
  assert.ok(idleEnabled(env));
  for(const key of Object.keys(env))assert.equal(idleEnabled({...env,[key]:""}),false);
  assert.equal(idleEnabled({...env,GITHOP_IDLE:"off"}),false);
});

test("Background pools prefer active followers and rooted communities with real work",async()=>{
  const {backgroundPools}=await import("./server/background.mjs");
  const pools=backgroundPools([{a:"author",groups:[["Orgs","Team"],["Orgs","other"]],edges:[
    ["author","follower","Social"],["author","ghost","Social"],
    ["author","peer","Issues","Commented on","Team/project/issues/3"]
  ]}],{"user/author":[1,1,1],"user/follower":[1,1,1],"user/peer":[1,1,2],
    "members/team":[1,1,1],"members/other":[1,1,0],"user/ghost":[1,1,1]});
  assert.deepEqual(pools,{following:["follower","author"],events:["team"],members:["team"]});
});

test("A verified disconnected collaborator can bridge through a follower on an idle tick",async()=>{
  const db=store(), day=Date.UTC(2027,5,1), now=day+18*60000;
  const links=[1,2].map(n=>({owner:"author",writer:"peer"+n,mode:"Issues",
    path:"team/project/issues/"+n,ids:[1,n+10,5,10,n]}));
  db.sql.prepare("INSERT INTO org_samples(org,state,expires,payload) VALUES(?,'verified',?,?)")
    .run("team",day/86400000+7,JSON.stringify(links));
  const index={"user/bridge":[1,1,1]},calls=[];
  const request=url=>{
    calls.push(new URL(url).pathname);
    return Response.json(url.endsWith("/author")?person(1,"author"):[person(14,"bridge")]);
  };
  const run=t=>drainOne(db,t,request,()=>index,{following:["bridge"]});
  await run(now);
  await run(now+60000);
  assert.deepEqual(calls,["/users/author","/users/author/followers"]);
  assert.equal((await growthMetrics(db,now)).connected,3);
  const base=await learnedProfiles(db,now);
  const result=await browserRoutes({base,legends:[],api:{}})({a:"peer1",b:"bridge",enabled:modes});
  assert.deepEqual(result.paths.bridge.map(x=>x.to),["author","bridge"]);
  assert.equal((await growthStatus(db,now)).pending,0);
});

test("dense public rosters and follows still fit the shared list byte budget",async()=>{
  const db=store(),day=Date.UTC(2027,5,1);
  const insert=db.sql.prepare("INSERT INTO org_samples(org,state,expires,payload,category) VALUES(?,'verified',?,?,'list')");
  for(let i=0;i<270;i++){
    const anchor=("account"+i).padEnd(39,"a");
    const links=Array.from({length:100},(_,j)=>{
      const name=("person"+i+"x"+j).padEnd(39,"x");
      return i%2 ? {mode:"Social",owner:name,writer:anchor} : {mode:"Orgs",org:anchor,member:name};
    });
    insert.run("sample"+i,day/86400000+1,JSON.stringify(links));
  }
  const profiles=await learnedProfiles(db,day);
  assert.ok(profiles.length>100);
  assert.ok(Buffer.byteLength(JSON.stringify(profiles))<=860000);
  assert.equal(profiles.reduce((n,p)=>n+p.edges.length+p.groups.length,0)%100,0);
});

import {packSample} from "./server/growth.mjs";
import {profilesFor,unpackFeed} from "./public/feed.js";

test("compact feed preserves both follow directions, work URLs, groups and snapshots",()=>{
 const links=[
   ["alice","bob"].map(owner=>({owner,writer:"sam",mode:"Social",ids:[987654,987655]})),
   ["jay","alex"].map(writer=>({owner:"bob",writer,mode:"Social",ids:[987654,987655]})),
   ["sam","jay"].map(member=>({member,org:"team",mode:"Orgs",ids:[987654]})),
   ["Issues","PRs","Reviews"].map((mode,i)=>({mode,owner:"alex",writer:"jay",
     ids:[987654,987655,123+i],path:"team/repo/"+(i?"pull":"issues")+"/"+(10+i)}))
 ];
 const snapshot=[{a:"core",edges:[],groups:[],sharedHop:true}];
 const wire=JSON.stringify({v:2,snapshot,samples:links.map(packSample)});
 assert.doesNotMatch(wire,/987654|987655|following|Commented/);
 const expected=snapshot.concat(profilesFor(links.flat()));
 assert.deepEqual(unpackFeed(JSON.parse(wire)),expected);
 assert.deepEqual(unpackFeed(expected),expected);
 assert.throws(()=>unpackFeed({v:3}));
});

test("compact feed fits 20,000 verified follows and remains separate from legacy reads",async()=>{
 const db=store();
 const insert=db.sql.prepare("INSERT INTO org_samples(org,state,expires,payload,category) VALUES(?,'verified',?,?,'list')");
 for(let i=0;i<400;i++){
   const links=Array.from({length:50},(_,j)=>({mode:"Social",owner:"user"+i+"x"+j,writer:"peer"+i,ids:[987654,987655]}));
   insert.run("following/peer"+i,Math.floor(t/86400000)+1,JSON.stringify(links));
 }
 const old=await hopFeed(db), compact=await hopFeed(db,{compact:true});
 assert.ok(Buffer.byteLength(compact)<860000);
 assert.ok(compact.length<old.length);
 assert.equal(unpackFeed(JSON.parse(compact)).flatMap(p=>p.edges).length,20000);
 assert.equal(old,await hopFeed(db));
});
