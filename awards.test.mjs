import test from "node:test";
import assert from "node:assert/strict";
import { awards } from "./public/awards.js";
import { search,modes } from "./graph.mjs";
test("Award thresholds include exactly 10, 2, and all other legends",()=>{
  const earned=values=>awards(values).map(x=>x.earned);
  assert.deepEqual(earned({three:10,linux:2,bridge:true,total:49,six:49}),[true,true,true,true]);
  assert.deepEqual(earned({three:9,linux:0,bridge:false,total:50,six:49}),[false,false,false,false]);
  assert.equal(awards({total:0,six:0})[3].earned,false);
});
test("Bridge requires separated work groups, ignoring lone accounts and social shortcuts",()=>{
  const edges=[["a","b"],["a","c"],["b","d"]].map(pair=>[...pair,"Reviews"]);
  const stats=()=>search([{a:"a",edges,groups:[]}],"a",modes).progress(["A","b","c","d","torvalds"]);
  assert.equal(stats().bridge,false);
  edges.push(["c","torvalds","Reviews"],["b","c","Social"]);
  assert.deepEqual(stats(),{three:4,six:4,linux:2,total:4,bridge:true});
  edges.push(["d","torvalds","Reviews"]);
  assert.equal(stats().bridge,false);
});

import { connectorAward } from "./public/awards.js";
test("Connector is a community award only available for a published count of 100 or more",()=>{
  for(const n of [null,undefined,0,10,99,"100",Infinity])assert.equal(connectorAward(n),null);
  assert.equal(connectorAward(100).earned,true);
  assert.equal(connectorAward(110).title,"The Connector");
  assert.equal(awards({}).some(a=>a.title==="The Connector"),false);
});
