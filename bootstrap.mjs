// Offline build only. Never accept event streams from visitors.
import { createInterface } from "node:readline";
import { verifiedDiscussions, verifiedThread } from "./server/growth.mjs";
import { reachIndex } from "./server/reach.mjs";

const lower = id => id.toLowerCase();
const positive = id => Number.isSafeInteger(id) && id > 0;

export function archiveEvidence(event) {
  const {type,actor,org,repo,payload,created_at:date} = event ?? {};
  if (event?.public !== true || !positive(repo?.id) || !positive(org?.id) ||
      !/^[a-z0-9-]{1,39}\/[\w.-]{1,100}$/i.test(repo.name) ||
      typeof org.login !== "string" || lower(org.login) !== lower(repo.name.split("/")[0]) ||
      !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(date) || !Number.isFinite(Date.parse(date)) ||
      typeof actor?.login !== "string") return;
  const source = date.slice(0,13);
  let link;
  if (type === "IssueCommentEvent") {
    const {issue,comment} = payload ?? {};
    if (!positive(issue?.id) || !positive(issue.number) || !positive(comment?.id) ||
        comment.performed_via_github_app) return;
    [link] = verifiedDiscussions(lower(org.login),[event]);
  } else if (type === "PullRequestEvent" && payload?.action === "closed") {
    const pr = payload.pull_request;
    if (!positive(pr?.number) || pr.merged_by?.id !== actor.id ||
        pr.merged_by?.login !== actor.login || pr.base?.repo?.id !== repo.id ||
        typeof pr.base.repo.full_name !== "string" || typeof pr.html_url !== "string" ||
        !Number.isFinite(Date.parse(pr.merged_at))) return;
    [link] = verifiedThread(lower(repo.name)+"/pull/"+pr.number,pr,[]);
  }
  if (!link) return;
  const {owner,writer,mode,path,ids} = link;
  const merge = mode === "Reviews";
  const edge = [owner,writer,mode,(merge?"Merged ":"Commented on ")+path,
    merge ? path : path+"#issuecomment-"+ids.at(-1)];
  return {edge,source,ids:ids.slice(0,2)};
}

// Retain one artifact per pair, preferring merges and then newer evidence.
// Drop handles associated with conflicting numeric IDs in the input.
export async function bootstrap(profiles,legends,input,{
  budget=240000, encode=profile=>profile, identities=new Map(), communities=false
}={}) {
  const candidates = new Map();
  let skipped=0;
  for await (const line of createInterface({input})) {
    if (!line.includes('"IssueCommentEvent"') && !line.includes('"PullRequestEvent"')) continue;
    let event;
    try { event=JSON.parse(line); } catch {
      if (++skipped>25) throw Error("Too many malformed archive records");
      continue;
    }
    const item = archiveEvidence(event);
    if (!item) continue;
    const pair = item.edge.slice(0,2).map(lower);
    for (const [i,name] of pair.entries()) {
      const old = identities.get(name);
      identities.set(name,old === undefined || old === item.ids[i] ? item.ids[i] : 0);
    }
    const key = pair.sort().join("/");
    const previous = candidates.get(key);
    const rank = e => Number(e.edge[2] === "Reviews")+e.source+e.edge[4];
    if (!previous || rank(item) > rank(previous)) candidates.set(key,item);
    if (candidates.size > 100000) throw Error("Use a smaller batch of GH Archive hours");
  }
  if (skipped) console.warn("Skipped malformed archive records",skipped);
  const index = reachIndex(profiles,legends);
  const roots = new Map();
  for (const [key,stats] of Object.entries(index))
    if (key.startsWith("user/") && stats[2]) roots.set(key.slice(5),stats[2]);
  for (const [id] of legends) if (!roots.has(lower(id)))
    roots.set(lower(id),lower(id) === "torvalds" ? 1 : 2);

  const rows = [], degree = new Map();
  for (const [key,item] of candidates) {
    const [a,b] = key.split("/");
    if (!identities.get(a) || !identities.get(b)) continue;
    rows.push({key,a,b,item});
    for (const id of [a,b]) degree.set(id,(degree.get(id) ?? 0)+1);
  }
  // Only count public artifacts. The project owner is a ranking signal,
  // never an edge or an assumption of organization membership.
  const coverage = new Map();
  function record(edge) {
    const org = edge[4]?.match(/^([\w-]+)\/[\w.-]+\/(?:pull|issues)\/\d+/)?.[1];
    if (org) coverage.set(lower(org),(coverage.get(lower(org)) ?? 0)+1);
  }
  if (communities) for (const profile of profiles) for (const edge of profile.edges) record(edge);
  const result = [];
  let remaining = budget-1;
  for (let wave=0;wave<2;wave++) {
    const leads = [];
    for (const {key,a,b,item} of rows) {
      if (roots.has(a) === roots.has(b)) continue;
      const [known,fresh] = roots.has(a) ? [a,b] : [b,a];
      leads.push({key,item,fresh,tag:roots.get(known),degree:degree.get(fresh)});
    }
    // One rooted link per newly reached account. Leave space for a second wave.
    leads.sort((x,y)=>x.tag-y.tag || y.degree-x.degree ||
      Number(y.item.edge[2]==="Reviews")-Number(x.item.edge[2]==="Reviews") ||
      (x.key < y.key ? -1 : 1));
    if (communities) {
      // Keep the best collaborator first inside each organization, then
      // interleave organizations by existing coverage. Stable sort preserves
      // the original degree, merge and pair ordering at equal priority.
      const positions = new Map(coverage);
      for (const lead of leads) {
        const org = lower(lead.item.edge[4].split("/")[0]);
        lead.position = positions.get(org) ?? 0;
        positions.set(org,lead.position+1);
      }
      leads.sort((x,y)=>x.tag-y.tag || x.position-y.position);
    }
    for (const {fresh,tag,item} of leads) {
      if (roots.has(fresh)) continue;
      const profile = {a:item.edge[1],offline:item.source,groups:[],edges:[item.edge]};
      const size = Buffer.byteLength(JSON.stringify(encode(profile)))+1;
      if (remaining-size < (wave===0 ? Math.floor(budget/4) : 0)) break;
      if (communities) record(item.edge);
      roots.set(fresh,tag);
      remaining-=size;
      result.push(profile);
    }
  }
  return result;
}
