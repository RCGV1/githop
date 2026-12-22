// Offline build only. Never accept event streams from visitors.
import { createInterface } from "node:readline";
import { verifiedDiscussions, verifiedThread } from "./server/growth.mjs";
import {validLogin} from "./public/discovery.js";
import { reachIndex } from "./server/reach.mjs";

const lower = id => id.toLowerCase();
const positive = id => Number.isSafeInteger(id) && id > 0;

export function archiveEvidence(event) {
  const {type,actor,org,repo,payload,created_at:date} = event ?? {};
  if (event?.public !== true || !positive(repo?.id) ||
      !/^[a-z0-9-]{1,39}\/[\w.-]{1,100}$/i.test(repo.name) ||
      /^\.+$/.test(repo.name.split("/")[1]) ||
      !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(date) || !Number.isFinite(Date.parse(date)) ||
      !validLogin(actor?.login) || !positive(actor.id)) return;
  const source = date.slice(0,13);
  const ownerName=lower(repo.name.split("/")[0]);
  if (org && (!positive(org.id) || typeof org.login!=="string" || lower(org.login)!==ownerName)) return;
  if (type==="PullRequestReviewEvent") {
    const pr=payload?.pull_request, review=payload?.review;
    if (payload?.action!=="created" || !positive(pr?.id) || !positive(pr.number) ||
        !positive(review?.id) || !["approved","changes_requested","commented"].includes(review.state) ||
        !Number.isFinite(Date.parse(review.submitted_at)) || review.performed_via_github_app ||
        pr.base?.repo?.private!==false || pr.base.repo.id!==repo.id || pr.base.repo.full_name!==repo.name ||
        review.user?.id!==actor.id || review.user.login!==actor.login ||
        ![pr.user,review.user].every(u=>u?.type==="User" && positive(u.id) && validLogin(u.login)) ||
        pr.user.id===actor.id || lower(pr.user.login)===lower(actor.login)) return;
    const path=repo.name+"/pull/"+pr.number, url=path+"#pullrequestreview-"+review.id;
    if (pr.html_url!=="https://github.com/"+path || review.html_url!=="https://github.com/"+url ||
        review.pull_request_url!=="https://api.github.com/repos/"+repo.name+"/pulls/"+pr.number) return;
    return {source,ids:[pr.user.id,actor.id],edge:[pr.user.login,actor.login,"Reviews","Reviewed "+path,url]};
  }
  let link;
  if (type === "IssueCommentEvent") {
    const {issue,comment} = payload ?? {};
    if (!positive(issue?.id) || !positive(issue.number) || !positive(comment?.id) ||
        comment.performed_via_github_app) return;
    if (org) [link] = verifiedDiscussions(ownerName,[event]);
    else {
      // Personal repositories have no organization object. Verify the
      // artifact directly without inferring a link to its repository owner.
      if (payload.action!=="created" || comment.user?.id!==actor.id || comment.user.login!==actor.login ||
          ![issue.user,comment.user].every(u=>u?.type==="User" && positive(u.id) && validLogin(u.login)) ||
          issue.user.id===actor.id || lower(issue.user.login)===lower(actor.login)) return;
      const kind=issue.pull_request?"pull":"issues",path=repo.name+"/"+kind+"/"+issue.number;
      if (issue.html_url!=="https://github.com/"+path || comment.html_url!==issue.html_url+"#issuecomment-"+comment.id ||
          comment.issue_url!=="https://api.github.com/repos/"+repo.name+"/issues/"+issue.number) return;
      link={owner:issue.user.login,writer:actor.login,mode:issue.pull_request?"PRs":"Issues",
        path,ids:[issue.user.id,actor.id,comment.id]};
    }
  } else if (type === "PullRequestEvent" && payload?.action === "closed") {
    const pr = payload.pull_request;
    if (!positive(pr?.number) || !positive(pr.id) || !positive(pr.user?.id) || !validLogin(pr.user.login) ||
        !validLogin(pr.merged_by?.login) || pr.merged_by?.id !== actor.id ||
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

// Retain one artifact per pair, preferring co-authorship, then reviews or merges.
// Drop handles associated with conflicting numeric IDs in the input.
export async function bootstrap(profiles,legends,input,{
  budget=240000, encode=profile=>profile, identities=new Map(), communities=false, history=false
}={}) {
  const candidates = new Map(), attestations=new Map();
  let skipped=0, records=0;
  for await (const line of createInterface({input})) {
    if (!/"(?:IssueComment|PullRequest|PullRequestReview|Push)Event"/.test(line)) continue;
    records++;
    let event;
    try { event=JSON.parse(line); } catch {
      if (++skipped>25+(history?Math.floor(records/5000):0)) throw Error("Too many malformed archive records");
      continue;
    }
    if (!history && (!event?.org || !["PullRequestEvent","IssueCommentEvent"].includes(event.type))) continue;
    const item = event?.type==="PushEvent" ? reciprocalCommit(event,attestations) : archiveEvidence(event);
    if (!item) continue;
    const pair = item.edge.slice(0,2).map(lower);
    for (const [i,name] of pair.entries()) {
      const old = identities.get(name);
      identities.set(name,old === undefined || old === item.ids[i] ? item.ids[i] : 0);
    }
    const key = pair.sort().join("/");
    const previous = candidates.get(key);
    const rank = e => (e.edge[2]==="Coauthors"?2:Number(e.edge[2] === "Reviews"))+e.source+e.edge[4];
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
  for (let wave=0;wave<(history?4:2);wave++) {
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

// Only match independent pushes by both people in the same repository.
// Plain names, arbitrary email addresses and one-sided trailers are ignored.
function reciprocalCommit(e,seen) {
  const {actor,repo,payload,created_at:date}=e;
  if (e.public!==true || !positive(repo?.id) || payload?.repository_id!==repo.id ||
      !/^[a-z0-9-]{1,39}\/[\w.-]{1,100}$/i.test(repo.name) || /^\.+$/.test(repo.name.split("/")[1]) ||
      !positive(actor?.id) || !validLogin(actor.login) || !Array.isArray(payload.commits) ||
      typeof date!=="string" || !Number.isFinite(Date.parse(date)) || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(date)) return;
  for (const c of payload.commits) {
    if (c?.distinct!==true || typeof c.author?.email!=="string" || !/^[a-f0-9]{40}$/.test(c.sha) || typeof c.message!=="string" ||
        c.url!=="https://api.github.com/repos/"+repo.name+"/commits/"+c.sha ||
        c.author.email.toLowerCase()!==actor.id+"+"+lower(actor.login)+"@users.noreply.github.com") continue;
    const trailer=c.message.trim().split(/\r?\n\r?\n/).at(-1);
    for (const [,id,name] of trailer.matchAll(/^Co-authored-by:[^<>\r\n]*<(\d+)\+([\w-]+)@users\.noreply\.github\.com>\s*$/gim)) {
      if (!positive(Number(id)) || !validLogin(name) || lower(name)===lower(actor.login) || Number(id)===actor.id) continue;
      const a=actor.id+"/"+lower(actor.login), b=id+"/"+lower(name), prefix=repo.id+"/"+repo.name+"/";
      const other=seen.get(prefix+b+"/"+a);
      if (other && other!==c.sha) {
        const path=repo.name+"/commit/"+c.sha;
        return {source:date.slice(0,13),ids:[actor.id,Number(id)],
          edge:[actor.login,name,"Coauthors","Co-authored "+path,path]};
      }
      if (seen.size<100000) seen.set(prefix+a+"/"+b,c.sha);
    }
  }
}
