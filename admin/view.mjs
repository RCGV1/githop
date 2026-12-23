import {sources} from "../public/audience.js";
const labels={github:"GitHub",hn:"Hacker News",reddit:"Reddit",x:"X",linkedin:"LinkedIn",
  search:"Search engines",social:"Other social",direct:"Direct or unknown",other:"Other sites"};
const number=n=>Number(n).toLocaleString("en-US");
const rate=d=>d.total?(100*d.found/d.total).toFixed(1)+"%":"—";

export function summarize(rows,now){
  return Array.from({length:7},(_,i)=>{
    const day=new Date(now.getTime()-i*86400000).toISOString().slice(0,10);
    const events=rows.filter(r=>r.day===day);
    const sum=prefix=>events.reduce((n,r)=>n+(r.event.startsWith("v2:"+prefix)?Number(r.hits):0),0);
    const cache=sum("route:cache:");
    const found=cache+sum("route:index:")+sum("route:found:");
    const miss=sum("route:miss:");
    return {day,reported:events.length>0,found,miss,cache,total:found+miss,errors:sum("route_error"),
      visitors:sum("visitor:"),returning:sum("visitor:return:"),
      referrals:sources.map(s=>[labels[s],sum("visitor:return:"+s)+sum("visitor:new:"+s)])
        .filter(([,n])=>n>0).sort((a,b)=>b[1]-a[1]),
      shares:[["Share panel opened",sum("share_open")],["Native handoffs",sum("share_native")],
        ["Text or image copied",sum("share_copy_")],["Downloads started",sum("share_download_start")],
        ["X drafts opened",sum("share_x_open")],["Invites copied or shared",sum("invite_")]]};
  });
}

export function render(rows,g,now){
  const days=summarize(rows,now), t=days[0];
  const peak=Math.max(1,...days.map(d=>d.visitors));
  const metric=(label,value,note)=>`<section><span>${label}</span><strong>${value}</strong><small>${note}</small></section>`;
  const list=items=>items.map(([key,value])=>`<div>${key}<b>${number(value)}</b></div>`).join("");
  return `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="refresh" content="60"><title>GitHop · Private analytics</title>
<style>
*{box-sizing:border-box}body{background:#0d1117;color:#eef3f8;margin:auto;max-width:1060px;padding:24px;font:15px/1.5 system-ui;font-variant-numeric:tabular-nums}
header,div{display:flex;align-items:center;justify-content:space-between;gap:10px}
header{border-bottom:1px solid #303840;padding-bottom:18px;flex-wrap:wrap}
a,strong,header b{color:#86e7ac}a{text-underline-offset:4px}header b{font-size:20px}
h1{font-size:30px;letter-spacing:-1px;margin:30px 0 0}h2{font-size:17px;margin:0 0 12px}
p,small,span{color:#aab7c6}small{display:block;font-size:13px}p{margin:4px 0 20px}
main,aside{display:grid;gap:12px;grid-template-columns:repeat(4,1fr)}aside{grid-template-columns:repeat(3,1fr);margin:12px 0}
section,article{background:#151b23;border:1px solid #29323c;border-radius:12px;padding:20px}
strong{display:block;font-size:clamp(26px,4vw,42px);letter-spacing:-1px}
div{padding:7px 0;font-size:14px;border-top:1px solid #29323c}
progress{width:100%;accent-color:#86e7ac}article{overflow:auto;margin-bottom:14px}
table{width:100%;border-collapse:collapse}th,td{text-align:right;padding:8px;border-top:1px solid #29323c;white-space:nowrap}
td:nth-child(2){background:linear-gradient(90deg,#28483c var(--width),transparent var(--width))}th:first-child,td:first-child{text-align:left;padding-left:0}th{color:#aab7c6;font-weight:500}tbody tr:first-child{color:#86e7ac}
@media(max-width:760px){body{padding:16px}main{grid-template-columns:repeat(2,1fr)}aside{grid-template-columns:1fr}section,article{padding:14px}}
</style><header><b>GitHop  /  Private</b><a href="/cdn-cgi/access/logout">Sign out</a></header>
<h1>Today on GitHop</h1><p>${t.day} · Updated ${now.toISOString().slice(11,19)} UTC · Refreshes every minute</p>
<main>${metric("Active browsers",number(t.visitors),number(t.returning)+" returning")}
${metric("Searches",number(t.total),number(t.cache)+" from cache")}
${metric("Paths found",number(t.found),number(t.miss)+" without a path")}
${metric("Success rate",rate(t),number(t.errors)+" errors excluded")}</main>
<aside><section><h2>Where visitors came from</h2>${list(t.referrals)||"No visits recorded yet"}</section>
<section><h2>Sharing</h2>${list(t.shares)}<small>Handoffs don’t confirm delivery.</small></section>
<section><h2>Connection database</h2>${list([["Active records",g.activeRecords],["Verified sources",g.verified],["Pending",g.pending]])}
<p>Server GitHub calls<br><b>${number(g.requestsToday)} / ${number(g.dailyLimit)}</b>
<progress aria-label="Daily API usage" value="${Number(g.requestsToday)}" max="${Number(g.dailyLimit)}"></progress></p></section></aside>
<article><h2>Past seven days</h2><table><thead><tr><th>Day (UTC)</th><th>Browsers</th><th>Searches</th><th>Found</th><th>Success</th></tr></thead>
<tbody>${days.map(d=>!d.reported?`<tr><td>${d.day}</td><td colspan="4">No reports</td></tr>`:`<tr><td>${d.day}</td><td style="--width:${100*d.visitors/peak}%">${number(d.visitors)}</td><td>${number(d.total)}</td><td>${number(d.found)}</td><td>${rate(d)}</td></tr>`).join("")}</tbody></table></article>
<small>Estimates count active browser profiles once per UTC day. Known bots and marked tests are filtered. <a href="/contact#testing">Exclude my test activity</a></small></html>`;
}
