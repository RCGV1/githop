import fs from "node:fs";
export const legends=fs.readFileSync("legends.txt","utf8").trim().split("\n").map(row=>row.split("|"));
