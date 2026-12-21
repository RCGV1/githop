import {test} from "node:test";
import assert from "node:assert/strict";
import {shareLinks, pngExport} from "./public/share.js";

const selected = "https://githop.app/?a=dev&b=torvalds#route=a.b.c";
test("X draft preserves the selected route without tagging unrelated accounts", () => {
  const share = shareLinks(selected,"dev","torvalds",4,false);
  const params = new URL(share.intent).searchParams;
  assert.equal(params.get("url"),selected);
  assert.match(params.get("text"),/Linus Torvalds in 4 hops/);
  assert.doesNotMatch(share.text,/@/);
  assert.match(shareLinks(selected,"dev","user",1,false).text,/1 hop on GitHub/);
});
test("Guess links and drafts omit intermediaries and the answer", () => {
  const share = shareLinks(selected,"dev","torvalds",4,true);
  assert.equal(share.url,"https://githop.app/?a=dev&b=torvalds&guess=1");
  assert.equal(new URL(share.intent).searchParams.get("url"),share.url);
  assert.doesNotMatch(share.text,/4|a\.b\.c/);
});
test("An older PNG finishing late cannot overwrite a newer card", async () => {
  const jobs = [];
  const png = pngExport(()=>{}, () => ({toBlob:fn=>jobs.push(fn)}));
  const first = png.get();
  assert.equal(png.get(), first);
  png.reset();
  const second = png.get();
  jobs[1]("second");
  jobs[0]("first");
  assert.equal(await first,"first");
  assert.equal(await second,"second");
  assert.equal(await png.get(),"second");
});
