import fs from "node:fs";
import { modes, search } from "./graph.mjs";
import { readSnapshot } from "./snapshot.mjs";
import { legends } from "./data.mjs";
import {backgroundPools} from "./server/background.mjs";
import {reachIndex} from "./server/reach.mjs";
import { archiveRow, unpackGraph } from "./public/archive.js";
const profiles = readSnapshot();
const extend = process.argv.indexOf("--extend");
const communities = process.argv.indexOf("--communities");
if (communities !== -1 && (extend === -1 || !process.argv[communities+1]))
  throw Error("Use --bootstrap --extend additional.jsonl --communities communities.jsonl");
const history=process.argv.indexOf("--history");
if (history!==-1 && (communities===-1 || !process.argv[history+1]))
  throw Error("Use --history events.jsonl after --communities");
let archive;
if (extend !== -1 && (!process.argv.includes("--bootstrap") || !process.argv[extend+1]))
  throw Error("Use --bootstrap --extend additional.jsonl with seed events on stdin");
if (process.argv.includes("--bootstrap")) {
  const { bootstrap } = await import("./bootstrap.mjs");
  const identities=new Map();
  const extra = await bootstrap(profiles,legends,process.stdin,{identities});
  if (!extra.length) throw Error("No new rooted links in archive input");
  profiles.push(...extra);
  console.log("Additional archive links",extra.length);
  if (extend !== -1) {
    archive=extra.map(archiveRow);
    const budget=240000-Buffer.byteLength(JSON.stringify(archive))-12;
    const additions=await bootstrap(profiles,legends,fs.createReadStream(process.argv[extend+1]),
      {identities,budget,encode:archiveRow});
    if (!additions.length) throw Error("Archive extension has no usable links or space");
    archive.push(...additions.map(archiveRow));
    profiles.push(...additions);
    const archiveSize = () => Buffer.byteLength(JSON.stringify({archive}));
    if (archiveSize()>240000) throw Error("Archive extension exceeds budget");
    if (communities !== -1) {
      const extraLinks = await bootstrap(profiles,legends,fs.createReadStream(process.argv[communities+1]),
        {identities,budget:240000,encode:archiveRow,communities:true});
      if (!extraLinks.length) throw Error("No rooted community links");
      archive.push(...extraLinks.map(archiveRow));
      profiles.push(...extraLinks);
      console.log("Community links",extraLinks.length);
    }
    if (history!==-1) {
      const batch=await bootstrap(profiles,legends,fs.createReadStream(process.argv[history+1]),
        {identities,budget:600000,encode:archiveRow,communities:true,history:true});
      if (!batch.length) throw Error("No rooted historical work");
      archive.push(...batch.map(archiveRow));
      profiles.push(...batch);
      console.log("Historical work links",batch.length);
    }
    const bytes=archiveSize();
    const restored=unpackGraph({profiles:[],archive}).profiles;
    if (bytes>(history!==-1 ? 1080000 : communities === -1 ? 240000 : 480000) || JSON.stringify(restored)!==JSON.stringify(profiles.slice(-archive.length)))
      throw Error("Archive exceeds budget or failed round-trip verification");
    console.log("Extended archive by",archive.length-extra.length,"links to",archive.length,"in",bytes,"bytes");
  }
}
fs.mkdirSync("dist", { recursive: true });
const reach=reachIndex(profiles,legends);
fs.writeFileSync("dist/reach.json",JSON.stringify(reach));
fs.writeFileSync("dist/background.json",JSON.stringify(backgroundPools(profiles,reach)));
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
fs.writeFileSync("dist/site/graph.json", JSON.stringify({ profiles:archive ? profiles.slice(0,-archive.length) : profiles, legends, archive }));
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
