import {automated,sourceOf,visitType} from "./audience.js";

const marker="githop.lastActiveDay";
let engaged=false, countedDay;
const pending=[];
export function excludedBrowser() {
  return navigator.webdriver || automated(navigator.userAgent) ||
    navigator.globalPrivacyControl || navigator.doNotTrack==="1" ||
    !!localStorage.getItem("githop.optout");
}
function allowed(){
  try { return location.origin==="https://githop.app" && !excludedBrowser(); }
  catch { return false; }
}
function send(event) {
  return fetch("/events", {
    method:"POST",credentials:"omit",referrerPolicy:"no-referrer",keepalive:true,
    headers:{"Content-Type":"application/json","X-GitHop-Activity":"2"},
    body:JSON.stringify({event})
  }).catch(()=>null);
}
function countDay(){
  const day=new Date().toISOString().slice(0,10);
  if(day===countedDay)return;
  countedDay=day;
  const count=async()=>{
    if(!allowed())return;
    const kind=visitType(localStorage.getItem(marker),day);
    if(!kind)return;
    const response=await send("visitor:"+kind+":"+sourceOf(document.referrer));
    if(response?.ok && allowed())localStorage.setItem(marker,day);
    else countedDay=undefined;
  };
  (navigator.locks ? navigator.locks.request(marker,count) : count()).catch(()=>{countedDay=undefined});
}
function interact(e){
  if(e.target?.id==="optout" || !e.isTrusted || document.visibilityState!=="visible" || document.prerendering || !allowed())return;
  engaged=true;
  countDay();
  for(const event of pending.splice(0))send(event);
}
if(typeof document!=="undefined" && typeof location!=="undefined"){
  try {
    // An explicit test link persists the existing opt-out across pages.
    if(location.hash==="#testing"){
      localStorage.setItem("githop.optout","1");
      localStorage.removeItem(marker);
      history.replaceState(null,"",location.pathname+location.search);
    }
    if(allowed())for(const type of ["pointerdown","keydown","click","wheel","touchstart"])
      document.addEventListener(type,interact,{capture:true,passive:true});
  } catch {}
}
export function track(event) {
  if(!allowed())return;
  if(!engaged){
    if(pending.length<16)pending.push(event);
    return;
  }
  countDay();
  send(event);
}

// Static featured routes bypass the worker. Only worker results have a count.
// Bound the histogram even if a future discovery strategy changes its ceiling.
export function searchEvent(found, githubRequests, precomputed = false, reason) {
  const calls = Math.min(20, githubRequests ?? 0);
  if (!found) {
    if (githubRequests === undefined) return "route:miss:unknown";
    return "route:miss:" + calls + (reason ? ":" + reason : "");
  }
  if (calls) return "route:found:" + calls;
  return precomputed || githubRequests === undefined ? "route:index:0" : "route:cache:0";
}
