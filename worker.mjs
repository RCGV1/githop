import {cleanup} from "./server/intake.mjs";
import {apiPaths,serveApi} from "./server/endpoints.mjs";
import {drainOne,publicGithub,idleEnabled} from "./server/growth.mjs";
import pools from "./dist/background.json";
import reach from "./dist/reach.json";

// Visits and scheduled work share a single atomic D1 reservation.
export default {
  async scheduled(event,env){
    const minute=new Date(event.scheduledTime).getUTCMinutes();
    if(minute===0)await env.DB.prepare(cleanup).run();
    if(env.GITHOP_VERIFY==="on"){
      const idle=minute%6===0 && idleEnabled(env) ? pools : null;
      await drainOne(env.DB,Date.now(),publicGithub(env),()=>reach,idle);
    }
  },
  async fetch(req,env,ctx){
    const path=new URL(req.url).pathname;
    if(!apiPaths.has(path))return new Response("Not found",{status:404});
    const limiter=path==="/inquiries"?env.CONTACT:env.TRAFFIC;
    const key=req.headers.get("CF-Connecting-IP")||"local";
    if(!(await limiter.limit({key})).success)return new Response(null,{status:429,headers:{"Retry-After":"60"}});
    return serveApi(req,env,ctx,()=>reach);
  }
};
