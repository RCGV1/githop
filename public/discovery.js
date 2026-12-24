import { excluded } from "./accounts.js";
// All network lookups here run in the visitor's browser. Keep the data
// passed to the graph limited to public evidence, never API response bodies.
const user = /^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/i;
const repo = /^[a-z0-9-]+\/[\w.-]+$/i;
const key = (id) => id.toLowerCase();
const account = (u) => u?.type === "User" && validLogin(u.login) && u.login;
const orgGroup = (name) => ["Orgs", name, "orgs/" + name + "/people"];
export const validLogin = (id) =>
  typeof id === "string" && user.test(id) && !excluded(id);
export function discussions(login, items) {
  const edges = [];
  for (const item of items) {
    const owner = account(item.user);
    const url = item.html_url?.match(
      /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+\/(pull|issues)\/\d+)$/,
    );
    if (!owner || key(owner) === key(login) || !url) continue;
    edges.push([
      owner,
      login,
      url[2] === "pull" ? "PRs" : "Issues",
      "Commented on " + url[1],
      url[1],
    ]);
  }
  return edges;
}
export function collaborators(edges, start) {
  const scores = new Map();
  for (const [a, b, m, , url] of edges) {
    if (!["Reviews", "Issues", "PRs"].includes(m)) continue;
    const id = key(a) === key(start) ? b : a;
    if (!validLogin(id)) continue;
    if (!scores.has(id)) scores.set(id, new Set());
    scores.get(id).add(url);
  }
  return [...scores].sort((a, b) => b[1].size - a[1].size).map(([id]) => id);
}
export class ServiceError extends Error {
  constructor(message, code) {
    super(message);
    this.code = code;
  }
}
export function createDiscovery({
  request = fetch,
  now = Date.now,
  cache,
} = {}) {
  const memory = new Map(),
    pending = new Map();
  let blocked = 0,
    chain = Promise.resolve();
  function remember(id, item) {
    if (memory.size >= 64) memory.delete(memory.keys().next().value);
    memory.set(id, item);
  }
  async function cached(id, load) {
    if (pending.has(id)) return pending.get(id);
    const task = (async () => {
      const item = memory.get(id) || (await cache?.get(id));
      if (item && item.until > now()) {
        if (item.missing)
          throw new ServiceError(
            "No GitHub account found for @" + id.split("/").pop() + ".",
            "missing",
          );
        return item.value;
      }
      let entry;
      try {
        const value = await load();
        entry = { value, until: now() + 6 * 3600000 };
      } catch (error) {
        if (error.code !== "missing") throw error;
        entry = { missing: true, until: now() + 300000 };
      }
      remember(id, entry);
      await cache?.set(id, entry);
      if (entry.missing)
        throw new ServiceError(
          "No GitHub account found for @" + id.split("/").pop() + ".",
          "missing",
        );
      return entry.value;
    })().finally(() => pending.delete(id));
    pending.set(id, task);
    return task;
  }
  function limited() {
    return new ServiceError(
      "GitHub is limiting requests on this network. Try again after " +
        new Date(blocked).toLocaleTimeString([], {
          hour: "numeric",
          minute: "2-digit",
          second: "2-digit",
        }) +
        ". The example still works.",
      "limited",
    );
  }
  async function get(path) {
    const pause = await cache?.get("pause");
    if (pause?.until > now()) blocked = Math.max(blocked, pause.until);
    if (blocked > now()) throw limited();
    let r;
    try {
      r = await request("https://api.github.com/" + path, {
        credentials: "omit",
        referrerPolicy: "no-referrer",
        signal: AbortSignal.timeout(9000),
      });
    } catch {
      throw new ServiceError(
        "Couldn’t reach GitHub. Check your connection and try again.",
        "offline",
      );
    }
    if (
      r.status === 403 ||
      r.status === 429 ||
      r.headers.get("x-ratelimit-remaining") === "0"
    ) {
      const reset =
        r.headers.get("x-ratelimit-remaining") === "0"
          ? Number(r.headers.get("x-ratelimit-reset")) * 1000
          : 0;
      blocked = Math.max(
        reset || 0,
        now() + 1000 * (Number(r.headers.get("retry-after")) || 60),
      );
      await cache?.set("pause", { until: blocked });
      if (!r.ok) throw limited();
    }
    // A real account can be absent from GitHub's discussion search.
    // Reject the cache load so the empty result never becomes evidence.
    if (r.status === 422 && path.startsWith("search/issues?")) {
      const details = await r.json().catch(() => null);
      if (Array.isArray(details?.errors) && details.errors.some(e =>
        e?.resource === "Search" && e.field === "q" && e.code === "invalid" &&
        /users cannot be searched/i.test(e.message)))
        throw new ServiceError("GitHub couldn’t search this account’s discussions.", "unsearchable");
    }
    if (r.status === 404 && (path.includes("/followers?") || path.includes("/following?")))
      throw new ServiceError("Account unavailable.", "missing");
    if (!r.ok)
      throw new ServiceError(
        "GitHub couldn’t load this public activity. Please try later.",
        "offline",
      );
    return r.json();
  }
  function queue(id, load) {
    return cached(id, () => {
      const task = chain.then(load);
      chain = task.catch(() => {});
      return task;
    });
  }
  function check(id) {
    if (!validLogin(id))
      throw new ServiceError("Enter a GitHub username.", "invalid");
  }
  async function commentSample(id, sort = "updated", combine = false) {
    check(id);
    // Combine for the first endpoint or an isolated author’s respondent.
    // A person’s own threads are only leads until participants are verified.
    const sample = await queue(sort + "/" + key(id), async () => {
      const q = new URLSearchParams({
        q: "commenter:" + id + (combine ? " OR author:" : " -author:") + id,
        ...(combine ? {advanced_search:"true"} : {}),
        sort,
        per_page: 100,
      });
      const data = await get("search/issues?" + q);
      if (data.incomplete_results || !Array.isArray(data.items))
        throw new ServiceError(
          "GitHub returned incomplete search results. Try again shortly.",
          "partial",
        );
      const items = data.items.map(thread).filter(Boolean);
      return {
        edges: discussions(id, data.items),
        threads: items.filter(t => key(t.owner) !== key(id) && (t.count > 1 || t.merged)),
        authored: combine ? items.filter(t => key(t.owner) === key(id) && (t.count || t.merged)) : undefined,
        full: data.items.length >= 100,
      };
    });
    // Older browser caches contain just the edge list.
    return Array.isArray(sample) ? {edges:sample, threads:[]} : sample;
  }
  async function comments(id, sort) {
    return (await commentSample(id, sort)).edges;
  }
  // Search summaries choose a thread. Only a comment or a verified merge
  // establishes work with its author. Never connect two commenters directly.
  function thread(item) {
    const owner = account(item.user);
    const match = /^https:\/\/github\.com\/([\w-]+\/[\w.-]+)\/(issues|pull)\/([1-9]\d{0,9})$/.exec(item.html_url);
    if (!owner || !match || /^\.+$/.test(match[1].split("/")[1])) return;
    const [, project, kind, number] = match;
    const path = project + "/" + kind + "/" + number;
    const merged = kind === "pull" && !!item.pull_request?.merged_at;
    return {owner, project, number, path, merged, count: Number(item.comments) || 0,
      mode: kind === "pull" ? "PRs" : "Issues"};
  }
  function authored(id) {
    check(id);
    return queue("authored/" + key(id), async () => {
      const params = new URLSearchParams({q:"author:" + id + " is:public", sort:"comments", per_page:100});
      const data = await get("search/issues?" + params);
      if (data.incomplete_results || !Array.isArray(data.items))
        throw new ServiceError("GitHub returned incomplete search results. Try again shortly.", "partial");
      return data.items.map(thread).filter(t => t && key(t.owner) === key(id) && (t.merged || t.count));
    });
  }
  // Text matches only locate public threads. Require GitHub's author field
  // and a separate participant read before making any connection.
  function publicThreads(id) {
    check(id);
    return queue("publicThreads/"+key(id), async () => {
      const params = new URLSearchParams({q:'"'+key(id)+'" in:body,comments is:public',per_page:100});
      const data = await get("search/issues?" + params);
      if (!Array.isArray(data.items) || data.incomplete_results)
        throw new ServiceError("Incomplete public thread search.", "partial");
      return data.items.map(thread).filter(t => t && key(t.owner) === key(id) && (t.count || t.merged));
    });
  }
  function participants(t, merge) {
    const {owner, project, number, path, mode} = t;
    const base = "repos/" + project + "/";
    return queue((merge ? "merge/" : "replies/") + key(path) + "/" + key(owner), async () => {
      if (merge) {
        const pr = await get(base + "pulls/" + number);
        const reviewer = account(pr.merged_by);
        if (!pr.merged || !pr.merged_at || !reviewer || key(reviewer) === key(owner) ||
            account(pr.user) !== owner || pr.base?.repo?.private !== false ||
            pr.html_url !== "https://github.com/" + path) return [];
        return [[owner, reviewer, "Reviews", "Merged " + path, path]];
      }
      const endpoint = base + "issues/" + number;
      const rows = await get(endpoint + "/comments?per_page=100");
      const seen = new Set([key(owner)]), edges = [];
      for (const row of rows) {
        const writer = account(row.user);
        if (!writer || seen.has(key(writer)) || !Number.isSafeInteger(row.id) ||
            row.issue_url !== "https://api.github.com/" + endpoint ||
            row.html_url !== "https://github.com/" + path + "#issuecomment-" + row.id) continue;
        seen.add(key(writer));
        edges.push([owner,writer,mode,"Commented on " + path,path + "#issuecomment-" + row.id]);
      }
      return edges;
    });
  }

  async function followers(id) {
    const users = await get("users/" + id + "/followers?per_page=100");
    return users.map(account).filter(Boolean).map(b => [
      id, b, "Social", "@" + b + " follows @" + id, b + "?tab=following"
    ]);
  }
  // A path starts by going to a follower and ends by coming from
  // someone the destination follows. Never reverse the evidence.
  function boundary(id, atStart) {
    check(id);
    if (atStart) return queue("first/"+key(id), () => followers(id));
    return queue("last/"+key(id), async () => {
      const users=await get("users/"+id+"/following?per_page=100");
      return users.map(account).filter(Boolean).map(other=>[
        other,id,"Social","@"+id+" follows @"+other,id+"?tab=following"
      ]);
    });
  }
  // Reuse normalized public evidence. A cached name, search lead or
  // unconfirmed roster entry never establishes a relationship.
  function localProfiles(entries) {
    const time=now();
    const alive=item=>item?.until>time && !item.missing && item.value;
    // A source lookup and a bridge lookup can both hold the same page.
    // Prefer a newer observation even when that page is now empty.
    const checked=item=>alive(item) ? item.value.followersChecked ?? item.until - 6*3600000 : -Infinity;
    const profiles = [];
    for (const [name,item] of entries) {
      if (!alive(item)) continue;
      const page=/^(first|last|profile|orgs)\/([^/]+)$/.exec(name);
      if (page) {
        const [,kind,id]=page;
        if (!validLogin(id)) continue;
        const value=item.value;
        if (kind==="profile" && (!validLogin(value.a) || key(value.a)!==id)) continue;
        if (kind==="first" && checked(entries.get("profile/"+id))>=checked(item)) continue;
        const newer=kind==="profile" && checked(entries.get("first/"+id))>checked(item);
        const list=kind==="profile" ? value.edges : value;
        const anchor=kind==="last" ? 1 : 0;
        const edges=newer || kind==="orgs" || !Array.isArray(list) ? [] : list.filter(e=>
          Array.isArray(e) && e[2]==="Social" && validLogin(e[0]) && validLogin(e[1]) &&
          key(e[anchor])===id && e[4]===e[1]+"?tab=following");
        const groups=(kind==="profile" || kind==="orgs") && Array.isArray(value.groups)
          ? value.groups.filter(g=>Array.isArray(g) && g[0]==="Orgs" &&
            typeof g[1]==="string" && user.test(g[1]) && g[2]==="orgs/"+g[1]+"/people") : [];
        if(edges.length || groups.length) profiles.push({a:kind==="profile"?value.a:id,edges,groups});
        continue;
      }
      if (!/^(updated|comments|code2|merge|replies)\//.test(name)) continue;
      const edges = item.value?.edges ?? item.value;
      if (!Array.isArray(edges)) continue;
      const work = edges.filter(e => Array.isArray(e) && validLogin(e[0]) &&
        validLogin(e[1]) && ["PRs","Issues","Reviews"].includes(e[2]));
      // Files belong to the PR author, even when the edge starts at
      // someone else or there was no eligible merger.
      const id=item.value?.a;
      const groups=name.startsWith("code2/") && validLogin(id) && name==="code2/"+key(id) &&
        Array.isArray(item.value?.groups) ? item.value.groups.filter(g=>Array.isArray(g) &&
          g[0]==="Files" && typeof g[1]==="string" && typeof g[2]==="string") : [];
      if (work.length || groups.length) profiles.push({a:groups.length?id:work[0][0],edges:work,groups});
    }
    return profiles;
  }
  async function cachedWork() {
    const entries=new Map(memory);
    for(const [k,item] of await cache?.workEntries?.() ?? []){
      const local=entries.get(k);
      if(!local || item.until>local.until || (item.until===local.until &&
          (item.value?.followersChecked??0)>(local.value?.followersChecked??0))) entries.set(k,item);
    }
    return localProfiles(entries);
  }
  async function cachedEndpoint(id) {
    const entries = ["profile","updated","comments","code2","first","last","orgs"].map(k=>k+"/"+key(id));
    const missing = entries.filter(k=>!memory.has(k));
    const stored = cache?.getMany ? await cache.getMany(missing)
      : await Promise.all(missing.map(k=>cache?.get(k)));
    const samples=new Map(entries.map(k=>[k,memory.get(k) ?? stored[missing.indexOf(k)]]));
    const local=localProfiles(samples);
    const edges=local.flatMap(p=>p.edges), groups=local.flatMap(p=>p.groups);
    return {a:id,edges,groups};
  }
  async function organizations(id) {
    const groups = (await get("users/" + id + "/orgs?per_page=100"))
      .filter((o) => typeof o.login === "string" && user.test(o.login))
      .map((o) => orgGroup(o.login));
    return {groups};
  }
  async function social(id, atStart = true) {
    check(id);
    const profileKey = "profile/" + key(id);
    const orgKey = "orgs/" + key(id);
    if (!atStart) {
      // A destination's followers point away from the destination. Only
      // its organization memberships can be reused from a source lookup.
      const edges = await boundary(id, false);
      const source = memory.get(profileKey) ?? await cache?.get(profileKey);
      const {groups} = source?.until > now() && source.value
        ? source.value : await queue(orgKey, () => organizations(id));
      return {a:id,groups,edges};
    }
    return queue(profileKey, async () => {
      const edges = await followers(id);
      const orgs = memory.get(orgKey) ?? await cache?.get(orgKey);
      const {groups} = orgs?.until > now() && orgs.value ? orgs.value : await organizations(id);
      return { a: id, groups, edges, followersChecked: now() };
    });
  }
  // A repeated miss can be caused by a new follower. Only recheck that
  // page, without extending the lifetime of the cached organization list.
  async function recheckFollowers(id, current) {
    check(id);
    const k = "profile/" + key(id);
    const task = chain.then(async () => {
      const entry = memory.get(k) || await cache?.get(k);
      if (!entry?.value || entry.until <= now() || !current()) return;
      const checked = entry.value.followersChecked ?? entry.until - 6*3600000;
      if (now() - checked < 5*60000) return;
      const edges = await followers(id);
      const updated = {...entry, value:{...entry.value, edges, followersChecked:now()}};
      remember(k, updated);
      await cache?.set(k, updated);
      return edges;
    });
    chain = task.catch(() => {});
    return task;
  }
  function code(id) {
    check(id);
    return queue("code2/" + key(id), async () => {
      const events = await get("users/" + id + "/events/public?per_page=100");
      const candidates = events.filter(
        (e) =>
          e.type === "PullRequestEvent" &&
          e.public === true &&
          key(e.actor.login) === key(id) &&
          repo.test(e.repo.name) &&
          Number.isSafeInteger(e.payload.number) &&
          ["merged", "closed"].includes(e.payload.action) &&
          key(e.repo.name.split("/")[0]) !== key(id),
      );
      const hit =
        candidates.find((e) => e.payload.action === "merged") || candidates[0];
      const groups = [],
        edges = [];
      if (hit) {
        const name = hit.repo.name,
          number = hit.payload.number,
          base = "repos/" + name + "/pulls/" + number,
          url = name + "/pull/" + number;
        const pr = await get(base);
        // A closer can be the person merging someone else's work. The PR
        // detail we already fetched identifies both sides. Files belong to
        // the author, so do not attribute them to the merger.
        if (pr.merged && pr.merged_at && pr.base?.repo?.private === false &&
            pr.html_url === "https://github.com/" + url &&
            account(pr.merged_by) && key(pr.merged_by.login) === key(id) &&
            account(pr.user) && key(pr.user.login) !== key(id)) {
          edges.push([pr.user.login, pr.merged_by.login, "Reviews", "Merged " + url, url]);
        } else if (
          pr.merged &&
          pr.user?.login &&
          key(pr.user.login) === key(id) &&
          pr.base?.repo?.private === false
        ) {
          const reviewer = account(pr.merged_by);
          if (reviewer)
            edges.push([id, reviewer, "Reviews", "Merged " + url, url]);
          for (const f of await get(base + "/files?per_page=15"))
            groups.push(["Files", name + "/" + f.filename, url + "/files"]);
        }
      }
      // These projects only guide suggestions. Never add an edge for them.
      const work = new Set([
        "PushEvent",
        "PullRequestEvent",
        "PullRequestReviewEvent",
        "IssuesEvent",
        "IssueCommentEvent",
      ]);
      const activity = [
        ...new Set(
          events
            .filter(
              (e) =>
                e.public === true &&
                e.actor?.login?.toLowerCase() === key(id) &&
                work.has(e.type) &&
                repo.test(e.repo?.name),
            )
            .map((e) => e.repo.name),
        ),
      ];
      // Only organization-owned projects. Never transmit a personal repo,
      // repository name, event ID, or either end of a search as a hint.
      const orgHints = [...new Set(events.filter(e =>
        e.public === true && work.has(e.type) && key(e.actor?.login ?? "") === key(id) &&
        user.test(e.org?.login ?? "") && repo.test(e.repo?.name ?? "") &&
        key(e.repo.name.split("/")[0]) === key(e.org.login)
      ).map(e=>key(e.org.login)))];
      return { a: id, groups, edges, activity, orgHints };
    });
  }
  // Read only locally available evidence. Never turn a cache miss into
  // a network request, even when there are 100 followers.
  async function cachedFollowerWork(ids) {
    async function read(names, sort) {
      const keys = names.map(id => sort + "/" + key(id));
      const missing = keys.filter(k => !memory.has(k));
      const values = cache?.getMany ? await cache.getMany(missing)
        : await Promise.all(missing.map(k => cache?.get(k)));
      const stored = new Map(missing.map((k,i) => [k,values[i]]));
      return keys.flatMap((k,i) => {
        const item = memory.get(k) ?? stored.get(k);
        const edges = item?.value?.edges ?? item?.value;
        return item?.until > now() && edges?.length
          ? [{a:names[i],edges,groups:[]}] : [];
      });
    }
    const people = await read(ids.filter(validLogin).slice(0,100), "updated");
    const contacts = new Set();
    for (const p of people) {
      const [contact] = collaborators(p.edges,p.a);
      if (contact) contacts.add(contact);
    }
    return people.concat(await read([...contacts], "comments"));
  }
  // A merged PR is a hint about which follower to inspect. It never
  // establishes an edge. Reuse a warm public discussion sample first.
  async function pickFollower(ids, current) {
    const candidates = [];
    let query = "is:public is:pr is:merged";
    for (const id of ids) {
      if (!validLogin(id)) continue;
      const term = " author:" + id;
      if (query.length + term.length > 250 || candidates.length >= 8) break;
      candidates.push(id);
      query += term;
    }
    if (candidates.length < 2) return candidates[0];
    const samples = await Promise.all(candidates.map(id => {
      const k = "updated/" + key(id);
      return memory.get(k) || cache?.get(k);
    }));
    if (!current()) throw new ServiceError("Search cancelled", "cancel");
    const warm = samples.findIndex(item => item?.until > now() && (item.value?.edges ?? item.value)?.length);
    if (warm >= 0) return candidates[warm];
    return queue("pick/" + candidates.map(key).join("/"), async () => {
      const params = new URLSearchParams({q: query, per_page: 100, sort: "updated"});
      const data = await get("search/issues?" + params);
      const scores = new Map();
      for (const pr of data.items ?? []) {
        const author = account(pr.user);
        if (author) scores.set(key(author), (scores.get(key(author)) || 0) + 1);
      }
      return candidates.sort((x,y) => (scores.get(key(y)) || 0) - (scores.get(key(x)) || 0))[0];
    });
  }
  function publicMembers(org) {
    if (!user.test(org)) throw new ServiceError("Invalid organization.", "invalid");
    return queue("members/" + key(org), async () => {
      const people = await get("orgs/" + org + "/public_members?per_page=100");
      return people.map(account).filter(Boolean);
    });
  }
  return { cachedWork, commentSample, authored, publicThreads, participants, boundary, cachedEndpoint, social, recheckFollowers, comments, code, publicMembers, pickFollower, cachedFollowerWork };
}
