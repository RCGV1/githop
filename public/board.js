const $ = id => document.getElementById(id);
const preference = "githop.countConnectors";
const blocked = () => navigator.globalPrivacyControl || navigator.doNotTrack === "1" ||
  localStorage.getItem("githop.optout");
const enabled = () => !blocked() && localStorage.getItem(preference) !== "0";
const pending = new Set();
// Only public leads, held in this tab. Neither the counts nor the outcome
// are attached to the selected suggestion.
const gaps = new Map();
function sync() {
  let allow=false, locked=true;
  try { allow=enabled(); locked=Boolean(blocked()); } catch {}
  if(!allow) {
    pending.forEach(clearTimeout);
    pending.clear();
    gaps.clear();
  }
  for(const box of [$("countPaths"),$("countHome")]) {
    if (!box) continue;
    box.checked=allow;
    box.disabled=locked;
    box.onchange=()=>{
      try { localStorage.setItem(preference,box.checked?"1":"0"); } catch {}
      sync();
    };
  }
}
try {
  const projects=JSON.parse(localStorage.getItem("githop.projects") || "{}");
  if(projects.day!==new Date().toISOString().slice(0,10))localStorage.removeItem("githop.projects");
  const budget=JSON.parse(localStorage.getItem("githop.allowance") || "{}");
  if(budget.day!==new Date().toISOString().slice(0,10))localStorage.removeItem("githop.allowance");
} catch {}
sync();
window.addEventListener("storage",sync);
window.addEventListener("pageshow",sync);

// Sample at most one public resource per manual search.
// This request has no route, visitor key or referrer.
export function suggestProject(hints, missed = false) {
  try {
    if (!enabled() || !hints?.length || pending.size>=24) return;
    if(missed) for(const item of new Set(hints)){
      const count = gaps.get(item) ?? 0;
      gaps.delete(item);
      gaps.set(item,Math.min(count+1,4));
      if(gaps.size>32)gaps.delete(gaps.keys().next().value);
    }
    const timer=setTimeout(async()=>{
      pending.delete(timer);
      try {
        if(!enabled())return;
        const day=new Date().toISOString().slice(0,10);
        const prior=JSON.parse(localStorage.getItem("githop.projects")||"{}");
        const seen=prior.day===day ? prior.seen : [];
        if(seen.length>=3)return;
        const available=hints.filter(item=>!seen.includes(item));
        if(!available.length)return;
        if(missed)available.sort((a,b)=>(gaps.get(b)??0)-(gaps.get(a)??0));
        const hint=available[0];
        localStorage.setItem("githop.projects",JSON.stringify({day,seen:[...seen,hint]}));
        await fetch("/project-hint",{method:"POST",headers:{"Content-Type":"application/json"},
          body:JSON.stringify(hint),referrerPolicy:"no-referrer"});
      } catch { /* Hints are optional. */ }
    }, 3000 + Math.random()*12000);
    pending.add(timer);
  } catch { /* No local storage means no contribution. */ }
}

// Only the middle handles, individually, with independent delays. Keep
// the daily allowance locally. Discard outstanding work on tab close.
export function countPath(path) {
  try {
    if (!enabled() || !path || path.length < 2) return;
    const endpoints = [path[0].from,path.at(-1).to].map(id=>id.toLowerCase());
    const ids = new Set(path.slice(0,-1).map(e=>e.to.toLowerCase()));
    for (const id of ids) {
      if (endpoints.includes(id) || pending.size>=24) continue;
      const timer=setTimeout(async()=>{
        pending.delete(timer);
        try {
          if(!enabled())return;
          const day=new Date().toISOString().slice(0,10);
          const budget=JSON.parse(localStorage.getItem("githop.allowance") || "{}");
          const seen=budget.day===day ? budget.seen : [];
          if(seen.length>=24 || seen.includes(id))return;
          localStorage.setItem("githop.allowance",JSON.stringify({day,seen:[...seen,id]}));
          await fetch("/connectors",{
            method:"POST",headers:{"Content-Type":"application/json"},
            body:JSON.stringify(id),referrerPolicy:"no-referrer"
          });
        } catch { /* Optional metrics never block a search. */ }
      }, 2500 + Math.random()*17500);
      pending.add(timer);
    }
  } catch { /* Storage unavailable: fail closed. */ }
}
