// Offline benchmark. Read a public GH Archive hour on stdin and print aggregates only.
import fs from "node:fs";
import { createInterface } from "node:readline";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { createDiscovery, validLogin } from "./public/discovery.js";
import { browserRoutes } from "./public/routes.js";
import { modes } from "./public/graph.js";

const { profiles, legends } = JSON.parse(fs.readFileSync("dist/site/graph.json"));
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
  if (!visible || !repo?.name || skip.has(lower(repo.name.split("/")[0]))) continue;
  const comment = type === "IssueCommentEvent" && p.action === "created";
  const item = comment ? p.issue : p.pull_request;
  if (!comment && !(type === "PullRequestEvent" && p.action === "closed" && item?.merged)) continue;
  const writer = comment ? p.comment.user : item.merged_by;
  if (!human(item?.user) || !human(writer) || item.user.login === writer.login) continue;
  const owner = item.user.login, url = item.html_url;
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

const user = login => ({login,type:"User"});
function summary(t) {
  return {user:user(t.owner),html_url:t.url,comments:t.count,
    pull_request:t.merger ? {merged_at:"archived"} : undefined};
}
// Replay only discussion and merge records in this hour. No invented followers,
// organization memberships, recent events, or cached results from other users.
function replay(url) {
  const {pathname,searchParams} = new URL(url);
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
  const api = createDiscovery({request:url => { calls++; return replay(url); }});
  if (baseline) {
    const sample = api.commentSample;
    api.commentSample = (id,sort) => sample(id,sort,false);
  }
  const run = browserRoutes({base:graph,legends,api});
  const result = await run({a,b:"torvalds",enabled:modes});
  assert.ok(!result.partial && calls <= 7);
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
const eligible = [...work].filter(([name,items]) => items.size <= 2 && !known.has(lower(name)) && !excluded.has(hash(lower(name))));
const reachable = eligible.map(([name]) => name).filter(name => distance.has(lower(name)));
const sample = reachable.sort((a,b) => hash(a).localeCompare(hash(b))).slice(0,100);
assert.ok(sample.length,"No reachable accounts in archive");
if (process.env.SAMPLE_OUT) {
  // Optional local overlap check. These hashes are linkable, not anonymous.
  fs.writeFileSync(process.env.SAMPLE_OUT,sample.map(n=>hash(lower(n))).join("\n")+"\n",
    {flag:"wx",mode:0o600});
}
const results = new Map();
const missed = {};
const totals = {malformed,eligible:eligible.length,reachable:reachable.length,sampled:sample.length,
  before:0,after:0,moreCalls:0,lost:0,shortest:0,beforeCalls:0,afterCalls:0,maxCalls:0};
for (const name of sample) {
  const prev = await measure(name,true), now = await measure(name,false);
  if (!prev.hops) {
    let id=lower(name), depth=0;
    while (next.has(id)) {
      const to = next.get(id);
      if (!incoming.get(to)?.has(id) || !archivePairs.has(id+"/"+to)) break;
      depth++;
      id=to;
    }
    missed[depth]=(missed[depth]??0)+1;
  }
  results.set(name,now);
  if (now.calls > prev.calls) totals.moreCalls++;
  if (prev.hops) totals.before++;
  if (now.hops) totals.after++;
  if (prev.hops && !now.hops) totals.lost++;
  if (now.hops === distance.get(lower(name))) totals.shortest++;
  totals.beforeCalls += prev.calls;
  totals.afterCalls += now.calls;
  totals.maxCalls = Math.max(totals.maxCalls,now.calls);
}
console.log({...totals,missedByArchiveDepth:missed});
if (process.env.REPLAY_FEED) {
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
