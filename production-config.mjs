// Only the database binding varies by account. Keep the generated file local.
import fs from "node:fs";
const id=process.env.GITHOP_D1_ID;
if(!/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(id??"") || !/[1-9a-f]/i.test(id))throw Error("Set GITHOP_D1_ID to the production D1 ID.");
const config=JSON.parse(fs.readFileSync("wrangler.jsonc","utf8").replace(/,\s*([}\]])/g,"$1"));
config.name="githop-production";
config.vars.GITHOP_VERIFY="on";
config.secrets={required:["GITHUB_OAUTH_CLIENT_ID","GITHUB_OAUTH_CLIENT_SECRET"]};
Object.assign(config.d1_databases[0],{database_name:config.name,database_id:id});
config.ratelimits.forEach((limit,i)=>limit.namespace_id=String(7315401+i));
config.routes=[{pattern:"githop.app",custom_domain:true}];
fs.writeFileSync("wrangler.production.json",JSON.stringify(config,null,2)+"\n");
