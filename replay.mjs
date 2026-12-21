import { unpackGraph } from "./public/archive.js";
// Offline benchmark. Read a public GH Archive hour on stdin and print aggregates only.
import fs from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createInterface } from "node:readline";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { createDiscovery, validLogin } from "./public/discovery.js";
import { browserRoutes } from "./public/routes.js";
import { modes } from "./public/graph.js";

const full = process.env.REPLAY_FULL === "1";
const limit = Number(process.env.REPLAY_LIMIT ?? (full ? 2000 : 100));
assert.ok(Number.isSafeInteger(limit) && limit > 0, "REPLAY_LIMIT must be a positive integer");
// Only import a trusted local checkout explicitly supplied by the operator.
const control = process.env.REPLAY_CONTROL;
const loadControl = file => import(pathToFileURL(join(control,file)));
const discovery = control ? (await loadControl("discovery.js")).createDiscovery : createDiscovery;
const routes = control ? (await loadControl("routes.js")).browserRoutes : browserRoutes;

const { profiles, legends } = unpackGraph(JSON.parse(fs.readFileSync("dist/site/graph.json")));
const base = profiles.filter(p => !p.offline && !p.sharedHop);
assert.ok(base.length, "Build with a public snapshot first");
const lower = id => id.toLowerCase();
const known = new Set(legends.map(([id]) => lower(id)));
const incoming = new Map(), groups = new Map(), memberships = new Map();
function add(map, name, value) {
  if (!map.has(name)) map.set(name, new Set());
  map.get(name).add(value);
}
function edge(a,b,directed = false) {
  if (!validLogin(a) || !validLogin(b)) return;
  add(incoming,lower(b),lower(a));
  if (!directed) add(incoming,lower(a),lower(b));
}
function include(profiles) {
  for (const p of profiles) {
    known.add(lower(p.a));
    for (const [a,b,mode] of p.edges) {
      known.add(lower(a));
      known.add(lower(b));
      if (modes.includes(mode)) edge(a,b,mode === "Social");
    }
    if (!validLogin(p.a)) continue;
    for (const [mode,name] of p.groups) {
      if (mode !== "Files" && mode !== "Orgs") continue;
      const group = mode === "Files" ? "file/" + name : "org/" + lower(name);
      add(groups,group,lower(p.a));
      add(memberships,lower(p.a),group);
    }
  }
}
include(base);
const indexedIncoming = new Map([...incoming].map(([id,set]) => [id,new Set(set)]));
const archivePairs = new Set();
const threads = new Map(), work = new Map();
const skip = new Set((process.env.SKIP_OWNERS ?? "").toLowerCase().split(","));
const human = user => user?.type === "User" && validLogin(user.login);
let malformed = 0;
for await (const line of createInterface({input: process.stdin})) {
  if (!line.includes("IssueCommentEvent") && !line.includes("PullRequestEvent")) continue;
  let event;
  try { event = JSON.parse(line); } catch { malformed++; continue; }
  const {type, payload:p, repo, public:visible} = event;
  if (!visible || !p || !repo?.name || skip.has(lower(repo.name.split("/")[0]))) continue;
  const comment = type === "IssueCommentEvent" && p.action === "created";
  const item = comment ? p.issue : p.pull_request;
  if (!comment && !(type === "PullRequestEvent" && p.action === "closed" && item?.merged)) continue;
  const writer = comment ? p.comment?.user : item.merged_by;
  if (!human(item?.user) || !human(writer) || item.user.login === writer.login) continue;
  const owner = item.user.login, url = item.html_url;
  if (full) {
    const kind = !comment || item.pull_request ? "pull" : "issues";
    if (writer.id === item.user.id || writer.id !== event.actor?.id ||
        writer.login !== event.actor?.login ||
        url !== `https://github.com/${repo.name}/${kind}/${item.number}` ||
        (comment && p.comment.html_url !== url+"#issuecomment-"+p.comment.id)) continue;
  }
  const t = threads.get(url) ?? {owner,url,count:0,replies:[]};
  if (t.owner !== owner) continue;
  t.count = Math.max(t.count,item.comments ?? 0);
  if (comment) t.replies.push([writer.login,p.comment.id]);
  else t.merger = writer.login;
  threads.set(url,t);
  for (const name of [owner,writer.login]) add(work,name,t);
  archivePairs.add(lower(owner)+"/"+lower(writer.login));
  archivePairs.add(lower(writer.login)+"/"+lower(owner));
  edge(owner,writer.login);
}

// Independent reverse BFS. Only the reference sees every held-out edge at once.
function reverseBFS() {
  const next = new Map();
  const distance = new Map([["torvalds",0]]);
  const queue = ["torvalds"], expanded = new Set();
  for (const node of queue) {
    function visit(parent) {
      if (distance.has(parent)) return;
      distance.set(parent,distance.get(node)+1);
      next.set(parent, node);
      queue.push(parent);
    }
    for (const parent of incoming.get(node) ?? []) visit(parent);
    for (const group of memberships.get(node) ?? []) {
      if (expanded.has(group)) continue;
      expanded.add(group);
      for (const parent of groups.get(group)) visit(parent);
    }
  }

  return {distance,next};
}
const {distance,next} = reverseBFS();

// Count evidence gaps on the cheapest path, even when a longer route
// needs fewer new links. Indexed edges and shared groups cost zero.
function gapsToTarget() {
  const cost = new Map([["torvalds",0]]), queue = ["torvalds"];
  const groupCost = new Map();
  for (const id of queue) {
    const here = cost.get(id);
    function relax(parent, n) {
      if ((cost.get(parent) ?? Infinity) <= n) return;
      cost.set(parent,n);
      queue.push(parent);
    }
    for (const parent of incoming.get(id) ?? [])
      relax(parent,here + (indexedIncoming.get(id)?.has(parent) ? 0 : 1));
    for (const group of memberships.get(id) ?? []) {
      if ((groupCost.get(group) ?? Infinity) <= here) continue;
      groupCost.set(group,here);
      for (const parent of groups.get(group)) relax(parent,here);
    }
  }
  return cost;
}
const gaps = gapsToTarget(), byGaps = {};

const user = login => ({login,type:"User"});
function summary(t) {
  return {user:user(t.owner),html_url:t.url,comments:full ? Math.max(t.count,t.replies.length) : t.count,
    pull_request:t.merger ? {merged_at:"archived"} : undefined};
}
// Only full replays expose recorded merges through the events endpoint.
const mergedBy = new Map();
if (full) {
  for (const t of threads.values()) if (t.merger) add(mergedBy,t.merger,t);
}
function replay(url) {
  const {pathname,searchParams} = new URL(url);
  if (full && pathname.endsWith("/events/public")) {
    const id = pathname.split("/")[2];
    return Response.json([...(mergedBy.get(id) ?? [])].slice(0,100).map(t => ({
      type:"PullRequestEvent", public:true, actor:user(id),
      repo:{name:t.url.split("/").slice(3,5).join("/")},
      payload:{action:"closed",number:Number(t.url.split("/").at(-1))}
    })));
  }
  if (pathname.startsWith("/users/")) return Response.json([]);
  if (pathname === "/search/issues") {
    const [,mode,id] = /^(author|commenter):([\w-]+)/.exec(searchParams.get("q"));
    const both = searchParams.get("advanced_search") === "true" &&
      searchParams.get("q") === "commenter:"+id+" OR author:"+id;
    const items = [...work.get(id) ?? []].filter(t =>
      ((both || mode === "author") && t.owner === id) ||
      (mode === "commenter" && t.replies.some(([name]) => name === id)));
    if (searchParams.get("sort") === "comments") items.sort((a,b) => b.count-a.count);
    return Response.json({items:items.slice(0,100).map(summary)});
  }
  const [,project,number] = /^\/repos\/([^/]+\/[^/]+)\/(?:pulls|issues)\/(\d+)/.exec(pathname);
  const t = threads.get("https://github.com/"+project+"/pull/"+number)
    ?? threads.get("https://github.com/"+project+"/issues/"+number);
  if (!pathname.endsWith("/comments")) return Response.json({
    ...summary(t),merged:!!t.merger,merged_at:"archived",merged_by:user(t.merger),base:{repo:{private:false}}
  });
  return Response.json(t.replies.slice(0,100).map(([login,id]) => ({
    user:user(login),id,issue_url:url.split("/comments")[0],html_url:t.url+"#issuecomment-"+id
  })));
}
async function measure(a, baseline, graph = base, reference = distance) {
  let calls = 0;
  const api = (baseline ? discovery : createDiscovery)({request:url => { calls++; return replay(url); }});
  if (baseline && !control) {
    const sample = api.commentSample;
    api.commentSample = (id,sort) => sample(id,sort,false);
  }
  const run = (baseline ? routes : browserRoutes)({base:graph,legends,api});
  const result = await run({a,b:"torvalds",enabled:modes});
  assert.ok(!result.partial && calls <= (full ? 8 : 7));
  const path = result.paths.torvalds ?? [];
  for (const step of path) {
    const from = lower(step.from), to = lower(step.to);
    assert.ok(incoming.get(to)?.has(from) ||
      [...memberships.get(from) ?? []].some(group => groups.get(group).has(to)));
  }
  if (path.length) assert.ok(path.length >= reference.get(lower(a)));
  return {hops:path.length,calls};
}
const hash = name => createHash("sha256").update(name).digest("hex");
const excluded = new Set(process.env.EXCLUDE_SAMPLE
  ? fs.readFileSync(process.env.EXCLUDE_SAMPLE,"utf8").split("\n") : []);
const eligible = [...work].filter(([name,items]) => (full || items.size <= 2) && !known.has(lower(name)) && !excluded.has(hash(lower(name))));
const reachable = eligible.map(([name]) => name).filter(name => distance.has(lower(name)));
const sample = reachable.sort((a,b) => hash(a).localeCompare(hash(b))).slice(0,limit);
assert.ok(sample.length,"No reachable accounts in archive");
if (process.env.SAMPLE_OUT) {
  // Optional local overlap check. These hashes are linkable, not anonymous.
  fs.writeFileSync(process.env.SAMPLE_OUT,sample.map(n=>hash(lower(n))).join("\n")+"\n",
    {flag:"wx",mode:0o600});
}
// Select the cohort first. Both implementations must see the same build
// and optional saved feed, including endpoints the archive already covers.
const packaged = process.env.REPLAY_PACKAGED === "1";
let measuredBase = base, expected = distance, referenceNext = next;
if (packaged) {
  assert.ok(!process.env.REPLAY_PRELOAD && !process.env.REPLAY_PRIOR_GRAPH,
    "Compare packaged routing separately from index changes");
  const feed = process.env.REPLAY_FEED ? JSON.parse(fs.readFileSync(process.env.REPLAY_FEED)) : [];
  measuredBase = (feed.some(p=>p.sharedHop) ? profiles.filter(p=>!p.sharedHop) : profiles).concat(feed);
  include(measuredBase);
  ({distance:expected,next:referenceNext}=reverseBFS());
}
const results = new Map();
const missed = {}, afterMissed = {};
const totals = {malformed,eligible:eligible.length,reachable:reachable.length,sampled:sample.length,
  before:0,after:0,moreCalls:0,lost:0,gained:0,shorter:0,longer:0,beforeShortest:0,shortest:0,beforeCalls:0,afterCalls:0,maxCalls:0};
for (const name of sample) {
  const prev = await measure(name,true,measuredBase,expected);
  const now = await measure(name,false,measuredBase,expected);
  if (prev.hops && now.hops && now.hops < prev.hops) totals.shorter++;
  if (prev.hops && now.hops > prev.hops) totals.longer++;
  if (!prev.hops || !now.hops) {
    let id=lower(name), depth=0;
    while (referenceNext.has(id)) {
      const to = referenceNext.get(id);
      if (!incoming.get(to)?.has(id) || !archivePairs.has(id+"/"+to)) break;
      depth++;
      id=to;
    }
    if (!prev.hops) missed[depth]=(missed[depth]??0)+1;
    if (!now.hops) afterMissed[depth]=(afterMissed[depth]??0)+1;
  }
  const row = byGaps[gaps.get(lower(name))] ??= {total:0,before:0,after:0};
  row.total++;
  if (prev.hops) row.before++;
  if (now.hops) row.after++;
  results.set(name,now);
  if (now.calls > prev.calls) totals.moreCalls++;
  if (prev.hops) totals.before++;
  if (now.hops) totals.after++;
  if (prev.hops && !now.hops) totals.lost++;
  if (!prev.hops && now.hops) totals.gained++;
  if (prev.hops === expected.get(lower(name))) totals.beforeShortest++;
  if (now.hops === expected.get(lower(name))) totals.shortest++;
  totals.beforeCalls += prev.calls;
  totals.afterCalls += now.calls;
  totals.maxCalls = Math.max(totals.maxCalls,now.calls);
}
console.log({...totals,byGaps,missedByArchiveDepth:missed,afterMissedByArchiveDepth:afterMissed});
// Compare packaged layers on one fixed cohort. Supply the graph built
// before the import and use a different period for the replay stream.
if (process.env.REPLAY_PRIOR_GRAPH) {
  const prior = unpackGraph(JSON.parse(fs.readFileSync(process.env.REPLAY_PRIOR_GRAPH)));
  const shared = process.env.REPLAY_FEED ? JSON.parse(fs.readFileSync(process.env.REPLAY_FEED)) : [];
  const layer = rows => rows.filter(p=>p.offline || p.sharedHop).concat(shared);
  const first = layer(prior.profiles), second = layer(profiles);
  assert.deepEqual(prior.profiles.filter(p=>!p.offline && !p.sharedHop),base);
  assert.deepEqual(prior.legends,legends);
  assert.ok(second.length>=first.length);
  assert.deepEqual(second.slice(0,first.length-shared.length),first.slice(0,first.length-shared.length));
  include(first);
  const oldGraph=base.concat(first), oldDistance=reverseBFS().distance;
  const previous=new Map();
  for (const name of sample) previous.set(name,await measure(name,false,oldGraph,oldDistance));
  include(second);
  const newGraph=base.concat(second), newDistance=reverseBFS().distance;
  const stats={before:0,after:0,gained:0,lost:0,shorter:0,longer:0,beforeCalls:0,afterCalls:0,moreCalls:0};
  // include(second) has added all packaged accounts and the shared feed.
  // Held-out archive participants alone are never added to known.
  const originalOrgs = new Set();
  for (const profile of prior.profiles) for (const edge of profile.edges) {
    const path = edge[4];
    if (path && /\/(issues|pull)\//.test(path)) originalOrgs.add(lower(path.split("/")[0]));
  }
  const subset = () => ({sampled:0,before:0,after:0,beforeCalls:0,afterCalls:0});
  const unseen=subset(), newOrgs=subset();
  function count(row,prev,now) {
    row.sampled++;
    if (prev.hops) row.before++;
    if (now.hops) row.after++;
    row.beforeCalls+=prev.calls;
    row.afterCalls+=now.calls;
  }
  for (const name of sample) {
    const prev=previous.get(name), now=await measure(name,false,newGraph,newDistance);
    if (!known.has(lower(name))) count(unseen,prev,now);
    if ([...work.get(name)].every(t=>!originalOrgs.has(lower(t.url.split("/")[3]))))
      count(newOrgs,prev,now);
    if (prev.hops) stats.before++;
    if (now.hops) stats.after++;
    if (!prev.hops && now.hops) stats.gained++;
    if (prev.hops && !now.hops) stats.lost++;
    if (prev.hops && now.hops>prev.hops) stats.longer++;
    if (now.hops && now.hops<prev.hops) stats.shorter++;
    stats.beforeCalls+=prev.calls;
    stats.afterCalls+=now.calls;
    if (now.calls>prev.calls) stats.moreCalls++;
  }
  console.log({packaged:stats,unseen,newOrgs});
} else if (!packaged && process.env.REPLAY_FEED) {
  const feed = JSON.parse(fs.readFileSync(process.env.REPLAY_FEED));
  include(feed);
  const graph = base.concat(feed), reference=reverseBFS().distance;
  const stats = {withFeed:0,calls:0,gained:0,lost:0,moreCalls:0};
  for (const name of sample) {
    const result = await measure(name,false,graph,reference);
    const prior = results.get(name);
    if (result.hops) stats.withFeed++;
    if (result.hops && !prior.hops) stats.gained++;
    if (!result.hops && prior.hops) stats.lost++;
    if (result.calls > prior.calls) stats.moreCalls++;
    stats.calls+=result.calls;
  }
  console.log(stats);
}
// Simulate prior coverage from the same archive without preloading any
// thread containing a test endpoint. This estimates potential, not D1 yield.
function preload(heldOut, passes = 2) {
  const edges = [];
  for (const t of threads.values()) {
    if ([t.owner,t.merger,...t.replies.map(([id]) => id)].some(id => id && heldOut.has(lower(id)))) continue;
    const path = t.url.slice("https://github.com/".length);
    for (const [writer,id] of t.replies) {
      edges.push([t.owner,writer,path.includes("/pull/")?"PRs":"Issues","Commented on "+path,path+"#issuecomment-"+id]);
    }
    if (t.merger) edges.push([t.owner,t.merger,"Reviews","Merged "+path,path]);
  }
  const reached = new Set(known), selected = [];
  for (let i=0;i<passes;i++) {
    const next = new Set();
    for (const edge of edges) {
      const a = lower(edge[0]), b = lower(edge[1]);
      if (reached.has(a) === reached.has(b)) continue;
      selected.push(edge);
      next.add(a);
      next.add(b);
    }
    for (const id of next) reached.add(id);
  }
  return selected;
}
if (process.env.REPLAY_PRELOAD === "1") {
  assert.ok(full && !process.env.REPLAY_FEED && !process.env.REPLAY_PRIOR_GRAPH,"Run preload separately in full mode");
  const stats = {links:[],found:0,shortest:0,gained:0,lost:0,calls:0,moreCalls:0};
  for (let fold = 0; fold < 6; fold++) {
    const subjects = sample.filter((_,i) => i % 6 === fold);
    if (!subjects.length) continue;
    const edges = preload(new Set(subjects.map(lower)));
    stats.links.push(edges.length);
    const graph = base.concat([{a:"torvalds",groups:[],edges}]);
    for (const name of subjects) {
      const now = await measure(name,false,graph), prior = results.get(name);
      if (now.hops) stats.found++;
      if (now.hops === distance.get(lower(name))) stats.shortest++;
      if (now.hops && !prior.hops) stats.gained++;
      if (!now.hops && prior.hops) stats.lost++;
      if (now.calls > prior.calls) stats.moreCalls++;
      stats.calls += now.calls;
    }
  }
  console.log({preload:stats});
}
