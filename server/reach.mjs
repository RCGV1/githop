import {excluded} from "../public/accounts.js";

// Collapse two-way work and membership groups first. Preserve the direction
// of follow edges between components. This runs at build time, never per visit.
export function reachIndex(profiles) {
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
      const repo=path?.match(/^([\w.-]+\/[\w.-]+)\/(?:issues|pull)\/\d+/i)?.[1].toLowerCase();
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
    add(outgoing,root(a),root(b));
    add(incoming,root(b),root(a));
  }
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
  for(const id of sizes.keys())stats.set(id,[count(id,incoming),count(id,outgoing)]);
  const index=Object.create(null);
  for(const id of parent.keys())index["user/"+id]=stats.get(root(id));
  for(const [key,id] of groups)if(key.startsWith("Orgs/"))
    index["members/"+key.slice(5)]=stats.get(root(id));
  for(const [repo,ids] of projects){
    const pairs=Array.from(ids,id=>stats.get(root(id)));
    index["repo/"+repo]=pairs.reduce((a,b)=>a[0]+a[1]>b[0]+b[1]?a:b);
  }
  return index;
}
