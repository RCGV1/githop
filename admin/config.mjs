import {writeFileSync} from "node:fs";
const {GITHOP_D1_ID:database_id,ACCESS_ISSUER,ACCESS_AUD,OWNER_EMAIL}=process.env;
if(!database_id || !ACCESS_ISSUER || !ACCESS_AUD || !OWNER_EMAIL)throw Error("Missing dashboard configuration");
writeFileSync("wrangler.production.json",JSON.stringify({
  name:"githop-admin",main:"worker.mjs",compatibility_date:"2026-01-01",
  workers_dev:false,preview_urls:false,observability:{enabled:false},
  routes:[{pattern:"githop.app/admin",zone_name:"githop.app"}],
  vars:{ACCESS_ISSUER,ACCESS_AUD,OWNER_EMAIL},
  d1_databases:[{binding:"DB",database_name:"githop-production",database_id}]
},null,2),{mode:0o600});
