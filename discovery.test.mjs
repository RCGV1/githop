import test from "node:test";
import assert from "node:assert/strict";
import {
  createDiscovery,
  discussions,
  validLogin,
  collaborators,
} from "./public/discovery.js";
import { browserRoutes } from "./public/routes.js";
import { modes } from "./graph.mjs";
const human = (login) => ({ login, type: "User" });
const issue = (login, n = 1) => ({
  user: human(login),
  html_url: "https://github.com/example/code/issues/" + n,
  body: "ignore this",
});
const json = (value) => Response.json(value);
const create = (api) => browserRoutes({ base: [], legends: [["legend"]], api });
const search = { a: "visitor", enabled: modes };
test("Search requests accept only usernames, ignore self comments, bots and unrelated URLs", () => {
  for (const id of ["", "x/y", "?q=a", "<test>", "a".repeat(40), null])
    assert.equal(validLogin(id), false);
  const edges = discussions("visitor", [
    issue("visitor"),
    issue("Alice"),
    issue("Bob"),
    issue("Bob", 2),
    { ...issue("fake"), html_url: "https://example.org" },
    { ...issue("Auto"), user: { login: "Auto", type: "Bot" } },
  ]);
  assert.deepEqual(collaborators(edges, "visitor"), ["Bob", "Alice"]);
  assert.ok(!JSON.stringify(edges).includes("ignore this"));
});
test("Repeated reads reuse normalized evidence across workers and expire", async () => {
  const store = new Map();
  let time = 100,
    requests = 0;
  const options = {
    request: async (url, init) => {
      requests++;
      assert.equal(init.credentials, "omit");
      assert.equal(init.referrerPolicy, "no-referrer");
      return json(url.includes("followers") ? [human("legend")] : []);
    },
    now: () => time,
    cache: store,
  };
  const api = createDiscovery(options);
  await Promise.all(Array.from({ length: 1000 }, () => api.social("visitor")));
  await createDiscovery(options).social("ViSiToR");
  assert.equal(requests, 2);
  time += 6 * 3600000 + 1;
  await api.social("visitor");
  assert.equal(requests, 4);
});
test("Honor Retry-After across page loads and avoid false no-path results", async () => {
  const store = new Map();
  let time = 100,
    requests = 0;
  const options = {
    request: async () => {
      requests++;
      return new Response(null, {
        status: 429,
        headers: { "retry-after": "200" },
      });
    },
    now: () => time,
    cache: store,
  };
  await assert.rejects(create(createDiscovery(options))(search), {
    code: "limited",
  });
  time += 100000;
  await assert.rejects(create(createDiscovery(options))(search), {
    code: "limited",
  });
  assert.equal(requests, 1);
  time += 101000;
  await assert.rejects(create(createDiscovery(options))(search), {
    code: "limited",
  });
  assert.equal(requests, 2);
});
test("GitHub missing users are cached briefly, network failures are not", async () => {
  let requests = 0,
    time = 0;
  const api = createDiscovery({
    now: () => time,
    request: async () => {
      requests++;
      return new Response(null, { status: requests === 1 ? 404 : 502 });
    },
  });
  for (let i = 0; i < 2; i++)
    await assert.rejects(create(api)(search), { code: "missing" });
  assert.equal(requests, 1);
  time += 301000;
  for (let i = 0; i < 2; i++)
    await assert.rejects(create(api)(search), { code: "offline" });
  assert.equal(requests, 3);
});
test("Only a confirmed public merged PR adds review and file evidence", async () => {
  const api = createDiscovery({
    request: async (url) => {
      if (url.includes("events"))
        return json([
          {
            public: true,
            type: "PullRequestEvent",
            actor: human("visitor"),
            payload: { number: 123, action: "merged" },
            repo: { name: "org/project" },
          },
        ]);
      if (url.includes("/files"))
        return json([{ filename: "src/main.ts", patch: "private contents" }]);
      return json({
        merged: true,
        merged_by: human("legend"),
        user: human("visitor"),
        base: { repo: { private: false } },
      });
    },
  });
  const p = await api.code("visitor");
  assert.deepEqual(p.activity, ["org/project"]);
  assert.equal(p.edges[0][2], "Reviews");
  assert.equal(p.groups[0][1], "org/project/src/main.ts");
  assert.ok(!JSON.stringify(p).includes("contents"));
});
test("No recursive crawling, maximum two additional collaborator searches", async () => {
  let calls = 0;
  const api = createDiscovery({
    request: async (url) => {
      calls++;
      if (url.includes("/search/"))
        return json({
          items: [issue("first"), issue("second"), issue("third")],
        });
      return json([]);
    },
  });
  const result = await create(api)(search);
  assert.equal(result.paths.legend, null);
  assert.equal(calls, 6);
});
test("Followers are directed and filtered searches share cached responses", async () => {
  let count = 0;
  const api = createDiscovery({
    request: async (url) => {
      count++;
      return json(url.includes("followers") ? [human("legend")] : []);
    },
  });
  const run = create(api);
  const result = await run({ ...search, enabled: ["Social"] });
  assert.equal(result.paths.legend[0].t, "@legend follows @visitor");
  assert.equal(
    (await run({ a: "legend", b: "visitor", enabled: ["Social"] })).paths
      .visitor,
    null,
  );
  assert.equal(count, 3); // Two directed lists, one shared organization page.
});
test("An interrupted import keeps valid evidence with a partial indicator", async () => {
  const api = createDiscovery({
    request: async (url) => {
      if (url.includes("search"))
        return json({ items: [], incomplete_results: true });
      return json(url.includes("followers") ? [human("legend")] : []);
    },
  });
  const result = await create(api)(search);
  assert.equal(result.partial, true);
  assert.equal(result.paths.legend.length, 1);
});
test("Deleted accounts cannot join unrelated conversations or become live targets", async () => {
  assert.equal(validLogin("Ghost"), false);
  assert.equal(validLogin("ghostwriter"), true);
  assert.deepEqual(discussions("me", [issue("GHOST")]), []);
  for (const [a, b] of [
    ["ghost", "legend"],
    ["visitor", "Ghost"],
  ]) {
    await assert.rejects(create({})({ a, b, enabled: modes }), {
      code: "deleted",
    });
  }
});
test("Skip automation even if GitHub reports User, keeping similarly named people", async () => {
  const users = [
    "cursoragent",
    "ampagent",
    "miss-islington",
    "testclutch",
    "build-bot",
    "deploy[bot]",
    "Ghost",
  ];
  for (const id of users) {
    assert.deepEqual(discussions("visitor", [issue(id)]), []);
    await assert.rejects(create({})({ ...search, b: id.toUpperCase() }), {
      code: id === "Ghost" ? "deleted" : "excluded",
    });
  }
  for (const id of [
    "ghostwriter",
    "abbot",
    "lifeRobot",
    "sysbot",
    "CursorFan",
    "ClaudePache",
  ])
    assert.equal(validLogin(id), true, id);
  const api = createDiscovery({
    request: async (url) =>
      json(
        url.includes("followers")
          ? [human("cursoragent"), human("abbot")]
          : [{ login: "vercel" }],
      ),
  });
  const profile = await api.social("me");
  assert.deepEqual(
    profile.edges.map((e) => e[1]),
    ["abbot"],
  );
  assert.equal(profile.groups[0][1], "vercel");
});
test("Cached automated accounts can't enter through collaborators or group membership", async () => {
  const api = {
    code: async () => ({ edges: [], groups: [] }),
    social: async (id) => ({
      edges: [["me", "cursoragent", "Social"]],
      groups: [["Orgs", "vercel", "orgs/vercel/people"]],
    }),
    comments: async () => [
      ["me", "cursoragent", "PRs", "comment", "test/repo/pull/1"],
    ],
  };
  const run = browserRoutes({
    base: [
      {
        a: "cursoragent",
        edges: [["cursoragent", "legend", "Reviews"]],
        groups: [["Orgs", "vercel", "orgs/vercel/people"]],
      },
    ],
    legends: [["legend"]],
    api,
  });
  assert.deepEqual(collaborators(await api.comments(), "me"), []);
  assert.equal(
    (await run({ a: "me", enabled: ["PRs", "Reviews", "Orgs", "Social"] }))
      .paths.legend,
    null,
  );
});
test("A Linus lookup returns its full route beyond six hops and no other destinations", async () => {
  const ids = [
    "start",
    "one",
    "two",
    "three",
    "four",
    "five",
    "six",
    "seven",
    "torvalds",
  ];
  const edges = ids
    .slice(1)
    .map((to, i) => [ids[i], to, "Social", "follows", to + "?tab=following"]);
  const run = browserRoutes({
    base: [{ a: "start", edges, groups: [] }],
    legends: ids.map((id) => [id]),
    api: {},
  });
  const result = await run({ a: "start", b: "torvalds", enabled: ["Social"] });
  assert.equal(result.communityEligible, false);
  assert.deepEqual(Object.keys(result.paths), ["torvalds"]);
  assert.deepEqual(
    result.paths.torvalds.map((e) => e.to),
    ids.slice(1),
  );
});
test("Community reports allow a personal search to Linus but skip two featured endpoints", async () => {
  const run = browserRoutes({
    base: [{a:"middle", groups:[], edges:[["middle","torvalds","Social","follows"]]}],
    legends: [["torvalds"],["middle"]],
    api: {social: async id => ({edges:[[id,"middle","Social","follows"]],groups:[]})}
  });
  const lookup = a => run({a,b:"Torvalds",enabled:["Social"]});
  assert.equal((await lookup("MIDDLE")).communityEligible,false);
  const personal = await lookup("visitor");
  assert.equal(personal.communityEligible,true);
  assert.equal(personal.paths.torvalds.length,2);
});
test("A missing path can use a public org roster to reach an indexed collaborator",async()=>{
  const group=["Orgs","example","orgs/example/people"];
  const calls=[];
  const run=browserRoutes({
    legends:[["torvalds"]],
    base:[{a:"middle",edges:[["middle","torvalds","Social","follows"]],groups:[]}],
    api:{
      social:async()=>({edges:[],groups:[group]}),
      publicMembers:async org=>{calls.push(org);return ["MIDDLE","ghost"];}
    }
  });
  const result=await run({a:"visitor",b:"torvalds",enabled:["Social","Orgs"]});
  assert.deepEqual(result.paths.torvalds.map(e=>e.m),["Orgs","Social"]);
  assert.deepEqual(calls,["example"]);
});
test("Missing public memberships explain a miss without roster requests",async()=>{
  const run=create({social:async()=>({edges:[],groups:[]}),publicMembers:async()=>assert.fail()});
  const result=await run({a:"visitor",b:"legend",enabled:["Orgs"]});
  assert.equal(result.paths.legend,null);
  assert.equal(result.noPublicOrgs,true);
});
test("Roster fallback caches only public human names",async()=>{
  let calls=0;
  const api=createDiscovery({request:async url=>{
    calls++;
    assert.equal(url,"https://api.github.com/orgs/example/public_members?per_page=100");
    return json([human("friend"),human("ghost"),{type:"Bot",login:"robot"}]);
  }});
  assert.deepEqual(await api.publicMembers("example"),["friend"]);
  assert.deepEqual(await api.publicMembers("Example"),["friend"]);
  assert.equal(calls,1);
});
test("Roster fallback leaves room for a known collaborator within two extra calls",async()=>{
  const calls=[];
  const run=create({
    social:async()=>({edges:[],groups:["one","two","three"].map(id=>["Orgs",id,"orgs/"+id+"/people"])}),
    publicMembers:async org=>{calls.push(org);return [];},
    comments:async id=>{
      if(id==="visitor")return [["visitor","friend","PRs","comment","a/b/pull/1"]];
      calls.push(id);
      return [["friend","legend","PRs","comment","a/b/pull/2"]];
    }
  });
  const result=await run({a:"visitor",b:"legend",enabled:["Orgs","PRs"]});
  assert.deepEqual(calls,["one","friend"]);
  assert.equal(result.paths.legend.length,2);
});
test("Legend switches reuse ranked paths and alternatives, scoped to source and modes",async()=>{
  const calls=[];
  const run=browserRoutes({
    base:[{a:"friend",groups:[],edges:[["friend","linus","Social"],["friend","guido","Social"]]}],
    legends:[["linus"],["guido"]],
    api:{social:async id=>{
      calls.push(id);
      return {groups:[],edges:[[id,"friend","Social"]]};
    }}
  });
  const search=(a,b,enabled=["Social"])=>run({a,b,enabled});
  const first=await search("visitor","linus");
  assert.deepEqual(first.distances,{linus:2,guido:2});
  const next=await search("Visitor","GUIDO");
  assert.equal(next.communityEligible,true);
  assert.deepEqual(next.paths.guido.map(e=>e.to),["friend","guido"]);
  assert.deepEqual(calls,["visitor"]);
  assert.equal((await search("second","guido")).paths.guido[0].from,"second");
  assert.equal((await search("second","linus",["Orgs"])).paths.linus,null);
  assert.deepEqual(calls,["visitor","second","second"]);
});
test("Unreachable legends still get targeted bridge discovery after a cache hit",async()=>{
  let checks=0;
  const run=browserRoutes({
    base:[],legends:[["linus"],["guido"],["ry"]],
    api:{social:async id=>({groups:[["Orgs","example","orgs/example/people"]],edges:[[id,"linus","Social"],[id,"guido","Social"]]}),
      publicMembers:async()=>{checks++;return ["ry"];}}
  });
  const search=b=>run({a:"visitor",b,enabled:["Social","Orgs"]});
  await search("linus");
  await search("guido");
  assert.equal(checks,0);
  assert.equal((await search("ry")).paths.ry[0].m,"Orgs");
  assert.equal(checks,1);
});
test("An exhausted legend search reuses its explanation for one minute only",async t=>{
  let calls=0;
  const run=browserRoutes({base:[],legends:[["linus"],["guido"]],api:{
    social:async()=>{calls++; return {edges:[],groups:[]};}
  }});
  let now=1000;
  t.mock.method(Date,"now",()=>now);
  const search=b=>run({a:"visitor",b,enabled:["Orgs"]});
  await search("linus");
  const next=await search("guido");
  assert.equal(next.paths.guido,null);
  assert.equal(next.noPublicOrgs,true);
  assert.equal(calls,1);
  now+=60001;
  await search("guido");
  assert.equal(calls,2);
});

test("A follower and a work contact can bridge a miss within three extra requests", async () => {
  const responses = new Map();
  const calls = [];
  const request = async url => {
    calls.push(url);
    const q = new URL(url).searchParams.get("q");
    if (url.includes("/start/followers?")) return json([
      human("other"),human("ghost"),human("bridge"),{type:"Bot",login:"robot"},
      ...Array.from({length:95},(_,i)=>human("extra"+i))
    ]);
    if (!q) return json([]);
    if (q.includes("is:merged")) {
      assert.equal(q.split("author:").length - 1, 8);
      assert.doesNotMatch(q,/ghost|robot/);
      return json({items:[issue("bridge",1),issue("bridge",2),issue("outsider",3)]});
    }
    if (q.includes("commenter:bridge ")) return json({items:[issue("contact")]});
    if (q.includes("commenter:contact ")) return json({items:[issue("legend")]});
    return json({items:[]});
  };
  const lookup = () => create(createDiscovery({request,cache:responses}))({a:"start",b:"legend",enabled:modes});
  const first=await lookup();
  assert.deepEqual(first.paths.legend.map(e=>e.to),["bridge","contact","legend"]);
  assert.equal(calls.length,7);
  assert.deepEqual((await lookup()).paths,first.paths);
  assert.equal(calls.length,7);
});
test("Merged PR counts alone create no edge and a failed bridge stops at two discussion reads", async () => {
  let calls=0;
  const run=create(createDiscovery({request: async url=>{
    calls++;
    if(url.includes("followers?"))return json([human("first"),human("second")]);
    const q=new URL(url).searchParams.get("q");
    if(!q)return json([]);
    if(q.includes("is:merged"))return json({items:[issue("legend"),issue("second")]});
    if(q.includes("commenter:start "))return json({items:[]});
    return json({items:[issue("next"),issue("another")]});
  }}));
  assert.equal((await run({a:"start",b:"legend",enabled:modes})).paths.legend,null);
  assert.equal(calls,7);
});
test("Follower expansion is skipped for a resolved search, disabled follows or target-only followers",async()=>{
  const run=create({
    social:async id=>({edges:[[id,"legend","Social"]],groups:[]}),
    comments:async()=>[], pickFollower:async()=>assert.fail("unexpected follower query")
  });
  const enabled=["Social","Issues"];
  assert.equal((await run({a:"visitor",b:"legend",enabled})).paths.legend.length,1);
  assert.equal((await run({a:"visitor",b:"legend",enabled:["Issues"]})).paths.legend,null);
  assert.equal((await run({a:"legend",b:"visitor",enabled})).paths.visitor,null);
});
test("A cached follower beyond the live shortlist bridges before other lookups, even after a reload",async()=>{
  const cache=new Map();
  let time=0,calls=0;
  const api=()=>createDiscovery({cache,now:()=>time,request:async url=>{
    calls++;
    const query=new URL(url).searchParams.get("q");
    if(query?.startsWith("commenter:bridge "))return json({items:[issue("contact")]});
    if(query?.startsWith("commenter:contact "))return json({items:[issue("legend")]});
    if(query?.startsWith("commenter:visitor "))return json({items:[issue("other"),issue("another")]});
    if(url.includes("/followers?"))return json([...Array.from({length:99},(_,i)=>human("user"+i)),human("bridge")]);
    return json([]);
  }});
  await api().comments("bridge");
  await api().comments("contact","comments");
  const run=create(api());
  const result=await run({...search,b:"legend"});
  assert.deepEqual(result.paths.legend.map(e=>e.to),["bridge","contact","legend"]);
  assert.equal(calls,6);
  time=6*3600000+1;
  assert.deepEqual(await api().cachedFollowerWork(["bridge"]),[]);
  assert.equal(calls,6);
});
test("Cache-only follower checks ignore deleted accounts, missing samples and stale work",async()=>{
  const cache={getMany:async keys=>{
    assert.ok(!keys.includes("updated/ghost"));
    return keys.map(k=>k==="updated/first"?{until:1,value:[["first","legend","Issues"]]}:undefined);
  }};
  const api=createDiscovery({cache,now:()=>2,request:()=>assert.fail("unexpected request")});
  assert.deepEqual(await api.cachedFollowerWork(["first","ghost","second"]),[]);
});
test("A new follow resolves a repeat miss with one read and no background refresh", async()=>{
  let now=1000;
  const cache=new Map(), calls=[];
  const run=()=>create(createDiscovery({cache,now:()=>now,request:async url=>{
    calls.push(url);
    return json(now>300000 && url.includes("followers?")?[human("legend")]:[]);
  }}))({a:"visitor",b:"legend",enabled:["Social"]});
  assert.equal((await run()).paths.legend,null);
  const expiry=cache.get("profile/visitor").until;
  now+=299999;
  assert.equal((await run()).paths.legend,null);
  assert.equal(calls.length,2);
  now++;
  assert.equal((await run()).paths.legend.length,1);
  assert.equal(calls.length,3);
  assert.match(calls[2],/followers/);
  assert.equal(cache.get("profile/visitor").until,expiry);
  now+=3600000;
  assert.equal((await run()).paths.legend.length,1);
  assert.equal(calls.length,3);
});

const thinBase=[{a:"alice",offline:"archive",groups:[],edges:[
  ["alice","bo","Issues"],["bo","cy","PRs"],["cy","dee","Issues"]
]}];
test("an archived detour checks followers at the start and following at the destination",async()=>{
  for(const [a,b,endpoint] of [["alice","dee","followers"],["dee","alice","following"]]){
    const calls=[];
    const api=createDiscovery({request:async url=>{calls.push(url);return json([human("dee")])}});
    const run=browserRoutes({base:thinBase,legends:[["dee"]],api});
    const result=await run({a,b,enabled:modes});
    assert.deepEqual(result.paths[b].map(e=>e.to),[b]);
    assert.equal(calls.length,1);
    assert.ok(calls[0].includes("/alice/"+endpoint+"?"));
  }
});
test("archived detour can be shortened by discussions, or retained during throttling",async()=>{
  for(const limited of [false,true]){
    let n=0;
    const api=createDiscovery({request:async url=>{
      n++;
      if(limited)return new Response(null,{status:429});
      return json(url.includes("search/issues")?{items:[issue("cy")]}:[]);
    }});
    const run=browserRoutes({base:thinBase,legends:[["dee"]],api});
    const result=await run({a:"alice",b:"dee",enabled:modes});
    assert.equal(result.paths.dee.length,limited?3:2);
    assert.equal(n,limited?1:2);
  }
});
test("a warm endpoint can shorten a shared chain without a network request",async()=>{
  const cache=new Map([["updated/alice",{until:Date.now()+10000,value:[["alice","dee","PRs"]]}]]);
  let n=0;
  const api=createDiscovery({cache,request:async()=>{n++;throw Error()}});
  const run=browserRoutes({base:thinBase,legends:[["dee"]],api});
  const result=await run({a:"alice",b:"dee",enabled:modes});
  assert.equal(result.paths.dee.length,1);
  assert.equal(n,0);
});

test("A thread reveals replies to its author, never a direct link between commenters", async () => {
  const calls = [];
  const api = createDiscovery({request:async url => {
    calls.push(url);
    const q = new URL(url).searchParams.get("q");
    if (q?.startsWith("commenter:visitor ")) return json({items:[{...issue("author"),comments:5}]});
    if (q) return json({items:[]});
    if (!url.endsWith("/issues/1/comments?per_page=100")) return json([]);
    const reply = (name,id) => ({user:human(name),id,issue_url:"https://api.github.com/repos/example/code/issues/1",
      html_url:"https://github.com/example/code/issues/1#issuecomment-"+id});
    return json([reply("visitor",1),reply("friend",2),reply("friend",3),
      {...reply("legend",4),issue_url:"https://api.github.com/repos/unrelated/code/issues/1"},
      {...reply("legend",5),user:{type:"Bot",login:"legend"}}]);
  }});
  const run = browserRoutes({api,legends:[["legend"]],base:[
    {a:"friend",groups:[],edges:[["friend","legend","Social"]]}
  ]});
  const result = await run({...search,b:"legend"});
  assert.deepEqual(result.paths.legend.map(e=>e.to),["author","friend","legend"]);
  assert.equal(result.paths.legend[1].url,"example/code/issues/1#issuecomment-2");
  assert.ok(result.resourceHints.includes("example/code/issues/1"));
  assert.equal(calls.length,6);
});

test("Older authored work requires a real reply or confirmed public merge", async () => {
  for (const kind of ["comment","merged","private","mismatch","empty"]) {
    const calls = [];
    const isIssue = kind === "comment" || kind === "empty";
    const url = "https://github.com/example/code/"+(isIssue?"issues":"pull")+"/1";
    const api = createDiscovery({request:async path => {
      calls.push(path);
      const q = new URL(path).searchParams.get("q");
      if (q === "commenter:visitor OR author:visitor") return json({items:[
        {...issue("visitor"),html_url:url,comments:isIssue?1:0,pull_request:isIssue?undefined:{merged_at:"2020"}},
      ]});
      if (q) return json({items:[]});
      if (path.endsWith("/pulls/1")) return json({merged:true,merged_at:"2020",merged_by:human("legend"),
        user:human(kind==="mismatch"?"other":"visitor"),base:{repo:{private:kind==="private"}},html_url:url});
      if (path.includes("/issues/1/comments") && kind==="comment") return json([{
        user:human("legend"),id:42,issue_url:"https://api.github.com/repos/example/code/issues/1",
        html_url:url+"#issuecomment-42",
      }]);
      return json([]);
    }});
    const result = await create(api)({...search,b:"legend"});
    assert.equal(result.paths.legend?.length??0,["merged","comment"].includes(kind)?1:0);
    assert.equal(calls.length,4);
    assert.equal(new URL(calls.find(u=>u.includes("/search/"))).searchParams.get("advanced_search"),"true");
  }
});

test("Two failed contacts leave at most one thread read, even with several followers", async () => {
  let calls=0;
  const api=createDiscovery({request:async url=>{
    calls++;
    if(url.includes("/followers?"))return json([human("friend"),human("second")]);
    const q=new URL(url).searchParams.get("q");
    if(q?.startsWith("commenter:visitor "))return json({items:[
      {...issue("one"),comments:3},{...issue("two",2),comments:8}]});
    if(q)return json({items:[]});
    return json([]);
  }});
  assert.equal((await create(api)({...search,b:"legend"})).paths.legend,null);
  assert.equal(calls,7);
});

test("A saved author lookup can bridge through a verified respondent in five total requests",async()=>{
  const calls=[];
  const api=createDiscovery({request:async url=>{
    calls.push(url);
    const q=new URL(url).searchParams.get("q");
    if(q==="commenter:visitor OR author:visitor") return json({items:[{...issue("visitor"),comments:1}]});
    if(q==="commenter:respondent OR author:respondent") return json({items:[issue("legend",2)]});
    if(url.includes("/issues/1/comments")) return json([{
      user:human("respondent"),id:7,issue_url:"https://api.github.com/repos/example/code/issues/1",
      html_url:"https://github.com/example/code/issues/1#issuecomment-7"
    }]);
    return json([]);
  }});
  const result=await create(api)({...search,b:"legend"});
  assert.deepEqual(result.paths.legend.map(e=>e.to),["respondent","legend"]);
  assert.equal(calls.length,5);
});
test("A full combined page still uses a separate author search and never a third read",async()=>{
  let calls=0;
  const api=createDiscovery({request:async url=>{
    calls++;
    const q=new URL(url).searchParams.get("q");
    if(q?.startsWith("commenter:"))return json({items:Array.from({length:100},(_,n)=>issue("visitor",n+1))});
    if(q?.startsWith("author:"))return json({items:[{...issue("visitor"),comments:1}]});
    return json([]);
  }});
  const result=await create(api)({...search,b:"legend"});
  assert.equal(result.paths.legend,null);
  assert.equal(calls,6);
});
test("A closer's existing PR read can confirm a merge without attributing the author's files",async()=>{
  for(const merger of ["visitor","somebody"]){
    let calls=0;
    const api=createDiscovery({request:async url=>{
      calls++;
      if(url.includes("events"))return json([{type:"PullRequestEvent",public:true,actor:human("visitor"),
        repo:{name:"example/code"},payload:{action:"closed",number:12}}]);
      return json({user:human("author"),merged_by:human(merger),merged:true,merged_at:"2020",
        base:{repo:{private:false}},html_url:"https://github.com/example/code/pull/12"});
    }});
    const p=await api.code("visitor");
    assert.equal(p.edges.length,merger==="visitor"?1:0);
    assert.deepEqual(p.groups,[]);
    assert.equal(calls,2);
  }
});

test("An isolated author can cross a second verified issue without increasing the six-read budget", async () => {
  for (const valid of [true,false]) {
    const calls = [];
    const api = createDiscovery({request:async url => {
      calls.push(url);
      const q = new URL(url).searchParams.get("q");
      if (q) {
        const id = q.split(" ")[0].slice("commenter:".length);
        assert.equal(q,"commenter:"+id+" OR author:"+id);
        return json({items:[{...issue(id,id === "visitor" ? 1 : 2),comments:1}]});
      }
      if (url.includes("/comments?")) {
        const first = url.includes("/issues/1/");
        const n = first ? 1 : 2;
        return json([{user:human(first ? "respondent" : "legend"),id:n,
          issue_url:"https://api.github.com/repos/example/code/issues/"+n,
          html_url:issue("",first || valid ? n : 9).html_url+"#issuecomment-"+n}]);
      }
      return json([]);
    }});
    const result = await create(api)({...search,b:"legend"});
    assert.deepEqual(result.paths.legend?.map(e=>e.to) ?? [],valid ? ["respondent","legend"] : []);
    assert.equal(calls.length,6);
    assert.ok(!calls.some(url => url.includes("/events/")));
  }
});

function unavailableSearch() {
  return Response.json({errors:[{resource:"Search",field:"q",code:"invalid",
    message:"The listed users cannot be searched either because the users do not exist or you do not have permission to view the users."}]},{status:422});
}

test("An unsearchable account still gets an events check and a partial miss can recover",async()=>{
  const calls=[];
  let available=false;
  const run=create(createDiscovery({request:async url=>{
    calls.push(new URL(url).pathname);
    if(new URL(url).searchParams.get("q")?.startsWith('"'))return json({items:[]});
    if(url.includes("/search/issues")) return available ? json({items:[issue("legend")]}) : unavailableSearch();
    return json([]);
  }}));
  const first=await run({...search,b:"legend"});
  assert.equal(first.paths.legend,null);
  assert.ok(first.partial && first.limitedSearch);
  assert.deepEqual(calls,["/users/visitor/followers","/users/visitor/orgs","/search/issues","/search/issues","/users/visitor/events/public"]);
  available=true;
  const next=await run({...search,b:"legend"});
  assert.equal(next.paths.legend.length,1);
  assert.equal(next.partial,undefined);
  assert.equal(calls.length,6);
});

test("A rejected collaborator query leaves other valid bridges available",async()=>{
  const run=create(createDiscovery({request:async url=>{
    const q=new URL(url).searchParams.get("q");
    if (!q) return json([]);
    if(q.startsWith("commenter:visitor "))return json({items:[issue("first"),issue("second",2)]});
    if(q.startsWith("commenter:first "))return unavailableSearch();
    if(q.startsWith("commenter:second "))return json({items:[issue("legend",3)]});
    assert.fail("unexpected additional query");
  }}));
  const result=await run({...search,b:"legend"});
  assert.deepEqual(result.paths.legend.map(e=>e.to),["second","legend"]);
  assert.ok(result.limitedSearch && result.partial);
});

test("Unrelated validation errors remain errors",async()=>{
  const api=createDiscovery({request:async ()=>Response.json({errors:[
    {resource:"Search",field:"q",code:"invalid",message:"Invalid syntax"}
  ]},{status:422})});
  await assert.rejects(api.comments("visitor"),{code:"offline"});
});

test("A destination can follow a bridge even when GitHub cannot search its discussions",async()=>{
  const calls=[];
  const api=createDiscovery({request:async url=>{
    const path=new URL(url).pathname;
    calls.push(path);
    if(path==="/users/end/following")return json([human("bridge")]);
    if(path==="/search/issues")return unavailableSearch();
    return json([]);
  }});
  const base=[{a:"legend",groups:[],edges:[["legend","bridge","Social","@bridge follows @legend","bridge?tab=following"]]}];
  const run=browserRoutes({base,legends:[["legend"]],api});
  const result=await run({a:"legend",b:"end",enabled:modes});
  assert.deepEqual(result.paths.end.map(e=>e.to),["bridge","end"]);
  assert.equal(result.limitedSearch,true);
  assert.deepEqual(calls,["/users/end/following","/users/end/orgs","/search/issues","/users/end/events/public"]);
  const reversed=await run({a:"end",b:"legend",enabled:["Social"]});
  assert.equal(reversed.paths.legend,null);
  assert.deepEqual(calls.slice(4),["/users/end/followers"]);
});

test("A private discussion search can still connect through a public organization",async()=>{
  const api=createDiscovery({request:async url=>{
    if(url.includes("/orgs?"))return json([{login:"team"}]);
    if(url.includes("/search/issues"))return unavailableSearch();
    return json([]);
  }});
  const base=[{a:"legend",edges:[],groups:[["Orgs","team","orgs/team/people"]]}];
  const run=browserRoutes({base,legends:[["legend"]],api});
  const result=await run({...search,b:"legend"});
  assert.equal(result.paths.legend[0].m,"Orgs");
  assert.ok(result.partial && result.limitedSearch);
});

test("Restricted search uses verified public authorship and replies in either direction",async()=>{
  for (const reverse of [false,true]) for (const evidence of ["reply","mention","wrong-thread"]) {
    const calls=[];
    const api=createDiscovery({request:async url=>{
      const {pathname,searchParams}=new URL(url);
      calls.push(pathname);
      if(pathname==="/search/issues") {
        if(!searchParams.get("q").startsWith('"')) return unavailableSearch();
        assert.equal(searchParams.get("q"),'"visitor" in:body,comments is:public');
        const noise={...issue("legend",9),comments:100,body:"@visitor"};
        const lead={user:human("Visitor"),html_url:"https://github.com/example/code/pull/4",
          comments:5,pull_request:{merged_at:"2026-01-01"}};
        return json({items:evidence==="mention"?[noise]:[noise,{...issue("Visitor"),comments:5},lead]});
      }
      if(pathname==="/repos/example/code/issues/4/comments")return json([{
        user:human("peer"),id:8,issue_url:"https://api.github.com/repos/example/code/issues/4",
        html_url:"https://github.com/example/code/pull/"+(evidence==="reply"?4:5)+"#issuecomment-8"
      }]);
      return json([]);
    }});
    const run=browserRoutes({base:[{a:"peer",edges:[["peer","legend","Issues","work","org/code/issues/7"]],groups:[]}],legends:[["legend"]],api});
    const [a,b]=reverse?["legend","visitor"]:["visitor","legend"];
    const result=await run({a,b,enabled:modes});
    assert.deepEqual(result.paths[b]?.map(s=>s.to.toLowerCase())??[],evidence==="reply"?["peer",b]:[]);
    assert.ok(calls.length<=6);
    assert.equal(calls.filter(p=>p==="/search/issues").length,2);
  }
});

test("A second project and a directed lookup from the opposite end can shorten a merge detour",async()=>{
  const chain=["remote","one","two","three","four","five","other"];
  const base=chain.slice(1).map((a,i)=>({a,groups:[],edges:[[chain[i],a,"Issues","work","org/repo/issues/"+(i+1)]]}));
  for (const reverse of [false,true]) for (const kind of ["valid","opposite","offline","short"]) {
    const reads=[];
    const api=createDiscovery({request:async url=>{
      const {pathname:p,searchParams}=new URL(url);
      reads.push(p);
      if(p==="/search/issues"){
        const q=searchParams.get("q");
        if(q.startsWith("commenter:visitor"))return unavailableSearch();
        if(q.startsWith("commenter:other"))return json({items:[issue("bridge",1),issue("bridge",2)]});
        const pr=(project,n,merged)=>({user:human("visitor"),comments:4,html_url:"https://github.com/"+project+"/pull/"+n,pull_request:{merged_at:merged?"today":null}});
        return json({items:[pr("team/app",1,true),pr("team/app",2,true),pr("peer/game",3,false)]});
      }
      if(p==="/users/other/"+(reverse?"followers":"following"))return json([human("decoy"),human("bridge")]);
      if(p==="/users/bridge/"+(reverse?"followers":"following")){
        if(kind==="offline")throw Error("offline");
        return json(kind==="opposite"?[]:[human("peer")]);
      }
      if(p.includes("/issues/")) {
        const first=p.includes("team/app");
        const path=first?"team/app/pull/1":"peer/game/pull/3";
        return json([{user:human(first?(kind==="short"?"other":"remote"):"peer"),id:5,
          html_url:"https://github.com/"+path+"#issuecomment-5",issue_url:url.split("/comments")[0]}]);
      }
      return json([]);
    }});
    const [a,b]=reverse?["other","visitor"]:["visitor","other"];
    const result=await browserRoutes({base,legends:[],api})({a,b,enabled:modes});
    assert.equal(result.paths[b].length,kind==="valid"?3:kind==="short"?1:7);
    if(kind==="valid"){
      const expected=reverse?["bridge","peer","visitor"]:["peer","bridge","other"];
      assert.deepEqual(result.paths[b].map(e=>e.to),expected);
      const before=reads.length;
      const warm=await browserRoutes({base,legends:[],api})({a,b,enabled:modes});
      assert.deepEqual(warm.paths[b].map(e=>e.to),expected);
      assert.equal(reads.length,before);
    }
    assert.ok(reads.length<=(kind==="short"?8:10));
    assert.ok(!reads.includes("/repos/team/app/issues/2/comments"));
  }
});

test("Two unfamiliar endpoints extend directed follow pages within the fallback budget",async()=>{
  for(const reverse of [false,true]){
    const calls=[];
    const api=createDiscovery({request:async url=>{
      const {pathname:p}=new URL(url);
      calls.push(p);
      if(p==="/search/issues")return json({items:[]});
      if(p==="/users/start/followers")return json([human("left")]);
      if(p==="/users/end/following")return json([human("right")]);
      if(p==="/users/left/"+(reverse?"following":"followers"))return json([human("middle")]);
      if(p==="/users/right/following")return json([human("middle")]);
      return json([]);
    }});
    const run=browserRoutes({base:[],legends:[],api});
    const result=await run({a:"start",b:"end",enabled:modes});
    assert.deepEqual(result.paths.end?.map(e=>e.to)??[],reverse?[]:["left","middle","right","end"]);
    assert.ok(calls.length<=11);
    assert.ok(!calls.includes("/users/left/following"));
  }
});

test("A long path can use a directed shortcut without shared work and survives a failed probe",async()=>{
  const chain=["left","one","two","three","right"];
  const base=chain.slice(1).map((a,i)=>({a,groups:[],edges:[[chain[i],a,"Issues","work","org/project/issues/"+(i+1)]]}));
  for(const offline of [false,true]){
    let probes=0;
    const api={
      social:async id=>({edges:[id==="start"?["start","left","Social"]:["right","end","Social"]],groups:[]}),
      comments:async()=>[],
      boundary:async(id,start)=>{
        probes++;
        if(offline)throw Error("offline");
        return start && id==="left"?[["left","right","Social"]]:[];
      }
    };
    const run=browserRoutes({base,legends:[],api});
    const r=await run({a:"start",b:"end",enabled:["Social","Issues"]});
    assert.equal(r.paths.end.length,offline?6:3);
    assert.equal(probes,1);
  }
});

test("a cached empty legend search can pick up a newly cached file without GitHub",async()=>{
  const entries=[];
  let calls=0;
  const api=createDiscovery({cache:{get:async()=>undefined,set:async()=>{},workEntries:async()=>entries},request:async()=>{
    calls++;return Response.json([]);
  }});
  const group=["Files","project/source/main.c","project/source/pull/1/files"];
  const run=browserRoutes({base:[{a:"legend",edges:[],groups:[group]}],legends:[["legend"]],api});
  const query={a:"visitor",b:"legend",enabled:["Files"]};
  assert.equal((await run(query)).paths.legend,null);
  const before=calls;
  assert.equal((await run(query)).replayedMiss,true);
  entries.push(["code2/visitor",{until:Date.now()+7*3600000,value:{a:"visitor",edges:[],groups:[group]}}]);
  assert.equal((await run(query)).paths.legend[0].m,"Files");
  assert.equal(calls,before);
});

test("a missing featured pair still checks cached public evidence",async()=>{
  const run=browserRoutes({base:[],legends:[["first"],["second"]],api:{
    cachedWork:async()=>[{a:"first",edges:[["first","second","Reviews","Merged project/repo/pull/1","project/repo/pull/1"]],groups:[]}]
  }});
  const result=await run({a:"first",b:"second",enabled:["Reviews"]});
  assert.equal(result.paths.second.length,1);
});
