import { unpackGraph } from "./public/archive.js";
// Offline only. Simulate a shared feed from an earlier, disjoint archive hour.
// Stream events, discard bodies, and keep just evidence near the packaged graph.
import { createInterface } from "node:readline";
import fs from "node:fs";
import { verifiedDiscussions } from "./server/growth.mjs";
import { validLogin } from "./public/discovery.js";

const {profiles} = unpackGraph(JSON.parse(fs.readFileSync("dist/site/graph.json")));
const lower = name => name.toLowerCase();
const skip = new Set((process.env.SKIP_OWNERS ?? "").toLowerCase().split(","));
const known = new Set();
for (const p of profiles) {
  if (p.offline || p.sharedHop) continue;
  known.add(lower(p.a));
  for (const [a,b] of p.edges) {
    known.add(lower(a));
    known.add(lower(b));
  }
}

const edges = new Map();
for await (const line of createInterface({input:process.stdin})) {
  if (!line.includes("IssueCommentEvent") && !line.includes("PullRequestEvent")) continue;
  let event;
  try { event = JSON.parse(line); } catch { continue; }
  const {type,org,repo,payload,actor} = event;
  if (!event.public || !org?.login || skip.has(lower(org.login))) continue;
  let edge;
  if (type === "IssueCommentEvent") {
    const [link] = verifiedDiscussions(lower(org.login),[event]);
    if (!link) continue;
    edge = [link.owner,link.writer,link.mode,"Commented on "+link.path,
      link.path+"#issuecomment-"+link.ids.at(-1)];
  } else if (type === "PullRequestEvent" && payload.action === "closed") {
    const pr = payload.pull_request;
    const merger = pr?.merged_by;
    if (!pr?.merged || !pr.merged_at || pr.base?.repo?.private !== false ||
        pr.base.repo.full_name !== repo?.name || !Number.isSafeInteger(pr.number) ||
        actor?.id !== merger?.id || actor?.login !== merger?.login ||
        merger?.type !== "User" || pr.user?.type !== "User" ||
        !validLogin(pr.user.login) || !validLogin(merger.login)) continue;
    const path = repo.name+"/pull/"+pr.number;
    if (pr.html_url !== "https://github.com/"+path) continue;
    edge = [pr.user.login,merger.login,"Reviews","Merged "+path,path];
  } else continue;
  if (lower(edge[0]) === lower(edge[1])) continue;
  edges.set([lower(edge[0]),lower(edge[1])].sort().join("/"),edge);
}

const feed = new Map();
for (let pass=0; pass<2; pass++) {
  const next = new Set();
  for (const [pair,e] of edges) {
    const [a,b] = pair.split("/");
    if (!known.has(a) && !known.has(b)) continue;
    edges.delete(pair);
    if (!feed.has(e[1])) feed.set(e[1],{a:e[1],learned:true,edges:[],groups:[]});
    feed.get(e[1]).edges.push(e);
    next.add(a);
    next.add(b);
  }
  for (const id of next) known.add(id);
}
process.stdout.write(JSON.stringify([...feed.values()]));
