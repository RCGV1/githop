// URL fragments stay in the browser. Only select an already computed path.
export function routeKey(path) {
  return path.slice(0,-1).map(step=>step.to.toLowerCase()).join(".");
}
export function selectedPath(paths, via, fragment) {
  const exact = new URLSearchParams(fragment.slice(1)).get("route");
  if(exact)return paths.find(p=>p && routeKey(p)===exact.toLowerCase());
  if(via)return paths.find(p=>p?.at(-1)?.from.toLowerCase()===via.toLowerCase());
}

export function comparison(paths) {
  const chains=paths.map(path=>path.slice(0,-1).map(e=>e.to));
  const frequency=new Map();
  for(const chain of chains)for(const id of chain){
    const key=id.toLowerCase();
    frequency.set(key,(frequency.get(key)??0)+1);
  }
  return chains.map(chain=>{
    const count=id=>frequency.get(id.toLowerCase());
    const focus=chain.reduce((best,id)=>!best||count(id)<count(best)?id:best,null);
    return {focus,chain};
  });
}
