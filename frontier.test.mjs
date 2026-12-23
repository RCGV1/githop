import test from "node:test";
import assert from "node:assert/strict";
import { browserRoutes, variedContacts } from "./public/routes.js";
import { createDiscovery } from "./public/discovery.js";
import { modes } from "./public/graph.js";

const person = login => ({login,type:"User"});
const query = {a:"alice",b:"bob",enabled:modes};
const edge = (a,b,org="org",n=1) => [a,b,"Issues","Commented on issue",org+"/repo/issues/"+n];
const group = name => ["Orgs",name,"orgs/"+name+"/people"];
const runWith = (api,base=[],legends=[]) => browserRoutes({api,base,legends});

test("Two concurrent frontiers meet at an unindexed member, independent of completion order",async()=>{
  for(const slow of ["alice","bob"]) {
    let release;
    const wait = new Promise(resolve=>{release=resolve;});
    const seen=[];
    const api={
      async social(id,start) {
        seen.push([id,start]);
        if(id===slow) await wait;
        return {edges:[],groups:[group(id+"team")]};
      },
      publicMembers:async org=>[org+"dev","newcomer","ghost"]
    };
    const result=runWith(api)({...query,enabled:["Orgs"]});
    assert.deepEqual(seen,[["alice",true],["bob",false]]);
    release();
    assert.deepEqual((await result).paths.bob.map(e=>e.to),["newcomer","bob"]);
  }
});

test("An equally strong second contact in another community gets a chance",async()=>{
  const contacts=[edge("first","alice","group",1),edge("first","alice","group",2),
    edge("second","alice","group",3),edge("third","alice","elsewhere",4)];
  assert.deepEqual(variedContacts(contacts,"alice"),["first","third","second"]);
  assert.deepEqual(variedContacts([...contacts,edge("second","alice","group",5)],"alice"),
    ["first","second","third"]);
  const calls=[];
  const api={social:async()=>({edges:[],groups:[]}),comments:async id=>{
    calls.push(id);
    return id==="alice"?contacts:id==="third"?[edge("third","bob")]:[];
  }};
  const result=await runWith(api,[],[["bob"]])({...query,enabled:["Issues"]});
  assert.deepEqual(result.paths.bob.map(e=>e.to),["third","bob"]);
  assert.deepEqual(calls,["alice","first","third"]);
});

test("A destination-side discussion can meet the other side through a directional link",async()=>{
  const calls=[];
  const api=createDiscovery({request:async url=>{
    const {pathname,searchParams}=new URL(url);
    calls.push(pathname);
    if(pathname==="/users/bob/following")return Response.json([person("colleague")]);
    if(pathname==="/search/issues"){
      const items=searchParams.get("q").startsWith("commenter:colleague ")?
        [{user:person("alice"),html_url:"https://github.com/team/code/issues/1"}]:[];
      return Response.json({items});
    }
    return Response.json([]);
  }});
  const result=await runWith(api)(query);
  assert.deepEqual(result.paths.bob.map(e=>e.to),["colleague","bob"]);
  assert.equal(calls.length,9);
});

test("A long archived detour gets a shortcut check and survives a failed probe",async()=>{
  for(const fail of [true,false]) {
    const names=["peer","one","two","three","four","bob"];
    const base=[{a:"peer",offline:true,groups:[],edges:names.slice(1).map((n,i)=>edge(names[i],n))}];
    let reads=0;
    const api=createDiscovery({request:async url=>{
      reads++;
      const q=new URL(url).searchParams.get("q");
      if(q?.startsWith("commenter:alice "))return Response.json({items:[
        {user:person("alice"),html_url:"https://github.com/example/work/issues/5",comments:1}]});
      if(q?.startsWith("commenter:peer "))return fail ? new Response(null,{status:429}) :
        Response.json({items:[{user:person("bob"),html_url:"https://github.com/b/project/issues/9"}]});
      if(url.includes("/comments?"))return Response.json([{user:person("peer"),id:8,
        issue_url:"https://api.github.com/repos/example/work/issues/5",
        html_url:"https://github.com/example/work/issues/5#issuecomment-8"}]);
      return Response.json([]);
    }});
    const result=await runWith(api,base,[["bob"]])(query);
    assert.equal(result.paths.bob.length,fail?6:2);
    assert.equal(!!result.partial,fail);
    assert.equal(reads,5);
  }
});

test("Cache-only work joins both ends without reviving expired edges or treating leads as links",async()=>{
  const entries=[
    ["replies/first",{until:20,value:[edge("alice","stranger")]}],
    ["comments/stranger",{until:20,value:{edges:[edge("stranger","bob")]}}],
    ["merge/expired",{until:1,value:[edge("alice","bob")]}],
    ["authored/alice",{until:20,value:[edge("alice","bob")]}],
    ["updated/bob",{until:20,value:{edges:[["alice","bob","Social"]]}}]
  ];
  const api=createDiscovery({now:()=>10,cache:{workEntries:async()=>entries,get:async()=>undefined},
    request:()=>assert.fail("should stay offline")});
  const result=await runWith(api)(query);
  assert.deepEqual(result.paths.bob.map(e=>e.to),["stranger","bob"]);
  assert.equal(result.precomputed,undefined);
});

test("Repeated missed leads are prioritized locally without sending outcome or counts", async t => {
  const callbacks=[], sent=[], storage=new Map();
  const listeners={};
  globalThis.window={addEventListener:(name,fn)=>listeners[name]=fn};
  globalThis.document={getElementById:()=>null};
  globalThis.localStorage={getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)};
  t.after(()=>{ delete globalThis.document; delete globalThis.window; delete globalThis.localStorage; });
  t.mock.method(globalThis,"setTimeout",fn=>callbacks.push(fn));
  t.mock.method(globalThis,"fetch",async (url,opts)=>sent.push([url,opts.body]));
  const {suggestProject}=await import("./public/board.js");
  suggestProject(["first","repeat"],true);
  await callbacks.shift()();
  suggestProject(["second","repeat"],true);
  await callbacks.shift()();
  assert.deepEqual(sent,[["/project-hint",'"first"'],["/project-hint",'"repeat"']]);
  storage.set("githop.countConnectors","0");
  listeners.storage();
  suggestProject(["other"],true);
  assert.equal(callbacks.length,0);
});

test("One authored issue can shorten a five-hop archive hit without discarding the fallback", async()=>{
  const names=["alice","peer","one","two","three","bob"];
  const base=[{a:"alice",offline:true,groups:[],edges:names.slice(1).map((n,i)=>edge(names[i],n))}];
  for(const available of [true,false]){
    let calls=0;
    const api=createDiscovery({request:async url=>{
      calls++;
      if(url.includes("/followers?"))return Response.json([]);
      if(url.includes("/search/issues?"))return Response.json({items:[
        {user:person("alice"),html_url:"https://github.com/team/repo/issues/2",comments:1}]});
      if(!available)return new Response(null,{status:429});
      return Response.json([{user:person("bob"),id:82,
        issue_url:"https://api.github.com/repos/team/repo/issues/2",
        html_url:"https://github.com/team/repo/issues/2#issuecomment-82"}]);
    }});
    const result=await runWith(api,base,[["bob"]])(query);
    assert.equal(result.paths.bob.length,available?1:5);
    assert.equal(calls,3);
    assert.equal(!!result.partial,!available);
  }
});

test("Local follow pages and public memberships can complete a new pair without another request",async()=>{
  const entries=new Map([
    ["first/alice",{until:20,value:[["alice","left","Social","follows","left?tab=following"]]}],
    ["last/bob",{until:20,value:[["right","bob","Social","follows","bob?tab=following"]]}],
    ["profile/left",{until:20,value:{a:"left",groups:[group("shared")],edges:[]}}],
    ["orgs/right",{until:20,value:{groups:[group("shared")]}}]
  ]);
  const api=createDiscovery({now:()=>10,cache:{workEntries:async()=>[...entries],get:k=>entries.get(k)},
    request:()=>assert.fail("no network")});
  const result=await runWith(api)(query);
  assert.deepEqual(result.paths.bob.map(s=>s.to),["left","right","bob"]);
  assert.deepEqual(result.paths.bob.map(s=>s.m),["Social","Orgs","Social"]);
});

test("Cross-search reuse enforces expiry, direction and the original list owner",async()=>{
  const social=(a,b)=>[a,b,"Social","follows",b+"?tab=following"];
  const entries=[
    ["first/alice",{until:11,value:[social("alice","peer"),social("bob","alice"),social("alice","ghost")]}],
    ["last/bob",{until:11,value:[social("bob","alice"),social("unrelated","other")]}],
    ["profile/other",{until:11,value:{a:"alice",groups:[group("wrong")],edges:[social("alice","bob")]}}],
    ["first/peer",{until:10,value:[social("peer","bob")]}],
    ["last/peer",{until:11,missing:true,value:[social("bob","peer")]}],
  ];
  const api=createDiscovery({now:()=>10,cache:{workEntries:async()=>entries}});
  const local=await api.cachedWork();
  assert.deepEqual(local.flatMap(p=>p.edges),[social("alice","peer")]);
  assert.deepEqual(local.flatMap(p=>p.groups),[]);
});

test("A featured search trades a ranking read for a directed second hop, even in reverse", async()=>{
  for(const reverse of [false,true])for(const fallback of [false,true]) {
    const calls=[];
    const api=createDiscovery({request:async url=>{
      const {pathname:p,searchParams}=new URL(url);
      calls.push(p);
      if (p==="/users/alice/"+(reverse?"following":"followers")) return Response.json([person("peer"),person("other")]);
      if (p==="/users/peer/"+(reverse?"following":"followers")) {
        return fallback ? new Response(null,{status:404}) : Response.json([person("bob")]);
      }
      if (p==="/search/issues") {
        const q=searchParams.get("q");
        if (q.includes("is:merged")) throw Error("unexpected ranking request");
        const owner=q.startsWith("commenter:alice ")?"colleague":q.startsWith("commenter:peer ")?"bob":null;
        return Response.json({items:owner?[{user:person(owner),html_url:"https://github.com/org/project/issues/5"}]:[]});
      }
      return Response.json([]);
    }});
    const run=runWith(api,[],[["bob"]]);
    const [a,b]=reverse?["bob","alice"]:["alice","bob"];
    const result=await run({a,b,enabled:modes});
    assert.deepEqual(result.paths[b]?.map(s=>s.to),["peer",b]);
    assert.equal(calls.length,fallback?7:6);
    assert.equal(result.paths[b].filter(s=>s.m==="Social").length,fallback?1:2);
  }
});

test("A refreshed empty follower page supersedes a bridge page even before its expiry",async()=>{
  const page=["alice","bob","Social","@bob follows @alice","bob?tab=following"];
  const entries=new Map([
    ["first/alice",{until:6*3600000+10,value:[page]}],
    ["profile/alice",{until:6*3600000,value:{a:"alice",edges:[],groups:[group("team")],followersChecked:20}}]
  ]);
  const api=createDiscovery({now:()=>30,cache:{workEntries:async()=>[...entries],get:k=>entries.get(k)}});
  assert.deepEqual((await api.cachedWork()).flatMap(p=>p.edges),[]);
  assert.deepEqual((await api.cachedEndpoint("alice")).edges,[]);
  entries.get("first/alice").until+=15;
  const newer=await api.cachedEndpoint("alice");
  assert.deepEqual(newer.edges,[page]);
  assert.deepEqual(newer.groups,[group("team")]);
});

test("A lone contact or a second distinct contact can bridge a featured search within the same budget",async()=>{
  for (const reverse of [false,true]) for (const single of [false,true]) {
    const pages=[], calls=[];
    const direction=reverse?"following":"followers";
    const api=createDiscovery({request:async url=>{
      const {pathname,searchParams}=new URL(url);
      calls.push(pathname);
      if (pathname.endsWith("/"+direction)) {
        const id=pathname.split("/")[2];
        pages.push(id);
        const names=id==="alice" ? (single?["bridge"]:["deadend","bridge","unused"]) :
          id==="bridge"?["bob"]:[];
        return Response.json(names.map(person));
      }
      if (pathname==="/search/issues") {
        const alice=searchParams.get("q").startsWith("commenter:alice ");
        return Response.json({items:alice?[{user:person("colleague"),html_url:"https://github.com/org/project/issues/5"}]:[]});
      }
      return Response.json([]);
    }});
    const [a,b]=reverse?["bob","alice"]:["alice","bob"];
    const result=await runWith(api,[],[["bob"]])({a,b,enabled:modes});
    assert.deepEqual(result.paths[b]?.map(step=>step.to),["bridge",b]);
    assert.deepEqual(pages,single?["alice","bridge"]:["alice","deadend","bridge"]);
    assert.equal(calls.length,single?6:7);
  }
});

test("Long archived branches leave room to find a shorter directed route or keep the original",async()=>{
  const base=["first","step2","step3","step4","step5"].map((a,i,ids)=>({
    a,offline:"2025-09-09T15",groups:[],edges:[edge(a,ids[i+1]??"bob","work",i+1)]
  }));
  for (const success of [true,false]) {
    const pages=[];
    const api=createDiscovery({request:async url=>{
      const {pathname}=new URL(url);
      if(pathname.endsWith("/followers")){
        const id=pathname.split("/")[2];
        pages.push(id);
        if(id==="alice")return Response.json(["first","spare","short","unused"].map(person));
        if(id==="short" && success)return Response.json([person("bob")]);
        return Response.json([]);
      }
      return Response.json(pathname==="/search/issues"?{items:[]}:[]);
    }});
    const result=await runWith(api,base,[["bob"]])({...query,enabled:modes});
    assert.equal(result.paths.bob.length,success?2:6);
    assert.deepEqual(pages,["alice","spare","short"]);
  }
});

test("A single learned follow can hide a shorter route through the same contact",async()=>{
  const base=["first","step2","step3","step4","step5"].map((a,i,ids)=>({
    a,learned:true,groups:[],edges:[[a,ids[i+1]??"bob","Social","Follow",""]]
  }));
  for(const precomputed of [false,true]) {
    const pages=[];
    const api=createDiscovery({request:async url=>{
      const {pathname}=new URL(url);
      if(pathname.endsWith("/followers")) {
        const id=pathname.split("/")[2];
        pages.push(id);
        return Response.json([person(id==="alice"?"first":"bob")]);
      }
      return Response.json(pathname==="/search/issues"?{items:[]}:[]);
    }});
    const input=precomputed?[...base,{a:"first",learned:true,groups:[],edges:[
      ["alice","first","Social","Follow","first?tab=following"]]}]:base;
    const result=await runWith(api,input,[["bob"]])({...query,enabled:modes});
    assert.deepEqual(result.paths.bob.map(x=>x.to),["first","bob"]);
    assert.deepEqual(pages,["alice","first"]);
  }
});

test("A warm learned path skips extra endpoint requests on reload",async()=>{
  const chain=["alice","first","second","third","fourth","bob"];
  const base=chain.slice(1).map((a,i)=>({a,learned:true,groups:[],edges:[
    [chain[i],a,"Social","Follow",a+"?tab=following"]
  ]}));
  const cached={a:"alice",groups:[],edges:base[0].edges};
  let calls=0;
  const api={cachedEndpoint:async()=>cached,boundary:async()=>{calls++;return []},
    comments:async()=>{calls++;return []}};
  const result=await runWith(api,base,[["bob"]])({...query,enabled:modes});
  assert.equal(result.paths.bob.length,5);
  assert.equal(calls,0);
});
test("A lone discussion contact bridges through followers or following within the work budget",async()=>{
  for(const reverse of [false,true]){
    const calls=[];
    const api=createDiscovery({request:async url=>{
      const {pathname,searchParams}=new URL(url);
      calls.push(pathname);
      if(pathname==="/search/issues"){
        assert.match(searchParams.get("q"),/^commenter:alice /);
        return Response.json({items:[{comments:4,user:person("peer"),html_url:"https://github.com/org/project/issues/1"}]});
      }
      if(pathname==="/users/peer/"+(reverse?"following":"followers"))return Response.json([person("bob")]);
      return Response.json([]);
    }});
    const [a,b]=reverse?["bob","alice"]:["alice","bob"];
    const result=await runWith(api,[],[["bob"]])({a,b,enabled:modes});
    assert.deepEqual(result.paths[b]?.map(s=>s.to),["peer",b]);
    assert.equal(calls.length,5);
  }
});
