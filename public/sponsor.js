import { track } from "./metrics.js";
// UTC dates. Supply a local PNG with a transparent background.
// Example: { slot:1, name:"Example", url:"https://example.org/", logo:"example",
//   darkLogo:"example-dark", start:"2027-01-01", end:"2027-02-01" }
export const sponsors = [];

export function activeSponsor(item, day = new Date().toISOString().slice(0,10)) {
  if (!item || typeof item.name!=="string" || !item.name.trim() || item.name.length>48) return;
  for (const d of [item.start,item.end]) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || !Number.isFinite(Date.parse(d)) ||
        new Date(d).toISOString().slice(0,10)!==d) return;
  }
  if (day<item.start || day>=item.end) return;
  let url;
  try { url = new URL(item.url); } catch { return; }
  if (url.protocol!=="https:" || url.username || url.password) return;
  const asset = name => typeof name==="string" && /^[a-z0-9-]{1,64}$/.test(name)
    ? "/partners/"+name+".png" : null;
  return {slot:item.slot,name:item.name.trim(),url:url.href,logo:asset(item.logo),dark:asset(item.darkLogo)};
}

export function activeSponsors(items, day) {
  const slots=new Map();
  for(const item of items){
    const brand=activeSponsor(item,day);
    if(brand && Number.isInteger(brand.slot) && brand.slot>=1 && brand.slot<=32 && !slots.has(brand.slot))
      slots.set(brand.slot,brand);
  }
  return [...slots.values()];
}

export function showSponsors(items, day) {
  const brands=activeSponsors(items,day);
  if (!brands.length) return;
  const slot=document.querySelector("#boardPartner, #contactPartner");
  const footer=document.querySelector('footer a[href="/contact"]');
  if (!slot && !footer) return;
  const credit=document.createElement("div");
  credit.className="sponsorCredit";
  credit.append("Sponsored by ");
  for(const brand of brands) addLink(credit,brand);
  if(slot){slot.replaceChildren(credit);slot.hidden=false}
  else footer.before(credit);
}

function addLink(credit,brand) {
  const link=document.createElement("a");
  link.href=brand.url;
  link.rel="sponsored noopener noreferrer";
  link.referrerPolicy="no-referrer";
  link.target="_blank";
  link.textContent=brand.name+" ↗";
  if (brand.logo) {
    const logo=new Image();
    logo.alt="";
    const update=()=>{logo.src=document.documentElement.dataset.theme==="dark" && brand.dark ? brand.dark : brand.logo};
    logo.onload=()=>{link.replaceChildren(logo);logo.alt=brand.name};
    logo.onerror=()=>{link.textContent=brand.name+" ↗"};
    new MutationObserver(update).observe(document.documentElement,{attributes:true,attributeFilter:["data-theme"]});
    update();
  }
  link.addEventListener("click",()=>track("sponsor_click:"+brand.slot));
  credit.append(link);
  // Count only a loaded credit that crosses the viewport threshold.
  if ("IntersectionObserver" in window) {
    const seen=new IntersectionObserver(entries=>{
      if(entries.some(entry=>entry.intersectionRatio>=0.5)) {
        track("sponsor_view:"+brand.slot);
        seen.disconnect();
      }
    },{threshold:0.5});
    seen.observe(link);
  }
}
