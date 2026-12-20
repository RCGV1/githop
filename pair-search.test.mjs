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
  assert.deepEqual(requests, ["/legends", "/featured/dhh.json?linus=5"]);
});
