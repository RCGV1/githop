import test from "node:test";
import assert from "node:assert/strict";
import { searchEvent } from "./public/metrics.js";

test("The browser worker counts GitHub requests separately from graph downloads and cache hits", async t => {
  const messages = [];
  const before = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = before;
    delete globalThis.self;
    delete globalThis.postMessage;
  });
  globalThis.self = {};
  globalThis.postMessage = message => {
    if (!message.progress) messages.push(message);
  };
  let calls = 0;
  globalThis.fetch = async url => {
    if (url.startsWith("/graph.json")) return Response.json({profiles:[],legends:[["legend"]]});
    if (url === "/hop-index?v=2") return Response.json([]);
    assert.ok(url.startsWith("https://api.github.com/"));
    calls++;
    return Response.json(url.includes("/followers?") ? [{type:"User",login:"legend"}] : []);
  };
  await import("./public/engine.js");
  for (const serial of [1,2]) {
    const start = calls;
    await self.onmessage({data:{serial,a:"visitor",b:"legend",enabled:["Social"]}});
    const { result } = messages.shift();
    assert.equal(result.paths.legend.length,1);
    assert.equal(result.githubRequests,calls-start);
    assert.equal(searchEvent(true,result.githubRequests,result.precomputed),
      serial === 1 ? "route:found:2" : "route:cache:0");
  }
});

import {sourceOf,visitType,automated} from "./public/audience.js";

test("Only a broad source category leaves the device",()=>{
  assert.equal(sourceOf("https://github.com/person/private?q=secret"),"github");
  assert.equal(sourceOf("https://news.ycombinator.com/item?id=1"),"hn");
  assert.equal(sourceOf("https://old.reddit.com/r/test"),"reddit");
  assert.equal(sourceOf("https://evilgithub.com"),"other");
  assert.equal(sourceOf("https://github.com.example.org"),"other");
  assert.equal(sourceOf(""),"direct");
  assert.equal(sourceOf("https://githop.app/contact"),"direct");
  assert.equal(sourceOf("https://t.co/link"),"x");
});

test("A daily visit is local to one browser with a 30-day returning window",()=>{
  const day="2026-12-23";
  assert.equal(visitType(null,day),"new");
  assert.equal(visitType(day,day),null);
  assert.equal(visitType("2026-11-23",day),"return");
  assert.equal(visitType("2026-11-22",day),"new");
  assert.equal(visitType("invalid",day),"new");
  for(const agent of ["Discordbot/2.0","Googlebot","HeadlessChrome","Lighthouse","Slackbot-LinkExpanding","curl/8"])
    assert.ok(automated(agent));
});

test("failed feed recovers on the same miss without repeating discovery",async t=>{
  const original=globalThis.fetch;
  t.after(()=>{ globalThis.fetch=original;delete globalThis.self;delete globalThis.postMessage; });
  globalThis.self={};
  let result,reads=0,git=0;
  globalThis.postMessage=m=>{if(!m.progress)result=m.result};
  globalThis.fetch=async url=>{
    if(url.startsWith("/graph.json"))return Response.json({profiles:[],legends:[["legend"]]});
    if(url==="/hop-index?v=2")return ++reads===1 ? new Response(null,{status:500}) :
      Response.json([{a:"bridge",learned:true,edges:[["bridge","legend","Social"]],groups:[]}]);
    git++;
    return Response.json(url.includes("/followers?")?[{type:"User",login:"bridge"}]:[]);
  };
  await import("./public/engine.js?recover");
  await self.onmessage({data:{a:"visitor",b:"legend",serial:1,enabled:["Social"]}});
  assert.equal(result.paths.legend.length,2);
  assert.equal(reads,2);
  assert.equal(git,2);
  assert.equal(result.githubRequests,2);
});
