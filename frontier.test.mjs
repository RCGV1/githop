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
