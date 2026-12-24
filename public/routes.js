import { isGhost, excluded } from "./accounts.js";
import { search, modes } from "./graph.js";
import { validLogin, collaborators, ServiceError } from "./discovery.js";

const detourHops = 6;

function interleave(lists) {
  return Array.from({length:Math.max(0,...lists.map(list=>list.length))},
    (_,i)=>lists.map(list=>list[i])).flat();
}

// Look beyond the first collaborator's project when the next lead is
// a single conversation. A repo is only a way to choose which PR to verify.
function mergerCandidate(sample, id, first, second) {
  if (!sample?.authored?.length || !second) return;
  const worked = new Set(), checked = new Set(), merges = new Map();
  let nextCount = 0;
  for (const [owner,,,,path] of sample.edges) {
    const project = path.split("/").slice(0,2).join("/").toLowerCase();
    worked.add(project);
    if (owner.toLowerCase() === first.toLowerCase()) checked.add(project);
    if (owner.toLowerCase() === second.toLowerCase()) nextCount++;
  }
  if (nextCount !== 1) return;
  for (const t of sample.authored) {
    const project = t.project.toLowerCase();
    if (!t.merged || !worked.has(project) || checked.has(project) ||
        project.startsWith(id.toLowerCase()+"/")) continue;
    merges.set(project,(merges.get(project) ?? 0) + 1);
  }
  // Prefer a discussion on repeated work. API order breaks ties by recency.
  return sample.authored.filter(t => t.merged && merges.get(t.project.toLowerCase()) >= 2)
    .sort((a,b) => b.count-a.count)[0];
}

// Preserve the strongest contact. Among equally frequent runners-up,
// give a second repository owner a chance before revisiting the first.
export function variedContacts(edges, id) {
  const ranked = collaborators(edges,id);
  if (ranked.length < 3) return ranked;
  const projects = new Map(), work = new Map();
  for (const [a,b,mode,,url] of edges) {
    if (!["PRs","Issues","Reviews"].includes(mode) || !url) continue;
    const peer = a.toLowerCase() === id.toLowerCase() ? b : a;
    if (!projects.has(peer)) {
      projects.set(peer,new Set());
      work.set(peer,new Set());
    }
    projects.get(peer).add(url.split("/")[0].toLowerCase());
    work.get(peer).add(url);
  }
  const first = projects.get(ranked[0]), second = work.get(ranked[1]);
  if (!first || !second) return ranked;
  const at = ranked.findIndex((peer,i) => i > 0 && work.get(peer)?.size === second.size &&
    [...projects.get(peer)].some(org => !first.has(org)));
  if (at > 1) ranked.splice(1,0,...ranked.splice(at,1));
  return ranked;
}

// Rank directed follow neighbors by independent work with the endpoint.
// Only already verified edges can nominate a contact. Ties keep input order.
function shortcutContact(profiles,source,target,active) {
  let best;
  for (const {a,edges} of profiles) {
    const id=a.toLowerCase(), start=id===source;
    if (!start && id!==target) continue;
    const contacts=new Map();
    for (const [from,to,mode] of edges) {
      if (mode!=="Social" || (start?from:to).toLowerCase()!==id) continue;
      const peer=start?to:from, name=peer.toLowerCase();
      if (validLogin(peer) && name!==source && name!==target)
        contacts.set(name,{peer,start,work:new Set()});
    }
    for (const [from,to,mode,,path] of edges) {
      if (!path || !active.includes(mode) || !["PRs","Reviews","Issues"].includes(mode)) continue;
      const left=from.toLowerCase(), right=to.toLowerCase();
      if (left!==id && right!==id) continue;
      contacts.get(left===id?right:left)?.work.add(path.split("#")[0].toLowerCase());
    }
    for (const candidate of contacts.values())
      if (candidate.work.size>(best?.work.size??0)) best=candidate;
  }
  return best;
}

export function browserRoutes({ base, legends, api }) {
  const featured = new Map(legends.map(([id]) => [id.toLowerCase(), id]));
  const indexed = new Map();
  const workPairs = new Set(), knownFollows = new Set(), rosters = new Set();
  const indexedOrgs = new Set();
  // Track up to two distinct neighbors. Repeated comments with one
  // collaborator still leave only one way in or out of this account.
  const learned = new Set(), archive = new Set(), neighbor = new Map();
  function note(a,b){
    const k=a.toLowerCase(), other=b.toLowerCase();
    if(k===other)return;
    if(!neighbor.has(k))neighbor.set(k,other);
    else if(neighbor.get(k)!==other)neighbor.set(k,null);
  }
  const fromKey = (a,b) => a.toLowerCase()+"/"+b.toLowerCase();
  function pairKey(a,b) {
    const left=a.toLowerCase(), right=b.toLowerCase();
    return left < right ? left+"/"+right : right+"/"+left;
  }
  const covered = new Set(base.filter(p => p.sharedHop).map(p => p.a.toLowerCase()));
  for (const p of base) {
    indexed.set(p.a.toLowerCase(), p.a);
    if (p.learned || p.offline) covered.add(p.a.toLowerCase());
    for (const [mode, org] of p.groups) {
      if (mode !== "Orgs") continue;
      indexedOrgs.add(org.toLowerCase());
      if (p.learned) rosters.add(org.toLowerCase());
    }
    for (const [a, b, mode] of p.edges) {
      note(a,b); note(b,a);
      if(p.learned){learned.add(a.toLowerCase());learned.add(b.toLowerCase())}
      if(p.offline){archive.add(a.toLowerCase());archive.add(b.toLowerCase())}
      if (mode === "Social") knownFollows.add(fromKey(a,b));
      if (mode !== "Social" && mode !== "Orgs") workPairs.add(pairKey(a,b));
      if (p.learned || p.offline) {
        covered.add(a.toLowerCase());
        covered.add(b.toLowerCase());
      }
      indexed.set(a.toLowerCase(), a);
      indexed.set(b.toLowerCase(), b);
    }
  }
  // Keep only the most recent source's route options in this tab's worker.
  // Keep no graph or raw profiles. Reuse a fully empty search for one minute.
  let ready;
  return async function routes(
    { a, b, enabled },
    progress = () => {},
    current = () => true,
    recoverIndex,
  ) {
    if (isGhost(a) || isGhost(b))
      throw new ServiceError(
        "GitHub uses @ghost for deleted accounts. Try another username.",
        "deleted",
      );
    if ([a, b].some((id) => id && excluded(id)))
      throw new ServiceError(
        "This account isn’t available for personal connections. Try another username.",
        "excluded",
      );
    if (!validLogin(a) || (b && !validLogin(b)))
      throw new ServiceError("Enter a GitHub username.", "invalid");
    const canonical = (id) =>
      featured.get(id.toLowerCase()) || indexed.get(id.toLowerCase()) || id;
    a = canonical(a);
    b = b ? canonical(b) : undefined;
    const active = modes.filter((m) => enabled.includes(m));
    const source = a.toLowerCase();
    const key = source + ":" + active.join(",");
    const isLegend = b && featured.has(b.toLowerCase());
    if (ready && (ready.key !== key || ready.until <= Date.now())) ready = undefined;
    const recentMiss = isLegend && ready?.emptyUntil > Date.now() && b.toLowerCase() !== source;
    if (isLegend && ready?.options.has(b)) {
      const [path, ...alternatives] = ready.options.get(b);
      return { a, paths: { [b]: path }, ...(alternatives.length ? { alternatives } : {}),
        progress: ready.progress, distances: ready.distances, communityEligible: !featured.has(source) };
    }
    const live = [
      ...new Map(
        [a, b]
          .filter((id) => id && !featured.has(id.toLowerCase()))
          .map((id) => [id.toLowerCase(), id]),
      ).values(),
    ];
    const localWork = [], profiles = [],
      neighbors = [], threads = [];
    const ensure = () => {
      if (!current()) throw new ServiceError("Search cancelled", "cancel");
    };
    const needsComments = active.some((m) => m === "Issues" || m === "PRs");
    let problem, finalGraph, firstWork, useEventSlot = false;
    let limitedSearch = false;
    // Skip just the rejected discussion lookup. Keep checking independent
    // public evidence, and never reuse the result as a complete miss.
    async function optionalSearch(request, fallback) {
      try { return await request; }
      catch (err) {
        if (err.code !== "unsearchable") throw err;
        limitedSearch = true;
        return fallback;
      }
    }
    const comments = (...args) => optionalSearch(api.comments(...args), []);
    const sampleWork = (...args) => optionalSearch(api.commentSample(...args),
      {edges:[],threads:[],authored:[],full:false,unsearchable:true});
    function calculate(graphBase=base) {
      const find = search(profiles.length || localWork.length ? [...graphBase, ...profiles, ...localWork] : graphBase, a, active);
      finalGraph = find;
      if (b) {
        const [path = null, ...alternatives] = find.routes(b);
        return { a, paths: { [b]: path }, ...(alternatives.length ? { alternatives } : {}) };
      }
      const paths = Object.fromEntries(
        [...featured.values()].map((id) => [id, find(id)]),
      );

      return { a, paths };
    }
    const reached = (result) =>
      b
        ? !!result.paths[b]
        : Object.values(result.paths).some((p) => p?.length);
    // Reuse verified chains even between two non-featured accounts. Keep
    // normal discovery for a miss or an endpoint outside the shared sample.
    const coveredPair = b && (isLegend || covered.has(b.toLowerCase())) &&
      (covered.has(source) || featured.has(source));
    let precomputed = coveredPair ? calculate() : null;
    if (precomputed && reached(precomputed)) precomputed.precomputed = true;
    if (b && !recentMiss && (live.length || !reached(precomputed)) && api.cachedWork && (precomputed?.paths[b]?.length ?? Infinity) > 2) {
      // Work from earlier searches can bridge two otherwise unknown sides.
      // Keep it out of the leads sent to the verifier.
      localWork.push(...await api.cachedWork());
      ensure();
      if (localWork.length) {
        let joined = calculate();
        // The bounded cache scan can miss follow pages. Restore the boundary
        // of a merge partner before accepting a longer route on reload.
        if (live.length && joined.paths[b]?.length >= detourHops && api.cachedEndpoint && active.includes("Social")) {
          const endpoint = live[0].toLowerCase();
          const review = localWork.flatMap(p=>p.edges).find(([author,,mode]) =>
            mode === "Reviews" && author.toLowerCase() === endpoint);
          if (review) {
            localWork.push(await api.cachedEndpoint(review[1]));
            ensure();
            joined = calculate();
          }
        }
        // Restore a two-sided shortcut before a cached work-only detour
        // sends us back to GitHub. These lookups never fetch a missing page.
        if (joined.paths[b]?.length > 3 && live.length===2 && api.cachedEndpoint && active.includes("Social")) {
          const endpoints=await Promise.all(live.map(id=>api.cachedEndpoint(id)));
          ensure();
          localWork.push(...endpoints);
          const best=shortcutContact(endpoints,source,b.toLowerCase(),active);
          if(best) {
            localWork.push(await api.cachedEndpoint(best.peer));
            ensure();
          }
          joined=calculate();
        }
        // A cache match can shorten a shared chain. Do not let a long
        // cache-only match suppress normal endpoint discovery.
        if (joined.paths[b] && (!live.length || precomputed?.paths[b] || joined.paths[b].length < detourHops))
          precomputed = joined;
      }
    }
    // A second tab may have added a bridge since the last empty search.
    // Rejoin local pages first, without reopening network discovery.
    if (recentMiss) {
      if(api.cachedWork) localWork.push(...await api.cachedWork());
      ensure();
      const joined=localWork.length ? calculate() : {a,paths:{[b]:null}};
      if (reached(joined)) {
        ready=undefined;
        return {...joined,communityEligible:!featured.has(source)};
      }
      return {...joined,replayedMiss:true,progress:ready.progress,distances:ready.distances,
        communityEligible:!featured.has(source),noPublicOrgs:ready.noPublicOrgs};
    }
    const hit = precomputed && reached(precomputed);
    let learnedShortcut=false;
    if(hit && precomputed.paths[b].length>1 && live.length){
      if(api.cachedEndpoint){
        for(const id of live){
          const local=await api.cachedEndpoint(id);
          ensure();
          if(local.edges.length || local.groups.length)profiles.push(local);
        }
        if(profiles.length)precomputed=calculate();
      }
      // A warm endpoint has already had its live shortcut check.
      learnedShortcut=!profiles.length && live.length===1 && precomputed.paths[b].length>=5 &&
        learned.has(live[0].toLowerCase());
      // One archive endpoint at most. On a long detour, a combined
      // discussion search can also supply a specific artifact to verify.
      const thin=live.find(id=>archive.has(id.toLowerCase()) && neighbor.get(id.toLowerCase())) ??
        (learnedShortcut ? live[0] : null);
      if(thin && precomputed.paths[b].length>=3 && api.boundary){
        const atStart=thin.toLowerCase()===source;
        const profile={a:thin,edges:[],groups:[]};
        profiles.push(profile);
        try {
          ensure();
          progress("Checking for a shorter path through @"+thin+"…");
          if(active.includes("Social")){
            profile.edges.push(...await api.boundary(thin,atStart));
            ensure();
            if(profile.edges.length)precomputed=calculate();
          }
          if(needsComments && precomputed.paths[b].length>1){
            const sample = api.commentSample && precomputed.paths[b].length >= 5
              ? await sampleWork(thin,"updated",true)
              : {edges:await comments(thin)};
            ensure();
            profile.edges.push(...sample.edges);
            precomputed=calculate();
            if (precomputed.paths[b].length >= 5 && api.participants && !sample.full) {
              const lead = sample.authored?.filter(t => active.includes(t.mode) ||
                (t.merged && active.includes("Reviews")))
                .sort((x,y) => Number(y.merged)-Number(x.merged) || y.count-x.count)[0];
              if (lead) {
                ensure();
                const edges = await api.participants(lead,lead.merged && active.includes("Reviews"));
                ensure();
                profile.edges.push(...edges);
                precomputed=calculate();
              } else if (precomputed.paths[b].length >= detourHops) {
                const [peer] = collaborators(sample.edges,thin);
                if (peer) {
                  ensure();
                  const edges = await comments(peer,"comments");
                  ensure();
                  profiles.push({a:peer,edges,groups:[]});
                  precomputed=calculate();
                }
              }
            }
          }
        } catch(err) {
          if(err.code==="cancel")throw err;
          problem=err;
        }
      }
    }
    // Start both endpoints together. Discovery serializes actual GitHub
    // reads. Join in endpoint order so network timing cannot affect ranking.
    const endpointWork = await Promise.all((hit ? [] : live).map(async id => {
      ensure();
      progress("Checking public activity for @" + id + "…");
      const profile = { a: id, groups: [], edges: [] };
      let sample, error;
      try {
        const social = await api.social(id, id.toLowerCase() === source);
        profile.edges.push(...social.edges);
        profile.groups.push(...social.groups);
        ensure();
        if (needsComments) {
          sample = api.commentSample
            ? await sampleWork(id, "updated", true)
            : {edges:await comments(id), threads:[]};
          profile.edges.push(...sample.edges);
        }
      } catch (err) {
        if (err.code === "cancel") throw err;
        error = err;
      }
      return {profile,sample,error};
    }));
    ensure();
    for (const {profile,sample,error} of endpointWork) {
      if (error?.code === "missing" && !indexed.has(profile.a.toLowerCase()) &&
          !profile.edges.length) throw error;
      if (error) problem = error;
      profiles.push(profile);
      if (sample) threads.push(...sample.threads);
    }
    firstWork = endpointWork[0]?.sample;
    // A short connection through the work already returned needs no
    // speculative event read. Keep event discovery for misses and detours.
    let early = !hit && b && needsComments && profiles.some(p=>p.edges.length) ? calculate() : null;
    let recovered = false, alternate, spentRanking = false;
    async function checkThread(profile,lead) {
      ensure();
      const merge = lead.merged && active.includes("Reviews") &&
        (lead.count < 2 || !active.includes(lead.mode));
      const edges = await api.participants(lead,merge);
      ensure();
      if (edges.length) {
        profile.edges.push(...edges);
        early = calculate();
        recovered = !!early.paths[b];
      }
    }
    let remaining = 2;
    // Spend at most the two existing fallback slots, only for an endpoint
    // whose account search GitHub explicitly rejected.
    const restricted = endpointWork.find(w=>w.sample?.unsearchable);
    if (restricted && b && !problem && (!early?.paths[b] || early.paths[b].length>3) && api.publicThreads && api.participants) {
      const {profile} = restricted;
      try {
        ensure();
        remaining--;
        const leads = await optionalSearch(api.publicThreads(profile.a), []);
        ensure();
        const ranked = leads.filter(t => (t.count && active.includes(t.mode)) ||
          (t.merged && active.includes("Reviews")))
          .sort((x,y)=>Number(y.merged)-Number(x.merged) || y.count-x.count);
        const [lead] = ranked;
        if (lead) {
          remaining--;
          await checkThread(profile,lead);
          alternate = ranked.find(t=>t.project.toLowerCase()!==lead.project.toLowerCase());
        }
      } catch (err) {
        if (err.code === "cancel") throw err;
        problem = err;
      }
    }
    // Use the otherwise unused ranking slot on a different project. Never
    // drop a working path if the optional lookup fails.
    if (alternate && (!early?.paths[b] || early.paths[b].length > 3)) {
      spentRanking = true;
      try {
        await checkThread(restricted.profile,alternate);
      } catch (err) {
        if (err.code==="cancel") throw err;
        if (!recovered) problem=err;
      }
    }
    const short = recovered || (!limitedSearch && early?.paths[b]?.length < detourHops);
    let codeChanged = false;
    for (const {profile,error} of endpointWork) {
      const id = profile.a;
      useEventSlot = !!(b && live.length === 1 && api.participants && active.includes("Reviews") &&
        active.includes("Social") && firstWork?.authored?.some(t => t.merged || active.includes(t.mode)) &&
        !firstWork.full && !profile.edges.length && !profile.groups.length);
      if (!short && !error && !useEventSlot && active.some(m => m === "Reviews" || m === "Files")) {
        try {
          ensure();
          const code = await api.code(id);
          if (code.edges.length || code.groups.length) codeChanged = true;
          profile.activity = code.activity;
          profile.orgHints = code.orgHints;
          profile.edges.push(...code.edges);
          profile.groups.push(...code.groups);
        } catch (err) {
          if (err.code === "cancel") throw err;
          problem = err;
        }
      }
      neighbors.push(variedContacts(profile.edges,id));
    }
    ensure();
    let result = hit ? precomputed : (early && !codeChanged ? early : calculate());
    // Probe one directed page from the opposite side of a long path.
    // Recovered paths skipped the event pass. Other hits have spare fallback
    // reads. A failed optional lookup must leave the verified route intact.
    if (b && result.paths[b]?.length > 3 && live.length===2 && !problem &&
        api.boundary && active.includes("Social") && (remaining || recovered || hit)) {
      const candidates=restricted ? profiles.filter(p=>p!==restricted.profile) : profiles;
      const best=shortcutContact(candidates,source,b.toLowerCase(),active);
      if (best) {
        try {
          ensure();
          const edges=await api.boundary(best.peer,best.start);
          ensure();
          if(edges.length){
            profiles.push({a:best.peer,edges,groups:[]});
            result=calculate();
          }
        } catch(err) {
          if(err.code==="cancel")throw err;
        }
      }
    }
    // Long paths found through a historical contact can hide a shorter
    // live branch. Use at most the two remaining lookups on other contacts.
    if (b && !problem && live.length===1 && (!hit || learnedShortcut) && remaining && api.boundary &&
        active.includes("Social") && result.paths[b]?.length>=detourHops) {
      const start=live[0].toLowerCase()===source;
      const path=result.paths[b], adjacent=start?path[0].to:path.at(-1).from;
      if (archive.has(adjacent.toLowerCase()) || learned.has(adjacent.toLowerCase())) {
        const leads=new Set();
        // A sampled follow is evidence of one link, not the contact’s
        // entire neighborhood. Try that contact before unrelated branches.
        if (learned.has(adjacent.toLowerCase()) && (start?path[0]:path.at(-1)).m==="Social")
          leads.add(adjacent);
        for (const [from,to,mode] of hit ? [] : profiles[0].edges) {
          const peer=start?to:from;
          if (mode==="Social" && (start?from:to).toLowerCase()===live[0].toLowerCase() &&
              validLogin(peer) && !indexed.has(peer.toLowerCase())) leads.add(peer);
        }
        for (const peer of leads) {
          if (!remaining || result.paths[b].length<detourHops) break;
          remaining--;
          try {
            ensure();
            const edges=await api.boundary(peer,start);
            ensure();
            if (edges.length) {
              profiles.push({a:peer,edges,groups:[]});
              result=calculate();
            }
          } catch(err) {
            if(err.code==="cancel")throw err;
            if(err.code!=="missing")break;
          }
        }
      }
    }
    const canFollow = b && needsComments && active.includes("Social");
    let followers = [], socialLeads = [], following = [];
    if (canFollow && !problem && (!reached(result) || (live.length===2 && result.paths[b]?.length>=5))) {
      const start = profiles.find(p => p.a.toLowerCase() === source);
      followers = (start?.edges ?? [])
        .filter(([from,to,mode]) => mode === "Social" && from.toLowerCase() === source &&
          validLogin(to) && to.toLowerCase() !== source && !featured.has(to.toLowerCase()))
        .map(edge => edge[1]);
      const target = b.toLowerCase();
      const end = profiles.find(p => p.a.toLowerCase() === target);
      following = (end?.edges ?? [])
        .filter(([from,to,mode]) => mode === "Social" && to.toLowerCase() === target &&
          validLogin(from) && from.toLowerCase() !== target && !featured.has(from.toLowerCase()))
        .map(edge => edge[0]);
      socialLeads = [...new Set(interleave([followers,following]).filter(Boolean))];
      if (socialLeads.length && api.cachedFollowerWork) {
        const cached = await api.cachedFollowerWork(socialLeads);
        ensure();
        if (cached.length) {
          profiles.push(...cached);
          result = calculate();
        }
      }
    }
    // Preserve one slot to extend the smaller, less indexed side when
    // both endpoints have directed leads and work alone missed.
    const twoSided = live.length===2 && followers.length && following.length &&
      api.boundary && !spentRanking;
    // Roster overlap can connect both ends through a previously unknown member.
    // Only expand public memberships on a miss. Share the two-request
    // fallback budget with discussion lookups, even for two live endpoints.
    let merger, contactWork;
    if (b && !problem && !reached(result) && active.includes("Orgs") && api.publicMembers) {
      // Reserve a lookup for a known collaborator before trying a second roster.
      const reserve = twoSided || (needsComments && neighbors.some(list => list.length)) ? 1 : 0;
      const checked = new Set();
      const orgs = profiles.map(p => p.groups.filter(([mode]) => mode === "Orgs"));
      const groups = [0, 1].flatMap(i => orgs.map(list => list[i]));
      for (const group of groups) {
        if (remaining <= reserve || reached(result)) break;
        if (!group || checked.has(group[1].toLowerCase())) continue;
        checked.add(group[1].toLowerCase());
        remaining--;
        ensure();
        progress("Checking public members of " + group[1] + "…");
        try {
          const members = await api.publicMembers(group[1]);
          ensure();
          for (const member of members) {
            const name = indexed.get(member.toLowerCase()) || featured.get(member.toLowerCase()) || member;
            if (name && validLogin(name)) profiles.push({a:name,edges:[],groups:[group]});
          }
          result = calculate();
        } catch (err) {
          if (err.code === "cancel") throw err;
          problem = err;
          break;
        }
      }
    }
    if (!problem && needsComments && !reached(result)) {
      const seen = new Set(
        [a, b].filter(Boolean).map((id) => id.toLowerCase()),
      );
      // Alternate endpoints and stop at the first viable bridge.
      const choices = interleave(neighbors);

      for (const id of choices) {
        if (!id || seen.has(id.toLowerCase())) continue;
        if (!remaining || (remaining===1 && twoSided)) break;
        // Exchange the second contact and the final thread read for one
        // PR detail and one correctly directed page. Keep the first probe.
        if (b && live.length === 1 && remaining === 1 && id === choices[1] &&
            api.participants && api.boundary && active.includes("Reviews") &&
            active.includes("Social") && threads.some(t => active.includes(t.mode))) {
          merger = mergerCandidate(firstWork,live[0],choices[0],id);
          if (merger) break;
        }
        if (reached(result)) break;
        remaining--;
        seen.add(id.toLowerCase());
        ensure();
        progress("Checking shared work through @" + id + "…");
        try {
          if (api.commentSample && live.length === 1 && choices.length === 1 && !socialLeads.length &&
              firstWork?.authored && !firstWork.full && !firstWork.authored.length && !threads.length)
            contactWork = await sampleWork(id,"comments",true);
          // With one work contact, retain the endpoint's thread lookup
          // and trade the contact search for a directed page.
          const useFollow=live.length===1 && api.boundary && active.includes("Social") &&
            !socialLeads.length && choices.length===1 && threads.some(t=>active.includes(t.mode)) && !contactWork;
          const edges = useFollow ? await api.boundary(id,live[0].toLowerCase()===source) :
            contactWork?.edges ?? await comments(id, "comments");
          ensure();
          profiles.push({ a: id, edges, groups: [] });
          result = calculate();
          // On a long route allow only the reserved merge shortcut above.
          if (reached(result) && (!b || result.paths[b].length < detourHops)) break;
        } catch (err) {
          problem = err;
          break;
        }
      }
    }
    // A single contact never needs ranking. Use the contact read for its
    // directed page and leave the spare ranking slot for thread evidence.
    const extendSingle = b && live.length===1 && remaining===1 && !merger &&
      !spentRanking && socialLeads.length && api.boundary && api.pickFollower && !reached(result);
    const extendBoth = twoSided && remaining && (!reached(result) ||
      (result.paths[b].length>=5 && !shortcutContact(profiles,source,b.toLowerCase(),active)));
    if (!problem && (extendSingle || extendBoth)) {
      const sides=[{list:followers,start:true},{list:following,start:false}].filter(s=>s.list.length);
      const rank=side=>side.list.filter(id=>indexed.has(id.toLowerCase())).length;
      sides.sort((x,y)=>rank(x)-rank(y) || x.list.length-y.list.length);
      if (extendSingle && sides.length===1) {
        const side=sides[0];
        const peers=[...new Set(side.list.filter(id=>!indexed.has(id.toLowerCase())))];
        if (peers.length>1) sides.push({list:[peers[1]],start:side.start});
      }
      for (const side of sides) {
        // Keep a thread read when there is a discussion worth verifying.
        if (!remaining && (spentRanking || threads.length)) break;
        const useRanking = extendSingle && socialLeads.length>1 && !spentRanking;
        if (useRanking || !remaining) spentRanking=true;
        else remaining--;
        const peer=side.list.find(id=>!indexed.has(id.toLowerCase())) ?? side.list[0];
        try {
          ensure();
          const edges=await api.boundary(peer,side.start);
          ensure();
          if (edges.length) {
            profiles.push({a:peer,edges,groups:[]});
            result=calculate();
            if (reached(result) && (!extendSingle || result.paths[b].length<detourHops)) break;
          }
        } catch (err) {
          if (err.code==="cancel") throw err;
          // A stale neighbor says nothing about either endpoint.
          if (err.code==="missing") {
            if (extendSingle) break;
            continue;
          }
          if (!reached(result)) problem=err;
          break;
        }
      }
    }
    let rankedFollowers = false;
    // Interleave only links that point out of the source or into the target.
    // Both ends share one ranking query and the two bridge reads.
    if (b && !merger && remaining && !problem && !reached(result) && needsComments &&
        active.includes("Social") && api.pickFollower) {
      if (socialLeads.length) {
        ensure();
        progress("Checking for a path through followers…");
        try {
          rankedFollowers = !spentRanking && socialLeads.length > 1;
          const id = spentRanking ? socialLeads[0] :
            await optionalSearch(api.pickFollower(socialLeads, current), socialLeads[0]);
          ensure();
          if (id && socialLeads.includes(id)) {
            const edges = await comments(id);
            ensure();
            profiles.push({a:id, edges, groups:[]});
            remaining--;
            result = calculate();
            if (remaining && !reached(result)) {
              const known = new Set(profiles.map(p => p.a.toLowerCase()));
              const opposite = followers.includes(id) ? following : followers;
              const contact = [...opposite,...collaborators(edges,id)]
                .find(name => !known.has(name.toLowerCase()));
              if (contact) {
                progress("Checking shared work through @" + contact + "…");
                remaining--;
                const extra = await comments(contact, "comments");
                ensure();
                profiles.push({a:contact, edges:extra, groups:[]});
                result = calculate();
              }
            }
          }
        } catch (err) {
          if (err.code === "cancel") throw err;
          problem = err;
        }
      }
    }
    if (!rankedFollowers && !spentRanking) remaining++;
    // Use only spare reads from the three-call fallback ceiling. An exhausted
    // collaborator search can still inspect a thread instead of ranking followers.
    if (b && !problem && (merger || !reached(result)) && needsComments && api.participants) {
      try {
        const usable = t => active.includes(t.mode) || (t.merged && active.includes("Reviews"));
        let candidates = threads.filter(usable);
        let savedLookup = false;
        if (contactWork && !candidates.length) {
          const seen = new Set(firstWork.edges.map(e=>e[4]));
          candidates = [...(contactWork.authored ?? []),...contactWork.threads]
            .filter(t => usable(t) && !seen.has(t.path));
        }
        if (!candidates.length && live.length === 2 && remaining >= 2) {
          candidates = endpointWork.flatMap(({sample}) => sample?.full ? [] : sample?.authored ?? []).filter(usable);
          savedLookup = candidates.length > 0;
        }
        if (!candidates.length && remaining >= 2 && api.authored && live.length) {
          // A complete combined page replaces the separate author search.
          // Reserve exactly its two original slots, even if a third is free.
          if (firstWork?.authored && !firstWork.full) {
            candidates = firstWork.authored.filter(usable);
            savedLookup = true;
          } else {
            ensure();
            progress("Checking older issues and pull requests…");
            remaining--;
            candidates = (await optionalSearch(api.authored(live[0]), [])).filter(usable);
            ensure();
          }
        }
        const counts = new Map();
        for (const t of candidates) counts.set(t.owner, (counts.get(t.owner) ?? 0) + 1);
        const score = t => Math.min(3, counts.get(t.owner)) + Number(t.mode === "PRs") +
          Number(t.merged) + Math.log2(1 + Math.min(30,t.count));
        async function expandRespondent(contact, previous) {
          const detour = reached(result);
          const probe = await sampleWork(contact,"comments",true);
          ensure();
          if (probe.edges.length) {
            profiles.push({a:contact,edges:probe.edges,groups:[]});
            result = calculate();
          }
          if (reached(result) && (!detour || result.paths[b].length < detourHops)) return;
          const next = [...(probe.authored ?? []),...probe.threads]
            .filter(t => usable(t) && t.path !== previous)
            .sort((x,y) => score(y)-score(x))[0];
          const peer = collaborators(probe.edges,contact).find(id =>
            !profiles.some(p => p.a.toLowerCase() === id.toLowerCase()));
          if (next) return api.participants(next,next.merged && active.includes("Reviews"));
          if (peer) return comments(peer,"comments");
          if (!reached(result) && api.boundary) return api.boundary(contact,live[0].toLowerCase() === source);
        }
        const best = merger ?? candidates.sort((x,y) => score(y)-score(x))[0];
        if (best && remaining > 0) {
          ensure();
          progress("Checking participants in " + best.path + "…");
          const merge = !!merger || (best.merged && active.includes("Reviews") &&
            (best.count < 2 || !active.includes(best.mode)));
          const edges = await api.participants(best, merge);
          ensure();
          if (edges.length) {
            profiles.push({a:best.owner,edges,groups:[]});
            result = calculate();
          }
          if (merger && remaining >= 2 && (!reached(result) || result.paths[b].length >= detourHops)) {
            ensure();
            const reviewer = edges[0]?.[1];
            if (reviewer) {
              progress("Checking connections through @" + reviewer + "…");
              const social = await api.boundary(reviewer,live[0].toLowerCase() === source);
              ensure();
              profiles.push({a:reviewer,edges:social,groups:[]});
            } else {
              // A self-merge or unavailable reviewer supplied no evidence.
              const contact = neighbors[0][1];
              const work = await comments(contact,"comments");
              ensure();
              profiles.push({a:contact,edges:work,groups:[]});
            }
            result = calculate();
          }
          // A newly verified respondent can land on a long archive chain.
          // Use the saved reads to check for a shortcut from that person.
          const path = result.paths[b];
          const adjacent = live[0]?.toLowerCase() === source ? path?.[0]?.to : path?.at(-1)?.from;
          const detour = useEventSlot && path?.length >= detourHops && archive.has(adjacent?.toLowerCase());
          if (savedLookup && (!path || detour)) {
            ensure();
            let extra;
            if (!merge && best.merged && active.includes("Reviews")) {
              extra = await api.participants(best,true);
            } else {
              const contact = detour ? adjacent : collaborators(edges,best.owner).find(id =>
                !profiles.some(p => p.a.toLowerCase() === id.toLowerCase()));
              if (contact && useEventSlot) extra = await expandRespondent(contact,best.path);
              else if (contact) extra = await comments(contact,"comments");
            }
            ensure();
            if (extra?.length) {
              profiles.push({a:best.owner,edges:extra,groups:[]});
              result = calculate();
            }
          }
        }
      } catch (err) {
        if (err.code === "cancel") throw err;
        problem = err;
      }
    }
    // Only spend a freshness check after every existing route has missed.
    if (!problem && b && active.includes("Social") && !reached(result) && api.recheckFollowers) {
      const start = profiles.find(p => p.a.toLowerCase() === source);
      if (start) {
        ensure();
        const edges = await api.recheckFollowers(start.a, current);
        ensure();
        if (edges) {
          start.edges = [...start.edges.filter(e => e[2] !== "Social"), ...edges];
          result = calculate();
          if (!reached(result) && needsComments && api.cachedFollowerWork) {
            const extra = await api.cachedFollowerWork(edges.map(e => e[1]).filter(id =>
              !followers.includes(id) && validLogin(id) && !featured.has(id.toLowerCase())));
            ensure();
            if (extra.length) {
              profiles.push(...extra);
              result = calculate();
            }
          }
        }
      }
    }
    // Reuse every verified edge from this search when a failed or stale
    // server feed recovers. Never repeat endpoint or bridge discovery.
    if (b && !reached(result) && recoverIndex) {
      ensure();
      const fresh=await recoverIndex();
      ensure();
      if(fresh) result=calculate(fresh);
    }
    if (problem && !reached(result)) throw problem;
    // Bridge discovery can run multiple searches. Only score awards once.
    if (b) {
      const options = new Map();
      const collect = isLegend && !problem && !limitedSearch ? (id, paths) => options.set(id, paths) : undefined;
      result.progress = finalGraph.progress([...featured.values()], collect);
      if (collect && current()) {
        const distances = Object.fromEntries([...options].map(([id, paths]) => [id, paths[0].length]));
        result.distances = distances;
        ready = { key, options, distances, progress: result.progress, until: Date.now() + 15 * 60000 };
      }
      result.communityEligible = live.length > 0;
      // A route stays in this worker. Only one public artifact can be
      // suggested, with no position or destination attached.
      const startProfile = profiles.find(p => p.a.toLowerCase() === source);
      if (!problem && startProfile?.orgHints?.length)
        result.orgHints = startProfile.orgHints.filter(org =>
          org !== source && org !== b.toLowerCase());
      if (!problem && live.length) {
        const target = b.toLowerCase(), threads = new Map();
        function consider(left, right, mode, path, onRoute) {
          path = path?.split("#")[0];
          if (!["PRs","Issues","Reviews"].includes(mode) ||
              !/^[a-z0-9-]+\/[\w.-]+\/(?:pull|issues)\/[1-9]\d{0,9}$/i.test(path)) return;
          const project = path.split("/")[0].toLowerCase();
          const pair = [left.toLowerCase(),right.toLowerCase()];
          if (pair.includes(target) || project === source || project === target ||
              pair[0] === pair[1] || workPairs.has(pairKey(left,right))) return;
          const known = pair.some(id => id !== source && indexed.has(id));
          const ownerReply = pair.includes(project) && path.includes("/pull/");
          const score = (onRoute ? 4 : 0) + (known ? 2 : 0) + Number(mode === "Reviews") +
            (onRoute && ownerReply ? 5 : 0);
          threads.set(path.toLowerCase(),Math.max(score,threads.get(path.toLowerCase()) ?? 0));
        }
        // A missing work link anywhere on the chain takes priority, even
        // when the first hop is a follow or an organization. Never send a list.
        for (const step of result.paths[b] ?? [])
          consider(step.from, step.to, step.m, step.url, true);
        const listHints = new Map();
        const eligible = id => validLogin(id) && id !== source && id !== target;
        function roster(org, onPath) {
          const name = org.toLowerCase();
          if (!eligible(name) || rosters.has(name)) return;
          listHints.set("members/"+name, onPath ? 9 : indexedOrgs.has(name) ? 5 : 3);
        }
        function follow(from,to,onPath) {
          const left=from.toLowerCase(), right=to.toLowerCase();
          if (knownFollows.has(fromKey(left,right))) return;
          // The first hop is verified via the follower's following list.
          // For a final hop use the intermediary's followers instead.
          if (eligible(right)) listHints.set("following/"+right, (onPath ? 5 : 1) + (indexed.has(right) ? 3 : 0));
          else if (eligible(left)) listHints.set("followers/"+left, (onPath ? 5 : 1) + (indexed.has(left) ? 3 : 0));
        }
        for (const step of result.paths[b] ?? []) {
          if (step.m === "Orgs") roster(step.t,true);
          if (step.m === "Social") follow(step.from,step.to,true);
        }
        if (!threads.size && !listHints.size) {
          for (const [mode,name] of startProfile?.groups ?? [])
            if (mode === "Orgs") roster(name,false);
          for (const [from,to,mode] of startProfile?.edges ?? [])
            if (mode === "Social" && from.toLowerCase()===source) follow(from,to,false);
        }
        if (!threads.size && (!listHints.size || !reached(result))) {
          // A miss may have verified several useful steps beyond the
          // starting profile. Only suggest the artifact, never the chain.
          for (const profile of profiles) {
            for (const [left,right,mode,,path] of profile.edges)
              consider(left,right,mode,path,false);
          }
        }
        if (!reached(result)) {
          for (const profile of profiles) {
            if (profile === startProfile) continue;
            for (const [left,right,mode] of profile.edges)
              if (mode === "Social") follow(left,right,false);
          }
          // If no participant was visible, GitHub may still be able to
          // confirm the merger or other replies independently.
          if (!threads.size) for (const t of firstWork?.authored ?? []) {
            const project=t.project.toLowerCase().split("/")[0];
            if (project!==source && project!==target && (t.merged || t.count>0))
              threads.set(t.path.toLowerCase(),t.merged ? 3 : 1);
          }
        }
        const candidates = [...threads, ...listHints].sort((a,b) => b[1]-a[1]);
        if (candidates.length) result.resourceHints = candidates.slice(0,8).map(([path]) => path);
      }
      if (!reached(result) && active.includes("Orgs")) {
        const start = profiles.find(p => p.a.toLowerCase() === a.toLowerCase());
        if (start) result.noPublicOrgs = !start.groups.some(([mode]) => mode === "Orgs");
      }
    }
    // For a featured destination the only live endpoint is the source.
    // An exhausted search that reached no legend used the same fallback
    // candidates for all of them. A partial result must never suppress a retry.
    if (isLegend && !problem && !limitedSearch && current() && ready && !ready.options.size && !reached(result)) {
      ready.emptyUntil = Date.now() + 60000;
      ready.noPublicOrgs = result.noPublicOrgs;
    }
    if (limitedSearch) result.limitedSearch = true;
    if (problem || limitedSearch) result.partial = true;
    return result;
  };
}
