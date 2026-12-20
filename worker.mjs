import {cleanup} from "./server/intake.mjs";
import {apiPaths,serveApi} from "./server/endpoints.mjs";
import reach from "./dist/reach.json";

// Cloudflare routes static files before invoking the Worker. The optional
// cleanup job only removes expired messages, never calls GitHub.
export default {
  async scheduled(_,env){await env.DB.prepare(cleanup).run()},
  async fetch(req,env,ctx){
    const path=new URL(req.url).pathname;
    if(!apiPaths.has(path))return new Response("Not found",{status:404});
    const limiter=path==="/inquiries"?env.CONTACT:env.TRAFFIC;
    const key=req.headers.get("CF-Connecting-IP")||"local";
    if(!(await limiter.limit({key})).success)return new Response(null,{status:429,headers:{"Retry-After":"60"}});
    return serveApi(req,env,ctx,()=>reach);
  }
};
