import { compare } from "./rank.js";
// Editorial starting set. Keep the larger directory for explicit searches.
export const featured = [
  "torvalds",
  "gvanrossum",
  "brendaneich",
  "mojombo",
  "ry",
  "gaearon",
  "yyx990803",
  "dhh",
  "matz",
  "rauchg",
  "karpathy",
  "shadcn",
  "Rich-Harris",
  "ThePrimeagen",
  "adamwathan",
  "geohot",
];
const repos = {
  torvalds: "torvalds/linux git/git",
  gvanrossum: "python/cpython python/peps",
  karpathy:
    "karpathy/nanogpt karpathy/nanochat karpathy/llm.c karpathy/micrograd",
  ry: "nodejs/node denoland/deno",
  gaearon: "facebook/react react/react reduxjs/redux",
  yyx990803: "vuejs/vue vuejs/core vitejs/vite",
  dhh: "rails/rails basecamp/kamal",
  matz: "ruby/ruby",
  rauchg: "vercel/next.js vercel/vercel",
  mojombo: "jekyll/jekyll",
  shadcn: "shadcn-ui/ui",
  "Rich-Harris": "sveltejs/svelte sveltejs/kit",
  adamwathan: "tailwindlabs/tailwindcss",
  geohot: "tinygrad/tinygrad commaai/openpilot",
  mdo: "twbs/bootstrap",
  tj: "expressjs/express",
  taylorotwell: "laravel/framework laravel/laravel",
  simonw: "django/django simonw/datasette",
  mitsuhiko: "pallets/flask",
  fchollet: "keras-team/keras",
  tiangolo: "fastapi/fastapi",
  mxcl: "homebrew/brew homebrew/homebrew-core",
  antfu: "vitest-dev/vitest",
  bagder: "curl/curl",
  mitchellh: "ghostty-org/ghostty hashicorp/terraform",
  colinhacks: "colinhacks/zod",
  fabpot: "symfony/symfony",
  josevalim: "elixir-lang/elixir",
  davidfowl: "dotnet/aspnetcore",
  BurntSushi: "burntsushi/ripgrep",
  kentcdodds: "testing-library/react-testing-library",
};
const owners = new Map(
  Object.entries(repos).flatMap(([id, list]) =>
    list.split(" ").map((r) => [r, id]),
  ),
);
// Only use the searcher's own evidence, never the activity of a bridge.
export function familiarProjects(login, profiles, enabled) {
  const found = {};
  function add(path) {
    const repo = path?.toLowerCase().split("/").slice(0, 2).join("/");
    const id = owners.get(repo);
    if (id) found[id] = repo;
  }
  const key = login.toLowerCase();
  for (const p of profiles) {
    if (p.a.toLowerCase() === key)
      for (const repo of p.activity ?? []) add(repo);
    if (p.a.toLowerCase() === key && enabled.includes("Files"))
      for (const [mode, file] of p.groups) if (mode === "Files") add(file);
    for (const [a, b, mode, , url] of p.edges) {
      if (mode === "Social" || mode === "Orgs" || !enabled.includes(mode))
        continue;
      if (a.toLowerCase() === key || b.toLowerCase() === key) add(url);
    }
  }
  return found;
}
export function recommendations(legends, data) {
  const priority = (id) => {
    const path = data?.paths[id];
    if (data && !path?.length) return 5;
    // Match the homepage challenge. Explicit pair searches still select their own target.
    if (id === "torvalds") return -1;
    if (data?.projects?.[id]) return 0;
    if (featured.slice(0, 8).includes(id)) return 1;
    if (featured.includes(id)) return 2;
    return 3;
  };
  const order = (id) => (featured.indexOf(id) < 0 ? 100 : featured.indexOf(id));
  return [...legends].sort(
    ([a], [b]) =>
      priority(a) - priority(b) ||
      (data ? compare(data.paths[a], data.paths[b]) : 0) ||
      order(a) - order(b),
  );
}
