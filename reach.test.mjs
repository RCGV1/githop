import test from "node:test";
import assert from "node:assert/strict";
import {reachIndex,extendReach} from "./server/reach.mjs";

const profile=(a,edges=[],org)=>({a,edges,groups:org?[["Orgs",org]]:[]});
const work=(a,b)=>[a,b,"Issues","Commented on repo","Some/Project/issues/1"];
const follow=(a,b)=>[a,b,"Social"];
const tag=(index,id)=>index["user/"+id]?.[2];

test("Roots propagate backwards through follows, memberships and cycles",()=>{
  const index=reachIndex([
    profile("a",[follow("a","b"),follow("b","a"),follow("a","legend")]),
    profile("b",[work("b","c")],"GROUP"),
    profile("d",[follow("d","Torvalds"),follow("torvalds","away")],"group"),
    profile("side",[follow("side","legend"),follow("side","ghost"),follow("ghost","d")]),
    profile("other",[work("other","peer"),work("other","extra")])
  ],[["Legend"]]);
  for(const id of ["a","b","c","d","torvalds"])assert.equal(tag(index,id),1);
  assert.equal(tag(index,"away"),0);
  assert.equal(tag(index,"other"),0);
  assert.equal(tag(index,"side"),2);
  assert.equal(index["members/group"][2],1);
  assert.equal(index["repo/some/project"][2],1);
  assert.equal(index["user/ghost"],undefined);
});

test("A repository lead does not imply that separate teams can reach one another",()=>{
  const index=reachIndex([profile("aa",[work("aa","torvalds"),work("bb","cc"),work("cc","dd")])]);
  assert.deepEqual(index["repo/some/project"],[3,3,1]);
  assert.deepEqual(index["user/bb"],[3,3,0]);
  assert.deepEqual(reachIndex([profile("aa")])["user/aa"],[1,1]);
});

test("Verified overlays propagate through known users and orgs without modifying shared counts",()=>{
  const index=Object.freeze(reachIndex([
    profile("host",[work("host","Torvalds")],"team"),
    profile("secondary",[follow("secondary","legend")]),
  ],[["legend"]]));
  const overlay=extendReach(index,[
    profile("new",[follow("secondary","new"),follow("new","reverse")],"Team"),
    profile("visitor",[work("visitor","secondary"),follow("guest","host")]),
    profile("left",[follow("left","legend")])
  ]);
  assert.equal(Object.getPrototypeOf(overlay),index);
  assert.deepEqual(index["user/secondary"],[1,2,2]);
  assert.deepEqual(overlay["user/secondary"],[1,2,1]);
  assert.equal(tag(index,"new"),undefined);
  for(const id of ["new","visitor","guest","host"])assert.equal(tag(overlay,id),1);
  assert.equal(tag(overlay,"reverse"),0);
  assert.equal(tag(overlay,"left"),2);
  assert.ok(Object.keys(overlay).every(key=>key.startsWith("user/")));
});

test("Root labels agree with forward searches on 200 mixed directed graphs",()=>{
  let seed=123;
  const pick=n=>((seed=Math.imul(seed,1664525)+1013904223>>>0)%n);
  const users=["torvalds","legend",...Array.from({length:22},(_,i)=>"person"+i)];
  for(let trial=0;trial<200;trial++){
    const profiles=users.map(id=>profile(id,[],pick(5)===0?"org"+pick(3):undefined));
    const outgoing=new Map(users.map(id=>[id,new Set()]));
    for(const p of profiles){
      if(p.groups.length)for(const q of profiles){
        if(q.groups[0]?.[1]===p.groups[0][1])outgoing.get(p.a).add(q.a);
      }
      const count=pick(4);
      for(let i=0;i<count;i++){
        const b=users[pick(users.length)], directed=pick(3)>0;
        p.edges.push((directed?follow:work)(p.a,b));
        outgoing.get(p.a).add(b);
        if(!directed)outgoing.get(b).add(p.a);
      }
    }
    const index=reachIndex(profiles,[["legend"]]);
    for(const start of users){
      const seen=new Set([start]);
      for(const id of seen)for(const next of outgoing.get(id))seen.add(next);
      assert.equal(tag(index,start),seen.has("torvalds")?1:seen.has("legend")?2:0);
    }
  }
});
