import {createRemoteJWKSet,jwtVerify} from "jose";
import {growthStatus} from "../server/growth.mjs";
import {render} from "./view.mjs";

const headers={
  "Cache-Control":"private, no-store",
  "Content-Type":"text/html; charset=utf-8",
  "Content-Security-Policy":"default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  "X-Content-Type-Options":"nosniff",
  "Referrer-Policy":"no-referrer",
  "X-Robots-Tag":"noindex, nofollow"
};
const keys=new Map();
function getKeys(issuer){
  if(!keys.has(issuer))keys.set(issuer,createRemoteJWKSet(new URL(issuer+"/cdn-cgi/access/certs")));
  return keys.get(issuer);
}

export async function dashboard(req,env,resolve=getKeys){
  const reply=(status,body="")=>new Response(body,{status,headers});
  const url=new URL(req.url);
  if(req.method!=="GET" || url.origin!=="https://githop.app" || url.pathname!=="/admin")return reply(404);
  const {ACCESS_ISSUER:issuer,ACCESS_AUD:audience,OWNER_EMAIL:owner}=env;
  const token=req.headers.get("Cf-Access-Jwt-Assertion");
  if(!token || !owner || !audience || !/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(issuer))return reply(403);
  try{
    const {payload}=await jwtVerify(token,resolve(issuer),{
      issuer,audience,algorithms:["RS256"],requiredClaims:["exp","email","sub"]
    });
    if(payload.email.toLowerCase()!==owner.toLowerCase())return reply(403);
  }catch{return reply(403)}
  try{
    const now=new Date();
    const [report,growth]=await Promise.all([
      env.DB.prepare(`SELECT day,event,hits FROM totals
        WHERE day BETWEEN date(?1,'-6 days') AND date(?1)
        AND event GLOB 'v2:*' ORDER BY day DESC`).bind(now.toISOString()).all(),
      growthStatus(env.DB,now.getTime())
    ]);
    return reply(200,render(report.results,growth,now));
  }catch{return reply(503,"Dashboard temporarily unavailable. Reload to retry.")}
}
export default {fetch:(req,env)=>dashboard(req,env)};
