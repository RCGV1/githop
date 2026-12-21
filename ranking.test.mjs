import test from "node:test";
import assert from "node:assert/strict";
import { search, modes } from "./graph.mjs";

function run(edges, enabled = modes) {
  return search([{ a: "a", edges, groups: [] }], "a", enabled);
}
function review(from, to, n) {
  const url = "org/repo/pull/" + n;
  return [from, to, "PRs", "Reviewed " + url, url];
}
test("Repeated reviews outrank one-off interactions across similar routes", () => {
  const edges = [review("a", "b", 1), review("b", "end", 2)];
  for (let i = 0; i < 5; i++)
    edges.push(review("a", "c", 10 + i), review("c", "end", 20 + i));
  const path = run(edges)("end");
  assert.deepEqual(
    path.map((e) => e.to),
    ["c", "end"],
  );
  assert.equal(path[0].m, "Reviews");
  assert.equal(path[0].workCount, 5);
  assert.equal(path[0].examples.length, 3);
  assert.equal(run(edges, ["PRs"])("end"), null);
});
test("Count threads once, regardless of comments, merges, files or direction", () => {
  const path = run([
    review("a", "b", 1),
    ["b", "a", "PRs", "Merged org/repo/pull/1", "org/repo/pull/1#merge"],
    [
      "a",
      "b",
      "Tags",
      "tag",
      "org/repo/issues/1#comment1",
      "org/repo/pull/1#comment2",
    ],
    [
      "a",
      "b",
      "Files",
      "changed file",
      "org/repo/pull/1/files",
      "org/repo/pull/9/files",
    ],
    ["a", "b", "Issues", "issue", "org/repo/issues/2"],
    ["a", "b", "Social", "follows", "a"],
    ["a", "b", "Orgs", "group", "group"],
  ])("b");
  assert.equal(path[0].m, "Files");
  assert.equal(path[0].workCount, 2);
  assert.deepEqual(
    path[0].examples.map((e) => e.m),
    ["Issues"],
  );
});
test("Coauthorship wins and disabled modes contribute no strength", () => {
  const edges = [
    ["a", "b", "Coauthors", "commit", "org/repo/commit/abc"],
    ["a", "b", "DNA", "line", "org/repo/commit/abc"],
    ["a", "b", "Fixes", "resolved", "org/repo/issues/2"],
  ];
  assert.equal(run(edges)("b")[0].m, "Coauthors");
  assert.equal(run(edges)("b")[0].workCount, 2);
  assert.equal(run(edges, ["Fixes"])("b")[0].workCount, 1);
});
test("Direct work wins over an unnecessary detour", () => {
  const edges = [
    review("a", "b", 1),
    review("b", "c", 2),
    review("c", "d", 3),
    ["a", "d", "Issues", "issue", "i1"],
    ["d", "end", "Issues", "issue", "i2"],
  ];
  const find = run(edges);
  assert.equal(find("d").length, 1);
  assert.equal(find("end").length, 2);
});
test("One affiliation beats two work steps, while modes still restrict the graph", () => {
  const group = ["Orgs", "radio", "orgs/radio/people"];
  const data = [
    {
      a: "me",
      groups: [group],
      edges: [
        ["me", "middle", "DNA"],
        ["middle", "peer", "PRs"],
        ["peer", "goal", "Issues"],
      ],
    },
    { a: "peer", groups: [group], edges: [] },
  ];
  const find = search(data, "me", modes);
  assert.deepEqual(
    find("goal").map((x) => x.to),
    ["peer", "goal"],
  );
  assert.deepEqual(
    search(data, "me", ["Orgs", "Issues"])("goal").map((x) => x.to),
    ["peer", "goal"],
  );
  assert.equal(search(data, "me", ["DNA", "PRs", "Issues"])("goal").length, 3);
  assert.equal(run([["a", "b", "Social"]], ["Social"])("b").length, 1);
  assert.equal(
    search(
      [{ a: "a", edges: [["a", "b", "Social"]], groups: [] }],
      "b",
      modes,
    )("a"),
    null,
  );
});
test("Repeated reviews beat one-off file edits, and a follow can mix with either", () => {
  const edges = [
    ["a", "b", "Files"],
    ["b", "c", "Files"],
    ["c", "goal", "Social"],
    review("a", "d", 1),
    review("d", "c", 2),
  ];
  assert.equal(run(edges)("goal")[0].to, "b");
  edges.push(review("a", "d", 3), review("d", "c", 4));
  assert.deepEqual(
    run(edges)("goal").map((e) => e.to),
    ["d", "c", "goal"],
  );
});
test("One follow stays ahead of two close collaborators", () => {
  const edges = [
    ["a", "b", "Social"],
    review("a", "c", 1),
    review("c", "b", 2),
  ];
  assert.equal(run(edges)("b").length, 1);
  edges.push(review("a", "c", 3), review("c", "b", 4));
  assert.deepEqual(run(edges).routes("b").map(p => p.length), [1, 2]);
});
import { cost } from "./public/rank.js";
test("Graph scores agree with independent repeated relaxation across mixed graphs", () => {
  let seed = 412;
  const draw = (n) => (seed = (seed * 16807) % 2147483647) % n;
  const ids = Array.from("abcdefghijk");
  for (let i = 0; i < 40; i++) {
    const edges = [],
      dist = { a: 0 };
    for (let x = 0; x < ids.length; x++)
      for (let y = x + 1; y < ids.length; y++) {
        if (draw(4)) continue;
        edges.push([ids[x], ids[y], modes[draw(modes.length)]]);
      }
    for (const _ of ids)
      for (const [a, b, m] of edges) {
        // One extra hop outweighs every possible cost difference on these 11 nodes.
        const c = 100000 + cost({ m });
        dist[b] = Math.min(dist[b] ?? Infinity, (dist[a] ?? Infinity) + c);
        if (m !== "Social")
          dist[a] = Math.min(dist[a] ?? Infinity, dist[b] + c);
      }
    const find = run(edges);
    for (const id of ids)
      assert.equal(
        find(id)?.reduce((s, e) => s + 100000 + cost(e), 0) ?? Infinity,
        dist[id] ?? Infinity,
      );
  }
});
test("Stale deleted-user edges and memberships cannot bridge real accounts", () => {
  const group = ["Orgs", "example", "orgs/example/people"];
  const find = search(
    [
      {
        a: "alice",
        edges: [
          ["alice", "Ghost", "Issues"],
          ["GHOST", "bob", "Social"],
        ],
        groups: [group],
      },
      { a: "ghost", edges: [], groups: [group] },
    ],
    "alice",
    modes,
  );
  assert.equal(find("ghost"), null);
  assert.equal(find("bob"), null);
  assert.deepEqual(find.direct(), []);
});
test("A recurring finish stays available without displacing the shortest route", () => {
  const edges = [
    review("a", "short", 1),
    review("short", "goal", 2),
    review("a", "other", 3),
    review("other", "regular", 4),
    review("goal", "beyond", 5),
  ];
  for (let i = 0; i < 8; i++) edges.push(review("regular", "goal", 10 + i));
  const find = run(edges);
  assert.deepEqual(
    find("goal").map((e) => e.to),
    ["short", "goal"],
  );
  const alternate = find.routes("goal")[1];
  assert.deepEqual(alternate.map(e => e.to), ["other", "regular", "goal"]);
  assert.equal(alternate.at(-1).workCount, 8);
  assert.deepEqual(
    find("beyond").map((e) => e.to),
    ["short", "goal", "beyond"],
  );
  assert.equal(find("short").length, 1);
});
test("Never walk through the destination to return via its collaborator", () => {
  const edges = [review("a", "b", 1), review("b", "goal", 2)];
  for (let i = 0; i < 35; i++) edges.push(review("goal", "regular", 10 + i));
  assert.deepEqual(
    run(edges)("goal").map((e) => e.to),
    ["b", "goal"],
  );
});
test("A prolific pair cannot replace direct work or add more than two hops", () => {
  const edges = [
    review("a", "b", 1),
    review("b", "end", 2),
    review("a", "x", 3),
    review("x", "y", 4),
    review("y", "z", 5),
    review("z", "regular", 6),
  ];
  for (let i = 0; i < 50; i++)
    edges.push(review("regular", "end", 10 + i), review("x", "b", 100 + i));
  const find = run(edges);
  assert.equal(find("b").length, 1);
  assert.equal(find("end").length, 2);
});
test("Multiple comments in a single PR cannot earn a recurring finish", () => {
  const edges = [
    review("a", "b", 1),
    review("b", "goal", 2),
    review("a", "x", 3),
    review("x", "y", 4),
  ];
  for (let i = 0; i < 15; i++)
    edges.push([
      "y",
      "goal",
      "PRs",
      "comment",
      "org/repo/pull/8#issuecomment-" + i,
    ]);
  assert.deepEqual(
    run(edges)("goal").map((e) => e.to),
    ["b", "goal"],
  );
});

test("Alternate routes have distinct recurring finishes and no repeated people", () => {
  const edges = [review("a","one",1), review("a","two",2), review("a","three",3),
    review("one","goal",4), review("two","goal",5), review("three","goal",6),
    review("one","goal",7), review("two","goal",8)];
  const find = run(edges);
  const paths = find.routes("goal");
  assert.deepEqual(paths[0], find("goal"));
  assert.deepEqual(new Set(paths.map(p => p.at(-1).from)), new Set(["one","two"]));
  for (const path of paths) {
    assert.equal(new Set(["a", ...path.map(e => e.to)]).size, path.length + 1);
    assert.ok(path.at(-1).workCount >= 2);
  }
  assert.deepEqual(find.routes("a"), [[]]);
  assert.deepEqual(find.routes("missing"), []);
});

test("Lazy org expansion matches explicit links across 100 mixed graphs and input permutations", () => {
  let seed = 129;
  const draw = n => (seed = seed * 16807 % 2147483647) % n;
  const names = Array.from("abcdefghijk");
  for (let trial = 0; trial < 100; trial++) {
    const profiles = names.map(a => ({a, groups: [], edges: []}));
    const links = [];
    for (let i = 0; i < 4; i++) {
      const members = profiles.filter(() => !draw(3));
      for (const member of members) {
        member.groups.push(["Orgs", "group"+i]);
        for (const other of members) if (other !== member)
          links.push([member.a, other.a, 2450]);
      }
    }
    for (let i=0;i<names.length;i++) for (const b of names.slice(i+1)) {
      if (draw(5)) continue;
      const a = names[i], follow = draw(2);
      profiles[i].edges.push([a,b,follow ? "Social" : "Issues"]);
      links.push([a,b,follow ? 2150 : 1350]);
      if (!follow) links.push([b,a,1350]);
    }
    // Separate Bellman-Ford oracle on a fully materialized graph.
    const dist = new Map([["a",[0,0]]]);
    for (const _ of names) for (const [a,b,w] of links) {
      if (!dist.has(a)) continue;
      const [h,s] = dist.get(a);
      const [oldH,oldS] = dist.get(b) ?? [Infinity,Infinity];
      if (h+1 < oldH || (h+1 === oldH && s+w < oldS)) dist.set(b,[h+1,s+w]);
    }
    const find = search(profiles,"a",modes);
    const reverse = search(profiles.reverse().map(p=>({...p,edges:p.edges.reverse(),groups:p.groups.reverse()})),"a",modes);
    for (const name of names) {
      const path = find(name);
      assert.deepEqual(path && [path.length,path.reduce((s,e)=>s+cost(e),0)], dist.get(name) ?? null);
      assert.deepEqual(path?.map(e=>e.to),reverse(name)?.map(e=>e.to));
    }
  }
});

test("equal strength prefers a less connected intermediary anywhere in the route",()=>{
  const edges=[review("a","busy",1),review("a","quiet",2),review("busy","middle",3),
    review("quiet","middle",4),review("middle","goal",5)];
  for(let i=0;i<35;i++)edges.push(review("busy","other"+i,6+i));
  const paths=run(edges).routes("goal");
  assert.deepEqual(paths.map(p=>p.map(e=>e.to)),[["quiet","middle","goal"],["busy","middle","goal"]]);
  assert.deepEqual(run(edges.slice().reverse()).routes("goal").map(p=>p.map(e=>e.to)),paths.map(p=>p.map(e=>e.to)));
  edges.push(review("a","busy",100));
  assert.equal(run(edges)("goal")[0].to,"busy");
});

test("compare paths can split inside a route and rejoin before the final contact",()=>{
  const edges=[review("a","start",1),review("end","goal",2),review("end","goal",3)];
  for(let i=0;i<8;i++)edges.push(review("start","branch"+i,10+i),review("branch"+i,"end",20+i));
  const paths=run(edges).routes("goal");
  assert.equal(paths.length,4);
  assert.equal(new Set(paths.map(p=>p[1].to)).size,4);
  for(const path of paths)assert.deepEqual([path.length,path[0].to,path.at(-1).from],[4,"start","end"]);
});

test("identical people connected by multiple modes do not create duplicate choices",()=>{
  const edges=[["a","bo","Social"],review("a","bo",1),review("bo","goal",2)];
  assert.equal(run(edges).routes("goal").length,1);
});
