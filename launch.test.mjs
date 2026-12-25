import test from "node:test";
import assert from "node:assert/strict";
import {serveApi,apiPaths} from "./server/endpoints.mjs";
import {activeSponsor,activeSponsors} from "./public/sponsor.js";
const site="https://example.org";
test("public board coalesces 1000 concurrent reads, personal lookup stays separate",async()=>{
  let count=0;
  const DB={prepare(){count++;return {all:()=>({results:[]}),bind:()=>({first:()=>({hits:30})})}}};
  const read=query=>serveApi(new Request(site+"/connectors?"+query),{DB});
  const responses=await Promise.all(Array.from({length:1000},()=>read("period=month")));
  for(const r of responses)assert.deepEqual(await r.json(),[]);
  assert.equal(count,1);
  for(let i=0;i<2;i++){
    const r=await read("period=month&login=example");
    assert.equal(r.headers.get("cache-control"),"no-store");
    assert.equal((await r.json()).hits,30);
  }
  assert.equal(count,3);
});
test("verification and counts can be paused independently with no database",async()=>{
  const post=(path,env,headers={})=>serveApi(new Request(site+path,{method:"POST",body:"{}",headers:{
    origin:site,"content-type":"application/json","content-length":"2",...headers}}),env);
  assert.equal((await post("/project-hint",{GITHOP_VERIFY:"off"})).status,204);
  for(const path of ["/events","/connectors"]){
    assert.equal((await post(path,{GITHOP_STATS:"off"})).status,204);
    assert.equal((await post(path,{},{"sec-gpc":"1"})).status,204);
    assert.equal((await post(path,{},{"content-length":"9000"})).status,413);
  }
});
test("sponsor dates are half open UTC, only local assets and HTTPS destinations",()=>{
  const item={name:"Test",url:site,logo:"wordmark",start:"2027-02-01",end:"2027-03-01"};
  const check=overrides=>activeSponsor({...item,...overrides},"2027-02-01");
  assert.equal(check({}).logo,"/partners/wordmark.png");
  assert.equal(check({logo:"../example"}).logo,null);
  assert.equal(check({url:"http://example.org"}),undefined);
  assert.equal(check({end:"2027-02-30"}),undefined);
  assert.equal(activeSponsor(item,item.end),undefined);
  assert.equal(activeSponsor(null),undefined);
});

test("overlapping sponsors keep distinct reporting slots and expire independently",()=>{
  const first={name:"A",slot:1,url:site,start:"2027-01-01",end:"2027-01-31"};
  const second={...first,name:"B",slot:2,start:"2027-01-10",end:"2027-02-09"};
  const names=day=>activeSponsors([first,second,first,{...first,slot:0}],day).map(b=>b.name);
  assert.deepEqual(names("2027-01-12"),["A","B"]);
  assert.deepEqual(names("2027-01-31"),["B"]);
  assert.deepEqual(names("2027-02-09"),[]);
});

test("reject invalid request envelopes before storage or verification",async()=>{
  const send=(body,headers={})=>serveApi(new Request(site+"/events",{body,method:"POST",headers:{
    origin:site,"content-type":"application/json","content-length":String(body.length),...headers}}),{});
  assert.equal((await send("{}",{origin:"https://example.net"})).status,403);
  assert.equal((await send("{}",{"content-encoding":"gzip"})).status,415);
  assert.equal((await send("{}",{"content-length":"1"})).status,413);
  assert.equal((await send("{}",{"content-length":"3"})).status,400);
  assert.equal((await send("{")).status,400);
  for(const query of ["?period=all&period=week","?unsupported=1"]){
    assert.equal((await serveApi(new Request(site+"/connectors"+query),{})).status,400);
  }
});
test("well formed events reach D1 once",async()=>{
  const writes=[];
  const DB={prepare:()=>({bind:(...args)=>({run:()=>writes.push(args)})})};
  const body=JSON.stringify({event:"home"});
  const response=await serveApi(new Request(site+"/events",{method:"POST",body,headers:{
    origin:site,"content-type":"application/json","content-length":String(body.length),
    "sec-fetch-site":"same-origin","user-agent":"Mozilla/5.0","x-githop-activity":"2"}}),{DB});
  assert.equal(response.status,204);
  assert.deepEqual(writes,[["v2:home"]]);
});

test("all API paths reach the Worker before the static 404 fallback",async()=>{
  const {readFile}=await import("node:fs/promises");
  const config=await readFile(new URL("./wrangler.jsonc",import.meta.url),"utf8");
  const {assets}=JSON.parse(config.replace(/,\s*([}\]])/g,"$1"));
  assert.equal(assets.not_found_handling,"404-page");
  assert.deepEqual(assets.run_worker_first.sort(),[...apiPaths].sort());
  const page=await readFile(new URL("./public/404.html",import.meta.url),"utf8");
  assert.match(page,/href="\/"/);
  assert.doesNotMatch(page,/metrics\.js|app\.js/);
});

test("Audience reports ignore automation, old clients, previews and opt-outs without recording identifiers",async()=>{
  const writes=[];
  const DB={prepare:()=>({bind:(...args)=>({run:()=>writes.push(args)})})};
  async function report(event,extra={},botManagement){
    const body=JSON.stringify({event});
    const req=new Request(site+"/events",{method:"POST",body,headers:{
      origin:site,"content-type":"application/json","content-length":String(body.length),
      "sec-fetch-site":"same-origin","user-agent":"Mozilla/5.0","x-githop-activity":"2",...extra}});
    req.cf={botManagement};
    return (await serveApi(req,{DB})).status;
  }
  for(const headers of [{"user-agent":"Googlebot"},{"user-agent":"HeadlessChrome"},
      {"sec-fetch-site":"none"},{"x-githop-activity":""},{purpose:"prefetch"},
      {"sec-gpc":"1"},{dnt:"1"}])assert.equal(await report("home",headers),204);
  for(const bot of [{verifiedBot:true},{score:10}])await report("visitor:new:github",{},bot);
  assert.deepEqual(writes,[]);
  assert.equal(await report("visitor:return:github.com/path"),400);
  for(const event of ["visitor:new:github","visitor:return:direct","share_native","share_copy_image",
      "share_copy_text","share_download_start","share_x_open","invite_native","invite_copy"]){
    assert.equal(await report(event),204);
    assert.deepEqual(writes.at(-1),["v2:"+event]);
  }
});

test("a failed D1 feed is not cached and the next read recovers",async()=>{
  let fail=true;
  const DB={prepare(){return {first(){if(fail)throw Error("storage");return null},
    bind(){return {all:()=>({results:[]})}}}}};
  const read=()=>serveApi(new Request(site+"/hop-index"),{DB});
  const first=await read();
  assert.equal(first.status,503);
  assert.equal(first.headers.get("cache-control"),"no-store");
  fail=false;
  assert.equal((await read()).status,200);
});

test("only the versioned index request gets compact samples",async()=>{
  const DB={prepare(){return {first:()=>null,bind:()=>({all:()=>({results:[]})})}}};
  const read=q=>serveApi(new Request(site+"/hop-index"+q),{DB});
  assert.deepEqual(await (await read("?v=2")).json(),{v:2,snapshot:[],samples:[]});
  assert.equal(await (await read("")).json(),null);
  assert.equal((await read("?v=2&user=example")).status,400);
});
