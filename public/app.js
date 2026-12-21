import { shareLinks, pngExport } from "./share.js";
import { comparison, routeKey, selectedPath } from "./compare.js";
import { countPath, suggestProject } from "./board.js";
import { awards, showCollection } from "./awards.js";
import { paintCard } from "./cards.js";
import { lookup } from "./search.js";
import { showSponsors, sponsors } from "./sponsor.js";
showSponsors(sponsors);
import { track } from "./metrics.js";
const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);

const clean = (value) => value.trim().replace(/^@/, "");
const valid = (value) => /^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/i.test(value);
const display = (id) => id.toLowerCase() === "torvalds" ? "Linus Torvalds" : "@" + id;
let target = clean(params.get("b") ?? params.get("target") ?? "torvalds");
$("b").value = target;
const score = params.get("beat") ?? params.get("score");
let beat =
  /^\d+$/.test(score) && Number.isSafeInteger(Number(score))
    ? Number(score)
    : null;
const hops = (n) => n + " hop" + (n === 1 ? "" : "s");
const description = document.querySelector("#intro p");
const defaultDescription = description.textContent;
const title = document.querySelector("#intro h1");
const defaultTitle = title.textContent;
function resetPrompt() {
  beat = null;
  title.textContent = defaultTitle;
  description.textContent = defaultDescription;
}
if (valid(target) && beat !== null)
  description.textContent = "Your friend reached " + display(target) + " in " + hops(beat) + ". Can you beat that?";
else if (valid(target) && params.has("b") && !params.has("a")) {
  title.textContent = "How close are you to @" + target + "?";
  description.textContent = "Enter your GitHub username to find out.";
}
$("b").addEventListener("input", resetPrompt);
for (const field of [$("a"), $("b")]) {
  // Intercept full profile URLs before maxlength truncates them.
  field.addEventListener("paste", (event) => {
    if (field.readOnly) return;
    const value = event.clipboardData?.getData("text/plain").trim();
    const profile = value?.match(/^(?:https?:\/\/)?(?:www\.)?github\.com\/([a-z0-9-]+)\/?(?:[?#].*)?$/i);
    if (!profile || !valid(profile[1])) return;
    event.preventDefault();
    field.value = profile[1];
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  field.addEventListener("input", () => {
    if (field.value.startsWith("@")) field.value = field.value.slice(1);
    if ($("noPath")) history.replaceState(null, "", "/");
    $("status").textContent = "";
  });
}
$("b").addEventListener("focus", () => $("b").select());
let data,
  serial = 0,
  audio,
  sound = false;
const esc = (s) =>
  String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const image = (id) =>
  '<img alt="" loading="lazy" src="https://github.com/' +
  encodeURIComponent(id) +
  '.png?size=120">';
track("home");

let refreshLegends = () => {};
let loadingLegends;
function legends() {
  return loadingLegends ??= loadLegends();
}
async function loadLegends() {
  try {
    const {legends: list} = await fetch("/legends").then(res => res.json());
    const favorites = ["torvalds","gvanrossum","gaearon","karpathy","ry","dhh"];
    const byId = new Map(list.map(row=>[row[0],row]));
    const entries = favorites.map(id=>byId.get(id)).filter(Boolean);
    entries.push(...list.filter(([id])=>!favorites.includes(id)));
    const grid = $("legendGrid"), more = $("allLegends");
    let expanded = false;
    function highlight() {
      const same = data && data.a.toLowerCase() === clean($("a").value).toLowerCase();
      for (const item of grid.children) {
        const id = item.dataset.id;
        const distance = same ? data.distances?.[id] : undefined;
        item.setAttribute("aria-pressed",id.toLowerCase()===clean($("b").value).toLowerCase());
        item.querySelector("small").textContent = byId.get(id)[2];
        if (Number.isInteger(distance)) {
          const count = document.createElement("strong");
          count.textContent = hops(distance);
          item.querySelector("small").append(" · ", count);
        }
      }
    }
    function render() {
      grid.innerHTML=entries.slice(0,expanded?entries.length:6).map(([id,name,role])=>
        '<button type="button" data-id="'+esc(id)+'">'+image(id)+'<span><b>'+esc(name)+'</b><small>'+esc(role)+'</small></span></button>'
      ).join("");
      highlight();
      more.textContent=expanded?"Show fewer":"Show all "+entries.length;
      more.setAttribute("aria-expanded",expanded);
    }
    more.onclick=()=>{expanded=!expanded;render();};
    grid.onclick=event=>{
      const item=event.target.closest("[data-id]");
      if(!item || $("go").disabled)return;
      if (!$("results").hidden && item.dataset.id.toLowerCase() === target.toLowerCase()) return;
      const switching = !!$("noPath") || !$("results").hidden;
      $("b").value=item.dataset.id;
      if (switching && clean($("a").value)) {
        resetPrompt();
        openedResult = false;
        run($("a").value, null, "", item);
        return;
      }
      $("b").dispatchEvent(new Event("input"));
      if(clean($("a").value)) $("form").requestSubmit();
      else $("a").focus();
    };
    refreshLegends = highlight;
    $("a").addEventListener("input",highlight);
    $("b").addEventListener("input",highlight);
    render();
    $("legends").hidden=false;
  } catch { loadingLegends = null; }
}
async function copy(button, text) {
  try {
    await navigator.clipboard.writeText(text);
    button.textContent = "Copied ✓";
  } catch {
    prompt("Copy this", text);
  }
}

function beep() {
  if (!sound) return;
  audio ??= new AudioContext();
  [392, 523, 784].forEach((f, i) => {
    const o = audio.createOscillator(),
      g = audio.createGain(),
      t = audio.currentTime + i * 0.09;
    o.type = "square";
    o.frequency.value = f;
    g.gain.setValueAtTime(0.035, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.14);
    o.connect(g).connect(audio.destination);
    o.start(t);
    o.stop(t + 0.15);
  });
}
function speaker() {
  $("sound").innerHTML =
    '<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linejoin="round" stroke-width="2"><path d="M3 9h4l5-5v16l-5-5H3z M16 9' +
    (sound ? "q3 3 0 6 M19 6q6 6 0 12" : "l6 6m0-6-6 6") +
    '"/></svg>';
  $("sound").setAttribute("aria-pressed", sound);
}
speaker();
$("sound").onclick = () => {
  sound = !sound;
  speaker();
  beep();
};
function dialog(html) {
  $("content").innerHTML = html;
  $("modal").showModal();
  $("modal").scrollTop = 0;
}
$("close").onclick = () => $("modal").close();
const modeLabel = (m) =>
  ({
    Issues: "Discussed an issue",
    Social: "Follow",
    Orgs: "Shared organization",
    Fixes: "Issue fixes",
    PRs: "PR comments",
    Reviews: "Reviews",
    DNA: "Edited the same line",
    Files: "Edited the same file",
    Tags: "Tag + reply",
  })[m] || m;
const workLabels = {
  Reviews: ["PR reviewed or merged", "PRs reviewed or merged"],
  PRs: ["PR discussion", "PR discussions"],
  Issues: ["issue discussion", "issue discussions"],
  Coauthors: ["co-authored commit", "co-authored commits"],
  DNA: ["same-line edit", "same-line edits"],
  Files: ["shared file edit", "shared file edits"],
  Fixes: ["issue fix", "issue fixes"],
  Tags: ["tag and reply", "tags and replies"],
};
function workSummary(edge) {
  return Object.entries(edge.counts)
    .sort((a, b) => b[1] - a[1])
    .map(([mode, n]) => n + " " + workLabels[mode][n === 1 ? 0 : 1])
    .join(" · ");
}

$("help").onclick = () =>
  dialog(
    '<h2>How GitHop works</h2><p>One connection is one hop. If you reviewed someone’s code and Linus follows them, you’re two hops from Linus.</p>' +
    '<p>GitHop looks for the fewest hops in public GitHub activity. Stronger evidence breaks ties. Select a step to see the source.</p>' +
    '<p>A follow counts toward the follower. Stars don’t count. Private activity and gaps in our sample can hide a path.</p>' +
    '<a class="guide" href="/algorithm">Read the algorithm and scoring rules →</a>',
  );
$("form").onsubmit = (e) => {
  e.preventDefault();
  openedResult = false;
  run($("a").value);
};
function check(id, value) {
  if (valid(value)) return true;
  $("status").textContent = "Enter a GitHub username, like torvalds.";
  $(id).focus();
  return false;
}
$("invite").onclick = () => {
  const me = clean($("a").value);
  if (check("a", me)) invite(me);
};
function invite(me) {
  $("status").textContent = "";
  const url = location.origin + "/?" + new URLSearchParams({ b: me });
  const text = "How many GitHub hops are there between you and @" + me + "?";
  dialog('<h2>Invite a friend</h2><div class="invitePath" aria-hidden="true">' +
    image(me) + '<span></span><b>?</b></div><p>' + esc(text) +
    '</p><p>Send this link so a friend can enter their username and trace a path to you.</p><div class="row actions">' +
    (navigator.share ? '<button class="primary" id="sendInvite">Share invite</button>' : '') +
    '<button id="copyInvite">Copy invite link</button></div>');
  $("copyInvite").onclick = () => copy($("copyInvite"), url);
  if ($("sendInvite")) $("sendInvite").onclick = () =>
    navigator.share({text, url}).catch((e) => {
      if (e.name !== "AbortError") $("copyInvite").focus();
    });
}
function showForm() {
  $("results").hidden = true;
  $("results").replaceChildren();
  document.body.classList.remove("answered");
  $("intro").hidden = false;
  if ($("legends").parentNode !== $("intro")) $("sample").before($("legends"));
}
async function run(value, guess = null, via = "", legend = null) {
  const a = clean(value);
  const b = clean($("b").value);
  if (!check("a", a) || !check("b", b)) return;
  $("b").value = b;
  $("a").readOnly = $("b").readOnly = true;
  $("invite").disabled = true;
  const n = ++serial;
  $("a").value = a;
  if (!legend) $("status").textContent = "Tracing connections to " + display(b) + "…";
  $("form").setAttribute("aria-busy", "true");
  $("go").disabled = true;
  // Mark the clicked button without resizing the result or moving the grid.
  legend?.setAttribute("aria-busy", "true");
  if (legend) $("results").inert = true;
  track("search");
  try {
    const result = await lookup(a, b, n, (msg) => {
      if (!legend && n === serial) $("status").textContent = msg;
    });
    if (n !== serial) return;
    data = result;
    target = Object.keys(result.paths).find((id) => id.toLowerCase() === b.toLowerCase()) ?? b;
    $("b").value = target;
    const paths = [result.paths[target], ...(result.alternatives ?? [])];
    const chosen = openedResult && selectedPath(paths,via,location.hash);
    const selected = chosen || paths[0];
    $("results").inert = false;
    show(selected, guess, !!legend);
    if (!openedResult && result.communityEligible) {
      countPath(selected);
      if (!legend) suggestProject(result.resourceHints ?? result.orgHints);
    }
  } catch (e) {
    if (n === serial) {
      showForm();
      const status = $("status");
      status.textContent = e.message;
      if (!["missing","deleted","excluded","invalid"].includes(e.code)) {
        const retry = document.createElement("button");
        retry.type = "button";
        retry.textContent = "Try again";
        retry.className = "retryLookup";
        retry.onclick = () => $("form").requestSubmit();
        status.append(" ",retry);
      }
      const failed = e.message.toLowerCase().includes("@" + b.toLowerCase() + ".");
      $(failed ? "b" : "a").focus();
    }
  } finally {
    legend?.removeAttribute("aria-busy");
    if (n === serial) {
      $("results").inert = false;
      $("form").removeAttribute("aria-busy");
      $("go").disabled = $("invite").disabled = false;
      $("a").readOnly = $("b").readOnly = false;
    }
  }
}
function routeMarkup(login, path) {
  const node = (a) =>
    '<a class="node" href="https://github.com/' +
    encodeURIComponent(a) +
    '" target="_blank" rel="noopener">' +
    image(a) +
    "@" +
    esc(a) +
    "</a>";
  const shortProof = (e) => {
    const match = e.url.match(/^([^/]+\/[^/]+)\/(?:issues|pull)\/(\d+)/);
    const text = match
      ? match[1] + " #" + match[2]
      : e.m === "Orgs"
        ? "@" + e.t
        : e.m === "Social"
          ? e.t
          : e.t;
    return '<span class="inspect">' + esc(text) + "</span>";
  };
  const steps = path
    .map(
      (e, i) =>
        '<button class="step" data-step="' +
        i +
        '"><span class="step-meta"><strong>' +
        (e.counts ? workSummary(e) : modeLabel(e.m)) +
        "</strong></span>" +
        shortProof(e) +
        "</button>" +
        node(e.to),
    )
    .join("");

  return node(login) + steps;
}
const source = (url, name) =>
  '<a target="_blank" rel="noopener" href="' +
  "https://github.com/" +
  esc(url) +
  '">' +
  esc(name) +
  "</a>";
function evidence({ m, t, url, url2 }) {
  const text =
    m === "Orgs"
      ? "Both publicly belong to @" + t
      : m === "Files"
        ? "Both edited " + t
        : m === "DNA"
          ? "Changed the same line in " + t
          : t.replace(/([\w.-]+\/[\w.-]+)\/(?:pull|issues)\/(\d+)/, "$1 #$2");
  return (
    source(url, text) +
    (url2
      ? " · " +
        source(
          url2,
          m === "Tags"
            ? "Later comment"
            : m === "Fixes"
              ? "Issue"
              : m === "DNA"
                ? "Earlier commit"
                : "Other source",
        )
      : "")
  );
}
function bindSteps(r, path) {
  r.querySelectorAll("[data-step]").forEach(
    (btn) =>
      (btn.onclick = () => {
        const edge = path[+btn.dataset.step];
        dialog(
          "<h2>" +
            (edge.workCount > 1 ? "Shared work" : modeLabel(edge.m)) +
            "</h2><p>@" +
            esc(edge.from) +
            " → @" +
            esc(edge.to) +
            (edge.counts ? "</p><p>" + workSummary(edge) : "") +
            "</p>" +
            [edge, ...edge.examples]
              .map(
                (e) =>
                  '<div class="proof">' +
                  (edge.workCount > 1
                    ? "<strong>" + modeLabel(e.m) + "</strong>"
                    : "") +
                  evidence(e) +
                  "</div>",
              )
              .join("") +
            (edge.workCount > 4 ? "<p>Showing four examples.</p>" : ""),
        );
      }),
  );
}
const examples = [
  ["defunkt", "Chris Wanstrath", "GitHub co-founder"],
  ["ry", "Ryan Dahl", "Node.js creator"],
  ["bagder", "Daniel Stenberg", "curl creator"],
  ["brendaneich", "Brendan Eich", "JavaScript creator"],
];
let sampleIndex = 0;
async function sample() {
  const [id, name, role] = examples[sampleIndex];
  $("refresh").disabled = true;
  try {
    const result = await fetch("/featured/" + id + ".json?linus=5").then((r) =>
      r.json(),
    );
    const path = result.paths.torvalds;
    if (!path?.length) return;
    const box = $("samplePath");
    box.innerHTML =
      '<div class="sampleText">' +
      esc(name) +
      ", " +
      esc(role) +
      ' · <a id="example" href="/?a=' +
      id +
      '">' +
      hops(path.length) +
      '</a></div><div class="route">' +
      routeMarkup(id, path) +
      "</div>";
    bindSteps(box, path);
    $("sample").hidden = false;
  } catch {
    /* The example is optional. */
  } finally {
    $("refresh").disabled = false;
  }
}
$("refresh").onclick = () => {
  sampleIndex = (sampleIndex + 1) % examples.length;
  sample();
};
function guessScreen(a) {
  const screen = document.createElement("section");
  screen.id = "guessScreen";
  $("intro").before(screen);
  $("intro").hidden = true;
  const person = (id) => '<div>' + image(id) + '<strong>@' + esc(id) + '</strong></div>';
  screen.innerHTML =
    '<h1>How many hops?</h1>' +
    '<div class="guessPair">' + person(a) + '<span aria-hidden="true">?</span>' + person(target) + '</div>' +
    '<p>Each hop links two people through public GitHub activity. Guess the distance between these two.</p>' +
    '<div class="choices">' + [1,2,3,4,5,6].map(n =>
      '<button class="outline" aria-label="' + (n === 6 ? '6 or more hops' : hops(n)) + '" value="' + n + '">' +
      n + (n === 6 ? '+' : '') + '</button>').join("") +
    '</div><button class="guide" value="0">Just show me the path</button>';
  screen.onclick = (event) => {
    const button = event.target.closest("button");
    if (!button) return;
    screen.remove();
    $("intro").hidden = false;
    run(a, Number(button.value), params.get("via"));
  };
}

function verdict(guess, count) {
  if (!guess) return "";
  if (guess === count || (guess === 6 && count >= 6)) return "You got it!";
  if (guess === 6) return "You guessed 6+. They’re closer than you thought.";
  const gap = Math.abs(count - guess);
  return "You guessed " + guess + ". " + (gap === 1 ? "Just one hop off!" : "Off by " + hops(gap) + ".");
}

function reveal(container) {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const entries = container.querySelectorAll(".route > *");
  const interval = Math.min(95, 850 / Math.max(1, entries.length - 1));
  entries.forEach((item, i) => {
    item.style.setProperty("--delay", i * interval + "ms");
    item.classList.add("arrive");
  });
  const score = container.querySelector("#answer em");
  score.style.setProperty("--delay", (entries.length - 1) * interval + "ms");
  score.classList.add("land");
}

function comparePaths(paths, selected) {
  const rows = comparison(paths).map(({focus,chain}, i) => {
    const title = focus ? "Via @"+focus : "Direct connection";
    const details = chain.length>1
      ? chain.map(id=>id===focus ? "<em>"+esc(id)+"</em>" : esc(id)).join(" → ")
      : modeLabel(paths[i].at(-1).m);
    return '<button class="pathChoice" data-choice="' + i + '" aria-pressed="' +
      (i === selected) + '">' + image(focus||target) +
      '<span><strong>' + esc(title) + '</strong><small>' + details +
      '</small></span><b>' + hops(paths[i].length) + '</b></button>';
  });
  dialog('<div class="compare"><h2>Compare paths</h2><p>@' +
    esc(data.a) + ' → @' + esc(target) + '</p>' + rows.join("") + '</div>');
  $("content").querySelectorAll(".pathChoice").forEach(button => {
    button.onclick = () => {
      $("modal").close();
      const next = Number(button.dataset.choice);
      if (next !== selected) show(paths[next], null);
    };
  });
}

function show(path, guess, switching = false) {
  const sameEmpty = switching && !!$("noPath");
  const sameResult = switching && !$("results").hidden;
  const r = $("results");
  const paths = [data.paths[target], ...(data.alternatives ?? [])];
  const index = paths.indexOf(path);
  const url = new URLSearchParams({ a: data.a, b: target });
  const fragment = index > 0 ? "#route=" + routeKey(path) : "";
  history.replaceState(null, "", "/?" + url + fragment);
  refreshLegends();
  if (!path) {
    showForm();
    track("empty");
    const hint = data.noPublicOrgs
      ? "We didn’t find a public route yet. Try someone you’ve worked with, or pick another developer below."
      : "Try a teammate or pick another developer below. A new pull request could open your next path.";
    const status = $("status");
    status.innerHTML = '<div id="noPath"><svg aria-hidden="true" width="34" height="20" viewBox="0 0 34 20" fill="none" stroke="currentColor" stroke-width="2"><circle cx="5" cy="10" r="4"/><path stroke-dasharray="3 3" d="M10 10h15"/><circle cx="29" cy="10" r="4"/></svg>' +
      '<div><h2>No path to ' + esc(display(target)) + ' yet</h2><p>' + hint + '</p>' +
      '<a id="firstIssue" href="https://goodfirstissue.dev/" target="_blank" rel="noopener">Find a good first issue ↗</a></div></div>';
    $("firstIssue").onclick = () => track("issue_open");
    if ($("legends").hidden) legends();
    if (!sameEmpty) status.scrollIntoView({block:"nearest"});
    return;
  }
  $("status").textContent = "";
  $("intro").hidden = true;
  r.hidden = false;
  if (!sameResult) r.after($("legends"));
  legends();
  document.body.classList.add("answered");
  const visiting = openedResult || guess !== null;
  const reset = '<button id="again">' + (visiting ? "Try my username" : "Edit usernames") + '</button>';
  beep();
  const message = guess !== null ? verdict(guess, path.length) : !path.length
    ? "That’s the same GitHub account."
    : beat === null
      ? ""
      : beat === path.length
        ? "You tied your friend!"
        : hops(Math.abs(path.length - beat)) +
          (path.length < beat
            ? " closer than your friend!"
            : " more than your friend.");
  r.innerHTML =
    '<div class="summary"><div class="handle">@' +
    esc(data.a) +
    '</div><h2 id="answer" tabindex="-1"><em>' +
    hops(path.length) +
    "</em> to " + esc(display(target)) + "</h2>" +
    (message ? "<p>" + message + "</p>" : "") +
    (data.partial
      ? "<p>GitHub returned only part of the activity.</p>"
      : "") +
    '<div class="resultActions">' +
    (visiting ? '<button class="primary" id="tryMine">How close am I?</button>' : "") +
    '<button class="' + (visiting ? 'outline' : 'primary') + '" id="share">Share result</button>' +
    (visiting ? "" : reset) + '</div>' +
    (paths.length > 1 && guess === null && beat === null
      ? '<button id="different">Compare ' + paths.length + ' paths <span aria-hidden="true">→</span></button>' : "") +
    '</div><div class="trailCard"><div class="route">' +
    routeMarkup(data.a, path) +
    "</div>" +
    (path.length
      ? '<div class="tip">Select a connection to see the evidence.</div>'
      : "") +
    "</div>";
  bindSteps(r, path);
  $("share").onclick = () => share(path);
  if ($("different")) $("different").onclick = () => comparePaths(paths, index);
  if (!switching) reveal(r);
  if (data.progress) {
    const items = awards(data.progress);
    const button = document.createElement("button");
    button.className = "awardLink";
    button.id = "awards";
    const earned = items.filter(item => item.earned);
    button.textContent = earned.length ? "★ " + earned.length + " earned" : "Achievements";
    button.setAttribute("aria-label", "Achievements for @" + data.a + ", " + earned.length + " earned on this graph");
    button.onclick = () => showCollection(dialog,data.a,items);
    r.querySelector(".summary").append(button);
  }
  ($("again") || $("tryMine")).onclick = () => {
    history.replaceState(null, "", visiting ? "/?b=" + encodeURIComponent(target) : "/");
    showForm();
    if (!visiting && $("sample").hidden) sample();
    if ($("legends").hidden) legends();
    resetPrompt();
    if (visiting) {
      title.textContent = "How close are you to @" + target + "?";
      description.textContent = "Enter your GitHub username to find out.";
    }
    $("a").value = visiting ? "" : data.a;
    refreshLegends();
    $(visiting ? "a" : "b").focus();
    scrollTo(0, 0);
  };
  if (!sameResult || $("answer").getBoundingClientRect().top < 0) {
    $("answer").focus({ preventScroll: true });
    scrollTo(0, 0);
  }
}
// Fetch only the visible portraits, on demand. Never block sharing on an avatar.
function portrait(login) {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.referrerPolicy = "no-referrer";
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = "https://avatars.githubusercontent.com/" + encodeURIComponent(login) + "?size=400";
  });
}

function share(path) {
  track("share_open");
  const all = [data.a, ...path.map(e => e.to)];
  const names = all.length > 7 ? [...all.slice(0, 3), "…", ...all.slice(-3)] : all;
  const portraits = new Map();
  const url = location.href;
  const challenge = "@" + data.a + " is " + hops(path.length) + " from " +
    display(target) + ". How close are you?\n" + location.origin + "/?" +
    new URLSearchParams({ b: target, beat: path.length });
  const canCopy = window.ClipboardItem && navigator.clipboard?.write;
  const native = !!navigator.share;
  function icon(d) {
    return '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"><path d="'+d+'"/></svg>';
  }
  const imageButton = canCopy ? '<button id="imageCopy" class="outline">'+icon("M8 8h12v13H8zM4 16H3V3h12v1")+'Copy image</button>' : '';
  dialog(
    '<div class="shareSheet"><h2>Share your route</h2>' +
    (path.length ? '<div class="shareModes" role="group" aria-label="What friends see"><button id="routeMode">Show route</button>' +
      '<button id="guessMode">Let friends guess</button></div>' : "") +
    '<canvas id="preview" role="img" width="1200" height="630"></canvas>' +
    '<div class="cardTools"><div class="designs" aria-label="Card design" role="group">' +
    ["Ticket","Transit"].map(name => '<button data-design="'+name+'"><i aria-hidden="true"></i>'+name+'</button>').join("") +
    '</div><button id="save" aria-label="Download PNG">'+icon("M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4")+'PNG</button></div>' +
    '<div class="shareRow">' +
    (native ? '<button id="native" class="primary">'+icon("M12 15V2m-5 5 5-5 5 5M5 10H3v11h18V10h-2")+'Share…</button>' : '') +
    '<button class="'+(native?'outline':'primary')+'" id="link">'+icon("M10 13a5 5 0 0 0 7 0l4-4a5 5 0 0 0-7-7l-2 2M14 11a5 5 0 0 0-7 0l-4 4a5 5 0 0 0 7 7l2-2")+'Copy link</button>' +
    (native ? '' : imageButton) + '</div>' +
    '<div class="shareFoot"><a id="postX" title="Open a draft with the link. Paste the copied image to include it." target="_blank" rel="noopener noreferrer">Post on X ↗</a>' +
    (native ? imageButton : '') +
    '<button id="moreShare" aria-expanded="false" aria-controls="extraShare">More ⋯</button></div>' +
    '<div id="extraShare" hidden><button id="caption">Copy caption</button><button id="copy">Copy challenge</button>' +
    '<button id="inviteMe">Invite a friend to reach @' + esc(data.a) + '</button></div>' +
    '<div id="shareStatus" role="status"></div></div>'
  );
  const preview = $("preview"), modal = $("modal"), save = $("save");
  const status = $("shareStatus"), styles = $("content").querySelectorAll("[data-design]");
  let guessing = false, design = "Ticket", links, timer, feedback, frame;
  const active = () => preview.isConnected && modal.open;
  const png = pngExport(canvas => paintCard(canvas, names, path.length, portraits, guessing, 2400, design));
  function notice(text) {
    clearTimeout(feedback);
    status.textContent = text;
    if (text) feedback = setTimeout(() => status.textContent = "", 2600);
  }
  function draw() {
    if (!active()) return;
    paintCard(preview, names, path.length, portraits, guessing,
      Math.max(1, Math.round(preview.clientWidth * Math.min(3, Math.max(2, devicePixelRatio)))), design);
  }
  function update() {
    png.reset();
    clearTimeout(timer);
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(draw);
    timer = setTimeout(() => { if (active()) png.get().catch(() => png.reset()); }, 220);
  }
  function select(mode, style) {
    guessing = mode;
    design = style;
    notice("");
    links = shareLinks(url, data.a, target, path.length, guessing);
    $("postX").href = links.intent;
    if (path.length) {
      $("routeMode").setAttribute("aria-pressed", !mode);
      $("guessMode").setAttribute("aria-pressed", mode);
    }
    for (const button of styles) button.setAttribute("aria-pressed",button.dataset.design === design);
    $("copy").hidden = $("inviteMe").hidden = mode;
    preview.setAttribute("aria-label", mode ? links.text : hops(path.length) + " · " + all.join(" → "));
    update();
  }
  if (path.length) {
    $("routeMode").onclick = () => select(false, design);
    $("guessMode").onclick = () => select(true, design);
  }
  for (const button of styles) button.onclick = () => select(guessing, button.dataset.design);
  const resize = new ResizeObserver(draw);
  resize.observe(preview);
  function cleanup() {
    clearTimeout(timer);
    clearTimeout(feedback);
    cancelAnimationFrame(frame);
    resize.disconnect();
    png.reset();
    modal.removeEventListener("close", cleanup);
    if (preview.isConnected) preview.closest(".shareSheet").remove();
  }
  modal.addEventListener("close", cleanup);
  select(false, design);
  document.fonts.ready.then(() => { if (active()) update(); });
  for (const name of new Set(names)) {
    if (name === "…") continue;
    portrait(name).then(img => {
      if (!img || !active()) return;
      portraits.set(name, img);
      if (design === "Transit" || name === data.a || name === target) update();
    });
  }
  async function file() {
    const filename = "GitHop-" + data.a + "-" + target + "-" + design + (guessing ? "-guess" : "") + ".png";
    return new File([await png.get()], filename, {type:"image/png"});
  }
  save.onclick = async () => {
    try {
      const image = await file();
      const a = document.createElement("a");
      a.download = image.name;
      a.href = URL.createObjectURL(image);
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 30000);
    } catch { png.reset(); notice("Couldn’t save the PNG. Try copying the link."); }
  };
  const message = () => links.text + "\n" + links.url;
  if (native) $("native").onclick = async () => {
    const payload = {text:links.text, url:links.url};
    try {
      if (navigator.canShare) {
        const text = message();
        const image = await file().catch(() => null);
        if (!active()) return;
        const card = {files:[image], text};
        if (image && navigator.canShare(card)) return await navigator.share(card);
      }
      await navigator.share(payload);
    } catch (error) {
      if (error.name !== "AbortError") notice("Sharing unavailable. Try Copy link.");
    }
  };
  if (canCopy) $("imageCopy").onclick = async () => {
    try {
      await navigator.clipboard.write([new ClipboardItem({ "image/png":png.get() })]);
      notice("Image copied");
    } catch { notice("Can’t copy the image. Use PNG to save it."); }
  };
  async function copyText(text, label) {
    try {
      await navigator.clipboard.writeText(text);
      notice(label);
    } catch { prompt("Copy this", text); }
  }
  $("moreShare").onclick = () => {
    const extra = $("extraShare");
    extra.hidden = !extra.hidden;
    $("moreShare").setAttribute("aria-expanded", !extra.hidden);
    if (!extra.hidden) extra.scrollIntoView({block:"nearest"});
  };
  $("inviteMe").onclick = () => { cleanup(); invite(data.a); };
  $("caption").onclick = () => copyText(guessing ? message() :
    all.map(name => "@" + name).join(" → ") + "\n" + hops(path.length) + " on GitHop\n" + links.url,
    "Caption copied");
  $("link").onclick = () => copyText(links.url, guessing ? "Guess link copied" : "Route link copied");
  $("copy").onclick = () => copyText(challenge, "Challenge copied");
}

const login = params.get("a") || params.get("linus");
let openedResult = Boolean(login);
if (login && params.get("guess") === "1" && valid(clean(login)) && valid(target)
  && clean(login).toLowerCase() !== target.toLowerCase()) {
  resetPrompt();
  guessScreen(clean(login));
} else if (login) run(login, null, params.get("via"));
else if (!params.has("b") && beat === null) { legends(); sample(); }
