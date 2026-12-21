import {unpackGraph} from "./public/archive.js";
import fs from "node:fs";
import {excluded} from "./public/accounts.js";

// The public source tree starts empty. Supply reviewed evidence locally.
export function readSnapshot(){
  const input=fs.existsSync("snapshot.json")?JSON.parse(fs.readFileSync("snapshot.json","utf8")):[];
  const profiles=Array.isArray(input)?input:unpackGraph(input).profiles;
  return profiles.filter(p=>!excluded(p.a)).map(p=>({
    ...p,edges:p.edges.filter(([a,b])=>!excluded(a)&&!excluded(b))
  }));
}
