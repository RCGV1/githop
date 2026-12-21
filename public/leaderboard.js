import { bindUsername, username, validUsername } from "./username.js";
import "./board.js";
import { showAward, connectorAward } from "./awards.js";
import { showSponsors, sponsors } from "./sponsor.js";
showSponsors(sponsors);
const $ = id => document.getElementById(id);
const form = $("checkCount"), status = $("myCount");
bindUsername(form.elements[0]);
let period = "all", sequence = 0, refreshId = 0;
const number = new Intl.NumberFormat("en-US");
function entry({login,hits}, rank, feature) {
  const a=document.createElement("a");
  a.href="/?b="+encodeURIComponent(login);
  a.title="Find your path to @"+login;
  a.setAttribute("aria-label","Rank "+rank+", "+hits+" or more appearances. "+a.title);
  a.innerHTML='<span class="place"></span><img alt=""><b></b><span class="points"></span>';
  a.firstChild.textContent=rank;
  a.dataset.rank=rank;
  const img=a.querySelector("img");
  img.src="https://avatars.githubusercontent.com/"+encodeURIComponent(login)+"?size="+(feature?96:72);
  img.referrerPolicy="no-referrer";
  a.querySelector("b").textContent="@"+login;
  a.lastChild.textContent=number.format(hits)+"+";
  return a;
}
async function refresh() {
  const id=++refreshId;
  const podium=$("podium"), list=$("rankingList"), notice=$("boardStatus");
  notice.setAttribute("aria-busy","true");
  if (!list.children.length && !podium.children.length && !notice.querySelector("strong")) notice.textContent="Loading rankings…";
  function clearRows() {
    podium.replaceChildren();
    list.replaceChildren();
    $("standings").hidden=true;
    notice.removeAttribute("aria-busy");
  }
  try {
    const res=await fetch("/connectors?period="+period,{referrerPolicy:"no-referrer"});
    if(!res.ok)throw Error();
    const rows=await res.json();
    if(id!==refreshId)return;
    clearRows();
    $("periods").hidden=period==="all" && !rows.length;
    $("updated").hidden=false;
    if(!rows.length){
      notice.replaceChildren($("emptyBoard").content.cloneNode(true));
      if(period!=="all"){
        notice.querySelector("strong").textContent="No rankings for these "+(period==="week"?"7":"30")+" days";
        notice.querySelector("p").textContent="Nobody reached 10 appearances in this period. Try All time.";
      }
      return;
    }
    notice.textContent="";
    $("standings").hidden=false;
    podium.hidden=false;
    let rank=0;
    rows.forEach((row,i)=>{
      if(i===0 || rows[i-1].hits!==row.hits) rank=i+1;
      const featured=rank<=3;
      (featured?podium:list).append(entry(row,rank,featured));
    });
  } catch {
    if(id!==refreshId)return;
    clearRows();
    $("updated").hidden=true;
    notice.textContent="Rankings are temporarily unavailable. Try again later.";
  }
}
$("close").onclick=()=>$("modal").close();
function dialog(html) {
  $("content").innerHTML=html;
  $("modal").showModal();
}
async function check() {
  const id=++sequence;
  const login=username(form.elements[0].value);
  if(!validUsername(login)){status.textContent="Enter a GitHub username.";return;}
  status.textContent="Checking…";
  try {
    const res=await fetch("/connectors?"+new URLSearchParams({period,login}),{referrerPolicy:"no-referrer"});
    if(id!==sequence)return;
    if(res.status===400){status.textContent="Try a personal GitHub username.";return;}
    if(!res.ok)throw Error();
    const {hits}=await res.json();
    if(id!==sequence)return;
    status.textContent=hits?"@"+login+" has "+number.format(hits)+"+ appearances.":"No published count for @"+login+". Counts start at 10 appearances and exclude today.";
    const invite=document.createElement("button");
    invite.className="guide";
    invite.textContent="Copy invite link for @"+login;
    invite.onclick=async()=>{
      const url=location.origin+"/?b="+encodeURIComponent(login);
      try {await navigator.clipboard.writeText(url);invite.textContent="Copied ✓";}
      catch {prompt("Copy your link",url);}
    };
    status.append(invite);
    const connector=connectorAward(hits);
    if(connector){
      const button=document.createElement("button");
      button.className="guide";button.textContent="Share The Connector";
      button.onclick=()=>showAward(dialog,login,connector);
      status.append(" ",button);
    }
  } catch {if(id===sequence)status.textContent="Couldn’t check right now.";}
}
const buttons=document.querySelectorAll("[data-period]");
function select(value) {
  period=value;
  refresh();
  ++sequence;
  status.replaceChildren();
  for(const button of buttons)button.setAttribute("aria-pressed",button.dataset.period===period);
  if($("lookup").open && form.elements[0].value.trim())check();
}
for(const button of buttons)button.onclick=()=>select(button.dataset.period);
$("lookup").ontoggle=()=>{
  if($("lookup").open && !status.textContent && form.elements[0].value.trim())check();
};
form.onsubmit=e=>{e.preventDefault();check();};
form.oninput=()=>{++sequence;status.replaceChildren();};
function view() {
  const [,login]=location.hash.split("/");
  if(login && /^[a-z0-9-]{1,39}$/i.test(login)){
    $("lookup").open=true;
    form.elements[0].value=login;
    $("community").before($("lookup"));
  }
  select("all");
}
window.addEventListener("hashchange",view);
view();
