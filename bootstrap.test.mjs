import { test } from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { bootstrap,archiveEvidence } from "./bootstrap.mjs";

const user = (login,id) => ({type:"User",login,id});
function comment(owner,actor) {
  const path = "https://github.com/org/repo/issues/1";
  return {public:true,actor,type:"IssueCommentEvent",created_at:"2024-05-01T12:12:00Z",
    org:{id:123,login:"org"},repo:{id:456,name:"org/repo"},
    payload:{action:"created",issue:{id:123,number:1,user:owner,html_url:path},
      comment:{id:456,user:actor,html_url:path+"#issuecomment-456",body:"discarded"}}};
}
const alice=user("alice",1), bob=user("bob",2), carol=user("carol",3);
const run = rows => bootstrap([{a:"legend",groups:[],edges:[
  ["alice","legend","Social"],["legend","reverse","Social"]
]}],[["legend"]],Readable.from(rows.map(r=>JSON.stringify(r)+"\n")));

test("Bootstrap respects follows, isolates two waves and discards text and duplicates", async()=>{
  const input = [comment(carol,user("third",4)),comment(bob,carol),comment(alice,bob),
    comment(alice,bob),comment(user("reverse",5),user("stranger",6))];
  const output = await run(input);
  assert.deepEqual(output.map(p=>p.a),["bob","carol"]);
  assert.deepEqual(await run(input.reverse()),output);
  assert.ok(!JSON.stringify(output).includes("discarded"));
  assert.deepEqual(await run([...input,comment(alice,user("Bob",99))]),[]);
});
test("Reject mismatched actors, apps, bots and unauthenticated evidence",()=>{
  for(const edit of [
    e=>e.actor=carol, e=>e.public=false, e=>e.payload.comment.performed_via_github_app={},
    e=>e.payload.comment.user={...bob,type:"Bot"}, e=>e.org.login="another",
    e=>e.payload.comment.html_url+="0"
  ]) {
    const e=comment(alice,bob);
    edit(e);
    assert.equal(archiveEvidence(e),undefined);
  }
});
test("A verified merge supersedes comments and requires the same public repository",async()=>{
  const e=comment(alice,bob);
  e.type="PullRequestEvent";
  const pr={user:alice,id:789,number:1,html_url:"https://github.com/org/repo/pull/1",
    merged:true,merged_at:e.created_at,merged_by:bob,base:{repo:{id:456,full_name:"org/repo",private:false}}};
  e.payload={action:"closed",pull_request:pr};
  assert.equal((await run([e,comment(alice,bob)]))[0].edges[0][2],"Reviews");
  pr.base.repo.private=true;
  assert.equal(archiveEvidence(e),undefined);
  pr.base.repo.private=false;
  pr.base.repo.id=987;
  assert.equal(archiveEvidence(e),undefined);
});
test("Input volume cannot expand the packaged evidence beyond its byte budget",async()=>{
  const rows=Array.from({length:1600},(_,i)=>comment(alice,user("person"+i,i+10)));
  const output=await run(rows);
  assert.ok(output.length>0 && output.length<rows.length);
  assert.ok(Buffer.byteLength(JSON.stringify(output))<=240000);
});
test("A badly truncated batch fails without printing the raw input",async()=>{
  const rows=Array(26).fill('{"type":"IssueCommentEvent","body":"discarded"\n');
  await assert.rejects(bootstrap([],[],Readable.from(rows)),{message:"Too many malformed archive records"});
});

import {archiveRow,unpackGraph} from "./public/archive.js";
test("Extended snapshots preserve the seed and restore distinct merges, issues and PR replies",()=>{
  const seed=[{a:"root",groups:[],edges:[]}];
  const graph={profiles:seed,legends:[["root"]]};
  assert.equal(unpackGraph(graph),graph);
  const added=[
    ["Issues","owner/pull/issues/7","#issuecomment-1"],
    ["PRs","owner/repo/pull/8","#issuecomment-2"],
    ["Reviews","owner/repo/pull/9",""]
  ].map(([mode,path,suffix])=>({
    a:"peer",offline:"2025-03-04T08",groups:[],
    edges:[["author","peer",mode,(suffix?"Commented on ":"Merged ")+path,path+suffix]]
  }));
  const archive=added.map(archiveRow);
  const restored=unpackGraph({...graph,archive});
  assert.deepEqual(restored.profiles,[...seed,...added]);
  assert.equal(graph.profiles.length,1);
  assert.equal(restored.legends,graph.legends);
});

test("Extension rejects conflicting handles across batches and honors the residual byte allowance",async()=>{
  const identities=new Map();
  const root=[{a:"alice",edges:[],groups:[]}], legends=[["alice"]];
  const input=rows=>Readable.from(rows.map(row=>JSON.stringify(row)+"\n"));
  const seed=await bootstrap(root,legends,input([comment(alice,bob)]),{identities});
  assert.equal(seed.length,1);
  const rows=[comment(user("Bob",42),carol),
    ...Array.from({length:40},(_,i)=>comment(alice,user("extra"+i,i+100)))];
  const extra=await bootstrap([...root,...seed],legends,input(rows),{identities,budget:600,encode:archiveRow});
  assert.ok(extra.length>0);
  assert.ok(!extra.some(p=>p.a==="carol"));
  assert.ok(Buffer.byteLength(JSON.stringify(extra.map(archiveRow)))<=600);
});

test("Community expansion reserves space for new orgs without inferring links from them",async()=>{
  const root=[{a:"alice",edges:[["alice","known","Issues","Commented on org/repo/issues/2","org/repo/issues/2"]],groups:[]}];
  const other=(name,writer)=>JSON.stringify(comment(alice,writer))
    .replaceAll("org/repo",name+"/repo").replace('"login":"org"','"login":"'+name+'"');
  const rows=[JSON.stringify(comment(alice,bob)),other("neworg",carol),
    other("neworg",user("david",5)),other("zeta",user("zack",6)),
    JSON.stringify(comment(user("isolated",7),user("other",8)))];
  const expand=lines=>bootstrap(root,[["alice"]],Readable.from(lines.join("\n")),
    {communities:true,encode:archiveRow,budget:180});
  const result=await expand(rows);
  assert.deepEqual(result.map(p=>p.a),["carol","zack"]);
  assert.deepEqual(await expand(rows.reverse()),result);
});

test("History validates review URLs and identities, including personal repositories",async()=>{
  const e=comment(alice,bob);
  delete e.org;
  e.payload.comment.issue_url="https://api.github.com/repos/org/repo/issues/1";
  assert.equal(archiveEvidence(e).edge[2],"Issues");
  e.payload.comment.issue_url+="/extra";
  assert.equal(archiveEvidence(e),undefined);
  const path="https://github.com/org/repo/pull/7";
  e.type="PullRequestReviewEvent";
  e.payload={action:"created",
    pull_request:{id:99,user:alice,number:7,html_url:path,base:{repo:{id:456,full_name:"org/repo",private:false}}},
    review:{id:22,user:bob,submitted_at:e.created_at,state:"approved",html_url:path+"#pullrequestreview-22",
      pull_request_url:"https://api.github.com/repos/org/repo/pulls/7"}};
  const {archiveRow,unpackGraph}=await import("./public/archive.js");
  const rows=await bootstrap([],[[alice.login]],Readable.from([JSON.stringify(e)]),{history:true});
  assert.equal(rows[0].edges[0][3],"Reviewed org/repo/pull/7");
  assert.deepEqual(unpackGraph({profiles:[],archive:rows.map(archiveRow)}).profiles,rows);
  for(const change of [x=>x.actor=carol,x=>x.payload.review.user=alice,x=>x.payload.review.html_url+="1",
    x=>x.payload.pull_request.base.repo.private=true,x=>x.payload.review.state="dismissed",
    x=>x.payload.review.user.type="Bot",x=>x.payload.review.pull_request_url+="1"]){
    const copy=structuredClone(e);
    change(copy);
    assert.equal(archiveEvidence(copy),undefined);
  }
});

test("Coauthors require distinct reciprocal pushes by both numeric account identities",async()=>{
  const address=u=>u.id+"+"+u.login+"@users.noreply.github.com";
  function push(actor,other,digit){
    const sha=digit.repeat(40);
    return {...comment(alice,actor),type:"PushEvent",payload:{repository_id:456,commits:[
      {sha,distinct:true,url:"https://api.github.com/repos/org/repo/commits/"+sha,
        author:{email:address(actor)},message:"Change\n\nCo-authored-by: Person <"+address(other)+">"}]}};
  }
  const run=events=>bootstrap([],[[alice.login]],Readable.from(events.map(e=>JSON.stringify(e)+"\n")),{history:true});
  const a=push(alice,bob,"a"),b=push(bob,alice,"b");
  assert.deepEqual(await run([a,a]),[]);
  assert.deepEqual(await run([a,push(bob,alice,"a")]),[]);
  assert.deepEqual(await run([a,push(bob,{...alice,id:99},"b")]),[]);
  const rows=await run([a,b]);
  assert.equal(rows[0].edges[0][2],"Coauthors");
  assert.ok(!JSON.stringify(rows).includes("noreply"));
  const {archiveRow,unpackGraph}=await import("./public/archive.js");
  assert.deepEqual(unpackGraph({profiles:[],archive:rows.map(archiveRow)}).profiles,rows);
});
