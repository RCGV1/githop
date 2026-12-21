import { excluded } from "./accounts.js";
import { modes, cost, finishBonus } from "./rank.js";
export { modes };

const key = (login) => login.toLowerCase();
// A review, merge, tag, diff and comments can all refer to a single PR.
// Merge issue and PR URLs too, since they share the same number space.
function artifact(url) {
  const path = url.split(/[?#]/)[0].toLowerCase();
  return path.replace(/\/(?:issues|pull)\/(\d+)(?:\/.*)?$/, "/thread/$1");
}
function summarize(items) {
  // Most pairs have only one work item. No ordering or duplicate check needed.
  if (items.length === 1) return { ...items[0], workCount: 1, examples: [] };
  items.sort((a, b) => modes.indexOf(a.m) - modes.indexOf(b.m));
  const seen = new Set(),
    distinct = [];
  for (const item of items) {
    const ids = [item.url, item.url2].filter(Boolean).map(artifact);
    if (!ids.length) ids.push(item.m + ":" + item.t);
    if (!ids.some((id) => seen.has(id))) distinct.push(item);
    ids.forEach((id) => seen.add(id));
  }
  const counts = {};
  if (distinct.length > 1)
    for (const { m } of distinct) counts[m] = (counts[m] || 0) + 1;
  return {
    ...distinct[0],
    ...(distinct.length > 1 ? { counts } : {}),
    workCount: distinct.length,
    examples: distinct.slice(1, 4),
  };
}

export function search(profiles, start, enabled) {
  const graph = new Map(),
    recurring = new Map(),
    pairs = new Map(),
    files = new Map(),
    orgs = new Map(),
    memberships = new Map();
  function add(from, to, info) {
    const id = key(from);
    if (!graph.has(id)) graph.set(id, []);
    const edge = { to, ...info };
    graph.get(id).push(edge);
    if (info.workCount >= 2) {
      const dest = key(to);
      if (!recurring.has(dest)) recurring.set(dest, []);
      recurring.get(dest).push({ id, edge });
    }
  }
  function edge(a, b, m, t, url, url2) {
    const action = /^(Reviewed|Merged|Commented on) /.test(t);
    if (m === "PRs" && /^(Reviewed|Merged) /.test(t)) m = "Reviews";
    if (
      !modes.includes(m) ||
      !enabled.includes(m) ||
      key(a) === key(b) ||
      excluded(a) ||
      excluded(b)
    )
      return;
    if (["Reviews", "PRs", "Issues"].includes(m) && action) {
      t =
        "@" +
        b +
        " " +
        t[0].toLowerCase() +
        t.slice(1).replace(/ (?!.* )/, " @" + a + "’s ");
    }
    const item = { m, t, url, url2 };
    if (m === "Social" || m === "Orgs") {
      add(a, b, { ...item, workCount: 0, examples: [] });
      if (m === "Orgs") add(b, a, { ...item, workCount: 0, examples: [] });
      return;
    }
    const pair = [key(a), key(b)].sort().join("/");
    if (!pairs.has(pair)) pairs.set(pair, { a, b, items: [] });
    pairs.get(pair).items.push(item);
  }

  for (const p of profiles) {
    for (const e of p.edges) edge(...e);
    if (excluded(p.a)) continue;
    for (const [m, t, url] of p.groups) {
      if (!enabled.includes(m)) continue;
      if (m === "Files") {
        // File links must enter the same per-pair evidence pool as reviews.
        if (!files.has(t)) files.set(t, new Map());
        const list = files.get(t);
        if (list.has(key(p.a))) continue;
        for (const other of list.values())
          edge(p.a, other.a, m, t, url, other.url);
        list.set(key(p.a), { a: p.a, url });
      } else if (m === "Orgs") {
        // Expand large orgs lazily instead of allocating all pairs of members.
        const id = key(p.a);
        if (!orgs.has(key(t))) orgs.set(key(t), new Map());
        const list = orgs.get(key(t));
        if (list.has(id)) continue;
        list.set(id, p.a);
        if (!memberships.has(id)) memberships.set(id, []);
        memberships.get(id).push({ m, t, url, list });
      }
    }
  }
  for (const { a, b, items } of pairs.values()) {
    const info = summarize(items);
    add(a, b, info);
    add(b, a, info);
  }

  // Complete a whole BFS layer before expanding any of its children.
  // Every edge adds one hop. Within that layer keep the cheapest prefix.
  const root = { login: start, score: 0, hubs: 0, hops: 0 };
  const best = new Map([[key(start), root]]);
  const expanded = new Set();
  // Use local graph degree as a proxy for common intermediaries. Do not
  // use visitor counts. Exact evidence scores always win before this tie-break.
  const branches = new Map();
  const alphabetical = (a,b) => a < b ? -1 : a > b ? 1 : 0;
  const prefixOrder = (a,b) => a.score-b.score || a.hubs-b.hubs ||
    alphabetical(key(a.parent.login),key(b.parent.login)) ||
    modes.indexOf(a.edge.m)-modes.indexOf(b.edge.m);
  function outgoingHubs(parent) {
    if(parent===root)return 0;
    if(parent.outgoing===undefined){
      const degree=graph.get(key(parent.login))?.length ?? 0;
      parent.outgoing=parent.hubs+Math.log2(1+degree);
    }
    return parent.outgoing;
  }
  let layer = [key(start)];
  while (layer.length) {
    const next = [];
    const portals = new Map();
    function visit(parent, edge) {
      const id = key(edge.to);
      const previous = best.get(id);
      const hops = parent.hops + 1;
      if (previous && previous.hops < hops) return;
      const score = parent.score + cost(edge);
      const item={login:edge.to,score,hubs:outgoingHubs(parent),hops,parent,edge};
      if(!previous){
        next.push(id);
        best.set(id,item);
        return;
      }
      if(previous.parent===parent){
        if(prefixOrder(item,previous)<0)best.set(id,item);
        return;
      }
      // Retain three other shortest predecessors, not every possible path.
      const choices=branches.get(id) ?? [];
      const old=choices.findIndex(x=>x.parent===parent);
      if(old>=0){
        if(prefixOrder(choices[old],item)<=0)return;
        choices.splice(old,1);
      }
      if(prefixOrder(item,previous)<0){
        best.set(id,item);
        choices.push(previous);
      } else choices.push(item);
      choices.sort(prefixOrder);
      if(choices.length>3)choices.pop();
      branches.set(id,choices);
    }
    for (const id of layer) {
      const parent = best.get(id);
      for (const edge of graph.get(id) || []) visit(parent, edge);
      // Same cost to every member. Choose the strongest entry at this
      // depth before expanding a public organization exactly once.
      for (const group of memberships.get(id) || []) {
        if (expanded.has(group.list)) continue;
        const entries=portals.get(group.list) ?? [];
        entries.push({id,parent,group});
        entries.sort((a,b)=>a.parent.score-b.parent.score ||
          outgoingHubs(a.parent)-outgoingHubs(b.parent) || alphabetical(a.id,b.id));
        if(entries.length>4)entries.pop();
        portals.set(group.list,entries);
      }
    }
    for (const [list, entries] of portals) {
      expanded.add(list);
      for(const {parent, group:{m,t,url}} of entries)
        for (const to of list.values())
          visit(parent, { to, m, t, url, workCount: 0, examples: [] });
    }
    layer = next;
  }
  function routes(target) {
    if (excluded(start) || excluded(target)) return [];
    const baseline = best.get(key(target));
    if (!baseline) return [];
    if(!baseline.parent)return [[]];
    const options = [baseline];
    if(baseline.edge.workCount<2)
      options.push(...(branches.get(key(target)) ?? []));
    if (baseline.hops > 1 || (baseline.hops === 1 && !baseline.edge.workCount)) {
      for (const { id, edge } of recurring.get(key(target)) ?? []) {
        const parent = best.get(id);
        if (!parent || parent === baseline.parent || parent.hops + 1 > baseline.hops + 2) continue;
        // Never walk through the destination and return via its collaborator.
        let ancestor = parent;
        while (ancestor && ancestor !== baseline) ancestor = ancestor.parent;
        if (ancestor) continue;
        options.push({ parent, edge, hubs:outgoingHubs(parent), score: parent.score + cost(edge), hops: parent.hops + 1 });
      }
    }
    const rank = item => item.score - finishBonus(item.edge);
    const order=(a,b)=>a.hops-b.hops || rank(a)-rank(b) || a.hubs-b.hubs ||
      alphabetical(key(a.parent.login),key(b.parent.login));
    options.sort(order);
    const winner=options[0];
    const paths=[],seen=new Set();
    function materialize(end, replace, alternative){
      const path=[];
      for(let item=end;item.parent;item=item.parent){
        if(item===replace)item=alternative;
        path.push({from:item.parent.login,...item.edge});
      }
      path.reverse();
      const ids=path.map(e=>key(e.to));
      if(ids.includes(key(start))||new Set(ids).size!==ids.length)return;
      const signature=ids.join("/");
      if(seen.has(signature))return;
      seen.add(signature);
      const score=rank(end)+(alternative ? alternative.score-replace.score : 0);
      if(score-rank(winner)>1900)return;
      const hubs=end.hubs+(alternative ? alternative.hubs-replace.hubs : 0);
      paths.push({path,signature,score,hubs,people:ids.slice(0,-1)});
    }
    // One prefix substitution per candidate captures a fork that rejoins
    // before the destination. Bound reconstruction even on dense graphs.
    for(const end of options.slice(0,8)){
      if(end!==winner && end.edge.workCount<2 && winner.edge.workCount>=2)continue;
      materialize(end);
      for(let step=end.parent;step.parent && end.hops-step.hops<=16;step=step.parent){
        for(const alternative of branches.get(key(step.login)) ?? [])
          materialize(end,step,alternative);
      }
    }
    const chosen=[],used=new Set();
    while(paths.length && chosen.length<4){
      // Prefer a new branch over a near-duplicate at the same distance.
      const overlap=x=>x.people.reduce((n,id)=>n+Number(used.has(id)),0);
      if(chosen.length)paths.sort((a,b)=>a.path.length-b.path.length ||
        overlap(a)-overlap(b) || a.score-b.score || a.hubs-b.hubs ||
        alphabetical(a.signature,b.signature));
      const pick=paths.shift();
      chosen.push(pick.path);
      for(const id of pick.people)used.add(id);
    }
    return chosen;
  }
  function find(target) {
    return routes(target)[0] ?? null;
  }
  // Count separate work-connected groups after removing the starting user.
  // Ignore lone neighbors, follows and shared organizations.
  function bridges() {
    const seen = new Set([key(start)]);
    let groups = 0;
    for (const edge of graph.get(key(start)) ?? []) {
      const id = key(edge.to);
      if (!edge.workCount || seen.has(id)) continue;
      const stack = [id];
      seen.add(id);
      let size = 0;
      while (stack.length) {
        size++;
        for (const next of graph.get(stack.pop()) ?? []) {
          const other = key(next.to);
          if (!next.workCount || seen.has(other)) continue;
          seen.add(other);
          stack.push(other);
        }
      }
      if (size >= 2 && ++groups === 2) return true;
    }
    return false;
  }
  find.progress = (legends, collect) => {
    const others = legends.filter(id => key(id) !== key(start));
    const distances = others.map(id => {
      const options = routes(id);
      if (options.length) collect?.(id, options);
      return options[0]?.length ?? Infinity;
    });
    return {
      total: others.length,
      three: distances.filter(n => n <= 3).length,
      six: distances.filter(n => n <= 6).length,
      linux: key(start) === "torvalds" ? null : find("torvalds")?.length ?? null,
      bridge: bridges()
    };
  };
  find.routes = routes;
  find.direct = () =>
    Array.from(best.values())
      .filter((x) => x.hops === 1)
      .map((x) => x.login);
  return find;
}
