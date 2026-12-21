import test from "node:test";
import assert from "node:assert/strict";
import { lookup } from "./public/search.js";

test("only the Linus destination uses the featured shortcut", async (t) => {
  const requests = [];
  const original = globalThis.Worker;
  t.after(() => {
    if (original) globalThis.Worker = original;
    else delete globalThis.Worker;
  });
  globalThis.Worker = class {
    postMessage({ a, b, serial }) {
      this.onmessage({ data: { serial, result: { a, paths: { [b]: [] } } } });
    }
  };
  t.mock.method(globalThis, "fetch", async (url) => {
    requests.push(url);
    return Response.json(url === "/legends"
      ? { legends: [["dhh"]] }
      : { a: "dhh", paths: { torvalds: [] } });
  });
  assert.deepEqual((await lookup("dhh", "gaearon", 1)).paths, { gaearon: [] });
  assert.deepEqual(requests, []);
  assert.deepEqual((await lookup("dhh", "Torvalds", 2)).paths, { torvalds: [] });
  assert.deepEqual(requests, ["/legends", "/featured/dhh.json?linus=6"]);
});

import {comparison,routeKey,selectedPath} from "./public/compare.js";
test("same finish has distinct comparison labels and bookmarkable routes",()=>{
  const route=via=>[{from:"a",to:via},{from:via,to:"Sam"},{from:"Sam",to:"Lin"}];
  const paths=[route("Bo"),route("Cy")];
  assert.deepEqual(comparison(paths).map(c=>c.focus),["Bo","Cy"]);
  assert.equal(selectedPath(paths,"","#route="+routeKey(paths[1])),paths[1]);
  assert.equal(selectedPath(paths,"sam",""),paths[0]);
  assert.equal(selectedPath(paths,"","#route=unknown.sam"),undefined);
});
