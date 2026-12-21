import test from "node:test";
import assert from "node:assert/strict";
import { createDiscovery } from "./public/discovery.js";
import { browserRoutes } from "./public/routes.js";
import { modes } from "./public/graph.js";

const human = login => ({login, type:"User"});

// A frequent collaborator in one project and a one-off discussion in another.
// The only way out is a verified merge followed by a directed social edge.
async function scenario(seed, reverse, kind) {
  const visitor = "visitor" + seed, reviewer = "reviewer" + seed;
  const project = "org/project" + seed;
  const issue = (login,repo,n) => ({
    user:human(login), comments:3, html_url:"https://github.com/"+repo+"/issues/"+n,
  });
  const pr = (n,comments) => ({
    user:human(visitor), comments, pull_request:{merged_at:"2020"},
    html_url:"https://github.com/"+project+"/pull/"+n,
  });
  const winner = seed + 10;
  const items = Array.from({length:3+seed%4}, (_,i) => issue("frequent","other/code",i+1));
  items.push(issue("peer",project,1), pr(winner,6+seed%5));
  if (kind !== "single") items.push(pr(winner+1,2));
  if (kind === "repeated") items.push(issue("peer",project,2));
  const pivot = seed % items.length;
  items.push(...items.splice(0,pivot));

  const calls = [];
  const api = createDiscovery({request:async url => {
    const {pathname,searchParams} = new URL(url);
    calls.push(pathname);
    if (pathname === "/search/issues") {
      const id = searchParams.get("q").split(" ")[0].split(":")[1];
      if (id === visitor) return Response.json({items});
      if (id === "peer" && ["single","repeated","self"].includes(kind))
        return Response.json({items:[issue("anchor","other/code",20)]});
      return Response.json({items:[]});
    }
    if (pathname === "/repos/"+project+"/pulls/"+winner) return Response.json({
      ...pr(winner,6), merged:true, merged_at:"2020", base:{repo:{private:false}},
      merged_by:kind === "bot" ? {login:reviewer,type:"Bot"} : human(kind === "self" ? visitor : reviewer),
    });
    // Negative controls put the same account exclusively on the opposite page.
    const page = reverse !== (kind === "backwards") ? "following" : "followers";
    return Response.json(pathname === "/users/"+reviewer+"/"+page ? [human("anchor")] : []);
  }});
  const base = [{a:"anchor",groups:[],edges:[
    ["anchor","legend","Issues","Commented on other/code/issues/42","other/code/issues/42"],
  ]}];
  const run = browserRoutes({base,legends:[["legend"]],api});
  const [a,b] = reverse ? ["legend",visitor] : [visitor,"legend"];
  const {paths} = await run({a,b,enabled:modes});
  assert.ok(calls.length <= 7);
  const bridge = ["valid","backwards"].includes(kind);
  assert.deepEqual(calls.filter(path => path.startsWith("/users/"+reviewer+"/")),
    bridge ? ["/users/"+reviewer+(reverse ? "/following" : "/followers")] : []);
  if (["backwards","bot"].includes(kind)) return assert.equal(paths[b],null);
  const chain = [visitor,bridge ? reviewer : "peer","anchor","legend"];
  if (reverse) chain.reverse();
  assert.deepEqual(paths[b].map(step => step.to),chain.slice(1));
  if (bridge) assert.deepEqual(paths[b].map(step => step.m),
    reverse ? ["Issues","Social","Reviews"] : ["Reviews","Social","Issues"]);
}

for (const reverse of [false,true]) {
  test("Mixed merge paths use the reviewer's " + (reverse ? "following" : "followers") + " page",async () => {
    for (let seed = 0; seed < 50; seed++) {
      for (const kind of ["valid","backwards","bot","single","repeated","self"])
        await scenario(seed,reverse,kind);
    }
  });
}
