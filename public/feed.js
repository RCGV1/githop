import {excluded} from "./accounts.js";

export function profilesFor(links){
  const byAuthor=new Map();
  for(const link of links)addLink(link);
  function addLink(link){
    const {owner,writer,mode,path,ids}=link;
    if(mode==="Orgs"){
      if(excluded(link.member))return;
      if(!byAuthor.has(link.member))byAuthor.set(link.member,{a:link.member,learned:true,groups:[],edges:[]});
      byAuthor.get(link.member).groups.push(["Orgs",link.org,"orgs/"+link.org+"/people"]);
      return;
    }
    if(excluded(owner)||excluded(writer))return;
    if(!byAuthor.has(writer))byAuthor.set(writer,{a:writer,learned:true,groups:[],edges:[]});
    if(mode==="Social"){
      byAuthor.get(writer).edges.push([owner,writer,mode,"@"+writer+" follows @"+owner,writer+"?tab=following"]);
      return;
    }
    const merged=mode==="Reviews";
    byAuthor.get(writer).edges.push([owner,writer,mode,(merged?"Merged ":"Commented on ")+path,
      merged?path:path+"#issuecomment-"+ids.at(-1)]);
  }
  return [...byAuthor.values()];
}

// The owner can travel to the writer of a follow, never the reverse.
// Preserve resource order and repeated work on different threads.
function* expand(samples){
  for(const [kind,anchor,people] of samples){
    if(kind==="e"){
      for(const [owner,writer,mode,path,comment] of anchor)
        yield {owner,writer,mode,path,ids:[comment]};
    }else if(kind==="o"){
      for(const member of people)yield {mode:"Orgs",org:anchor,member};
    }else if(kind==="w" || kind==="f"){
      for(const person of people)yield {mode:"Social",
        owner:kind==="w"?person:anchor,writer:kind==="w"?anchor:person};
    }else throw Error("Unknown feed record");
  }
}

export function unpackFeed(data){
  if(data===null || Array.isArray(data))return data ?? [];
  if(data.v!==2 || !Array.isArray(data.snapshot) || !Array.isArray(data.samples))
    throw Error("Unknown feed version");
  return data.snapshot.concat(profilesFor(expand(data.samples)));
}
