import fs from "node:fs";
import { modes, search } from "./graph.mjs";
import { readSnapshot } from "./snapshot.mjs";
import { legends } from "./data.mjs";
import {reachIndex} from "./server/reach.mjs";
const profiles = readSnapshot();
if (process.argv.includes("--bootstrap")) {
  const { bootstrap } = await import("./bootstrap.mjs");
  const extra = await bootstrap(profiles,legends,process.stdin);
  if (!extra.length) throw Error("No new rooted links in archive input");
  profiles.push(...extra);
  console.log("Additional archive links",extra.length);
}
fs.mkdirSync("dist", { recursive: true });
fs.writeFileSync("dist/reach.json",JSON.stringify(reachIndex(profiles,legends)));
fs.rmSync("dist/site", { recursive: true, force: true });
fs.cpSync("public", "dist/site", { recursive: true });
import { guide } from "./render-guide.mjs";
const githubGuideUrl = "https://github.com/RCGV1/githop/blob/main/docs/algorithm.md";
const source = fs.readFileSync("docs/algorithm.md", "utf8");
fs.writeFileSync("dist/site/algorithm.md", source);
fs.writeFileSync("dist/site/algorithm.html", guide(source, githubGuideUrl));
fs.mkdirSync("dist/site/featured");
for (const [id] of legends) {
  const find = search(profiles, id, modes);
  const [torvalds = null, ...alternatives] = find.routes("torvalds");
  const paths = { torvalds };
  fs.writeFileSync(
    "dist/site/featured/" + id.toLowerCase() + ".json",
    JSON.stringify({ a: id, paths, alternatives, progress: find.progress(legends.map(([login]) => login)) }),
  );
}
fs.writeFileSync("dist/site/graph.json", JSON.stringify({ profiles, legends }));
fs.writeFileSync("dist/site/legends", JSON.stringify({ legends, modes }));
if(fs.existsSync("people.json"))fs.copyFileSync("people.json", "dist/site/people");
else fs.writeFileSync("dist/site/people","{}");
fs.writeFileSync(
  "dist/site/_headers",
  `/*
  Referrer-Policy: no-referrer
  X-Content-Type-Options: nosniff
  Content-Security-Policy: default-src 'self'; connect-src 'self' https://api.github.com; worker-src 'self'; img-src 'self' https://github.com https://avatars.githubusercontent.com data:; style-src 'self' 'unsafe-inline'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'
/graph.json
  Cache-Control: public, max-age=3600
/featured/*
  Cache-Control: public, max-age=3600
/people
  Content-Type: application/json
  Cache-Control: public, max-age=3600
/legends
  Content-Type: application/json
`,
);
