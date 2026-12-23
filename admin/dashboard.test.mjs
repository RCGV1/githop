import test from "node:test";
import assert from "node:assert/strict";
import {generateKeyPair,SignJWT} from "jose";
import {dashboard} from "./worker.mjs";
import {summarize} from "./view.mjs";

const issuer="https://example.cloudflareaccess.com",aud="dashboard",email="owner@example.org";
const {privateKey,publicKey}=await generateKeyPair("RS256");
const sign=(claims={},key=privateKey)=>new SignJWT({iss:issuer,aud,email,sub:"test",exp:Math.floor(Date.now()/1000)+60,...claims})
  .setProtectedHeader({alg:"RS256"}).sign(key);
const env={ACCESS_ISSUER:issuer,ACCESS_AUD:aud,OWNER_EMAIL:email};
const request=(token,options={})=>new Request("https://githop.app/admin",{
  headers:token?{"Cf-Access-Jwt-Assertion":token}:{},...options
});

test("only valid owner assertions for this app reach storage",async()=>{
  let reads=0;
  const db={prepare(){reads++;return {bind(){return this},all:()=>({results:[]}),first:()=>({verified:1,activeRecords:30,pending:0})}}};
  const run=(req,settings=env)=>dashboard(req,{...settings,DB:db},()=>publicKey);
  const wrong=await generateKeyPair("RS256");
  for(const token of [null,"invalid",await sign({email:"other@example.org"}),await sign({exp:1}),
    await sign({aud:"other"}),await sign({iss:"https://other.cloudflareaccess.com"}),await sign({},wrong.privateKey)]){
    assert.equal((await run(request(token))).status,403);
  }
  const valid=await sign();
  assert.equal((await run(request(valid),{})).status,403);
  assert.equal((await run(request(valid,{method:"POST"}))).status,404);
  assert.equal(reads,0);
  const response=await run(request(valid));
  assert.equal(response.status,200);
  assert.match(response.headers.get("Cache-Control"),/no-store/);
  assert.match(await response.text(),/Active browsers/);
});

test("filtered daily counts distinguish search outcomes and sharing",()=>{
  const rows=Object.entries({"visitor:new:x":100,"v2:visitor:new:x":4,"v2:visitor:return:direct":1,
    "v2:route:miss:9":2,"v2:route:cache:0":3,"v2:route:index:0":1,"v2:route:found:6":4,
    "v2:route_error":1,"v2:share_open":3,"v2:share_native":1}).map(([event,hits])=>({event,hits,day:"2026-01-01"}));
  const [today,yesterday]=summarize(rows,new Date("2026-01-01T00:01Z"));
  assert.deepEqual([today.visitors,today.returning,today.total,today.found,today.errors],[5,1,10,8,1]);
  assert.deepEqual(today.referrals,[["X",4],["Direct or unknown",1]]);
  assert.equal(today.shares[1][1],1);
  assert.equal(yesterday.day,"2025-12-31");
  assert.equal(yesterday.visitors,0);
});
