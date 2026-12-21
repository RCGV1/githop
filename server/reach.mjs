import {excluded} from "../public/accounts.js";

// Collapse two-way work and membership groups first. Preserve the direction
// of follow edges between components.
function components(profiles,build) {
  const parent=new Map(), groups=new Map(), follows=[], projects=new Map();
  function root(a) {
    if(!parent.has(a))parent.set(a,a);
    while(parent.get(a)!==a){
      parent.set(a,parent.get(parent.get(a)));
      a=parent.get(a);
    }
    return a;
  }
  function join(a,b){parent.set(root(a),root(b))}
  for(const p of profiles){
    for(const [from,to,mode,,path] of p.edges){
      if(excluded(from)||excluded(to))continue;
      const a=from.toLowerCase(), b=to.toLowerCase();
      if(mode==="Social"){root(a);root(b);follows.push([a,b]);continue}
      join(a,b);
      const repo=build && path?.match(/^([\w.-]+\/[\w.-]+)\/(?:issues|pull)\/\d+/i)?.[1].toLowerCase();
      if(repo){
        if(!projects.has(repo))projects.set(repo,new Set());
        projects.get(repo).add(a);
      }
    }
    if(excluded(p.a))continue;
    const id=p.a.toLowerCase();
    root(id);
    for(const [mode,name] of p.groups){
      if(!["Files","Orgs"].includes(mode))continue;
      const key=mode+"/"+(mode==="Orgs"?name.toLowerCase():name);
      if(groups.has(key))join(id,groups.get(key));
      else groups.set(key,id);
    }
  }
  const sizes=new Map(), outgoing=new Map(), incoming=new Map();
  for(const id of parent.keys())sizes.set(root(id),(sizes.get(root(id))||0)+1);
  function add(map,a,b){
    if(a===b)return;
    if(!map.has(a))map.set(a,new Set());
    map.get(a).add(b);
  }
  for(const [a,b] of follows){
    if(build)add(outgoing,root(a),root(b));
    add(incoming,root(b),root(a));
  }
  return {root,parent,groups,projects,sizes,incoming,outgoing};
}

// Walk incoming edges from each destination class, Linus first. A vertex
// reached by both walks keeps the stronger label, even in directed cycles.
function labels({root,parent,groups,incoming},lookup){
  const queues=[[],[],[]], labels=new Map();
  for(const id of parent.keys()){
    const tag=id==="torvalds"?1:lookup("user/"+id);
    if(tag===1 || tag===2)queues[tag].push(root(id));
  }
  for(const [group,id] of groups)if(group.startsWith("Orgs/")){
    const tag=lookup("members/"+group.slice(5));
    if(tag===1 || tag===2)queues[tag].push(root(id));
  }
  for(const tag of [1,2]){
    const queue=queues[tag];
    for(const id of queue){
      if(labels.has(id))continue;
      labels.set(id,tag);
      for(const next of incoming.get(id)??[])queue.push(next);
    }
  }
  return labels;
}

// Full upstream/downstream counts run at build time only.
export function reachIndex(profiles,legends=[]) {
  const graph=components(profiles,true);
  const {root,parent,groups,projects,sizes,incoming,outgoing}=graph;
  const featured=new Set(legends.map(([name])=>"user/"+name.toLowerCase()));
  const tags=labels(graph,key=>featured.has(key)?2:0);
  function count(start,map){
    const seen=new Set([start]);
    let total=0;
    for(const id of seen){
      total+=sizes.get(id);
      for(const next of map.get(id)??[])seen.add(next);
    }
    return total;
  }
  const stats=new Map();
  for(const id of sizes.keys()){
    const pair=[count(id,incoming),count(id,outgoing)];
    if(tags.size)pair.push(tags.get(id)??0);
    stats.set(id,pair);
  }
  const index=Object.create(null);
  for(const id of parent.keys())index["user/"+id]=stats.get(root(id));
  for(const [key,id] of groups)if(key.startsWith("Orgs/"))
    index["members/"+key.slice(5)]=stats.get(root(id));
  for(const [repo,ids] of projects){
    const pairs=Array.from(ids,id=>stats.get(root(id)));
    // A repository may contain several unconnected teams. Keep its
    // existing size estimate, but identify any reachable team as a lead.
    const best=pairs.reduce((a,b)=>a[0]+a[1]>b[0]+b[1]?a:b);
    const tag=pairs.some(p=>p[2]===1)?1:pairs.some(p=>p[2]===2)?2:0;
    index["repo/"+repo]=tags.size?[best[0],best[1],tag]:best;
  }
  return index;
}

// Use verified evidence to propagate reach to new users without rescanning
// the packaged graph. The overlay is conservative: the counts alone cannot
// reconstruct unseen paths inside a previously disconnected component.
export function extendReach(index,profiles){
  const overlay=Object.create(index);
  const graph=components(profiles,false);
  const tags=labels(graph,key=>index[key]?.[2]);
  for(const id of graph.parent.keys()){
    const key="user/"+id, old=index[key];
    const tag=tags.get(graph.root(id))??0;
    if(old && (old[2]??0)===tag)continue;
    Object.defineProperty(overlay,key,{enumerable:true,value:[old?.[0]??1,old?.[1]??1,tag]});
  }
  return overlay;
}
