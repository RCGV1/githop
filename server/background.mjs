import {excluded} from "../public/accounts.js";

// Compile once per release. The cron never needs the full browser graph.
export function backgroundPools(profiles,index) {
  const people=new Map(), orgs=new Map();
  const connected=(prefix,id)=>index[prefix+"/"+id]?.[2]===1 && !excluded(id);
  function entry(map,id){
    if(!map.has(id))map.set(id,{work:new Set(),social:new Set(),members:new Set()});
    return map.get(id);
  }
  for(const p of profiles) {
    for(const [mode,name] of p.groups) {
      if(mode==="Orgs" && connected("members",name.toLowerCase()))
        entry(orgs,name.toLowerCase()).members.add(p.a.toLowerCase());
    }
    for(const [left,right,mode,,path] of p.edges) {
      const a=left.toLowerCase(), b=right.toLowerCase();
      if(excluded(a)||excluded(b)||a===b)continue;
      if(mode==="Social"){
        // b follows a. Only b has demonstrated an outgoing follow.
        if(connected("user",b))entry(people,b).social.add(a);
        continue;
      }
      if(!["Reviews","PRs","Issues","Coauthors"].includes(mode))continue;
      for(const [id,peer] of [[a,b],[b,a]])
        if(connected("user",id))entry(people,id).work.add(peer);
      const org=path?.split("/")[0].toLowerCase();
      if(org && connected("members",org))entry(orgs,org).work.add(a).add(b);
    }
  }
  function rank(map,score,limit) {
    return [...map].map(([id,e])=>[id,score(e)]).filter(([,n])=>n>0)
      .sort(([a,x],[b,y])=>y-x||a.localeCompare(b)).slice(0,limit).map(([id])=>id);
  }
  return {
    following:rank(people,e=>e.social.size?20+Math.min(20,e.social.size)+Math.min(20,e.work.size):Math.min(19,e.work.size),1200),
    members:rank(orgs,e=>e.members.size+Math.min(10,e.work.size),500),
    events:rank(orgs,e=>e.work.size,500)
  };
}
