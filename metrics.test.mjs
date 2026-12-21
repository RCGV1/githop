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
    if (url === "/hop-index") return Response.json([]);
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
