import { unpackGraph } from "./archive.js";
import { browserRoutes } from "./routes.js";
import { createDiscovery, ServiceError } from "./discovery.js";
import { profileCache } from "./browser-cache.js";
// Count actual GitHub fetches. Cache hits, graph downloads and page assets
// never reach this transport. No URLs or account names enter the metric.
let attempts = 0;
const api = createDiscovery({
  cache: profileCache(),
  request(...args) {
    attempts++;
    return fetch(...args);
  },
});
let ready, latest, loadedAt=0;
async function feed(reload=false) {
  try {
    const response=await fetch("/hop-index",{signal:AbortSignal.timeout(2500),
      cache:reload?"no-store":"default",referrerPolicy:"no-referrer"});
    if(response.ok) {
      const rows=await response.json();
      if(rows===null || Array.isArray(rows))return rows ?? [];
    }
  } catch { /* The bundled graph still works offline. */ }
}
async function initialize() {
  const [response, live] = await Promise.all([
    fetch("/graph.json?people=10", {referrerPolicy:"no-referrer"}), feed()
  ]);
  if (!response.ok) throw Error();
  const { profiles, legends } = unpackGraph(await response.json());
  const combine=rows=>(rows.some(p=>p.sharedHop)?profiles.filter(p=>!p.sharedHop):profiles).concat(rows);
  const build=base=>browserRoutes({base,legends,api});
  let routes=build(combine(live ?? [])), unavailable=!live;
  let nextRead=live ? Date.now()+300000 : 0;
  async function recoverIndex(){
    if(Date.now()<nextRead)return;
    nextRead=Date.now()+60000;
    const rows=await feed(true);
    unavailable=!rows;
    if(!rows)return;
    nextRead=Date.now()+300000;
    const base=combine(rows);
    routes=build(base);
    return base;
  }
  const featured=new Set(legends.map(([id])=>id.toLowerCase()));
  return async (data,progress,current)=>{
    const before=attempts;
    const result=await routes(data,progress,current,recoverIndex);
    const githubRequests=attempts-before;
    const missReason=unavailable?"feed":githubRequests?undefined:result.replayedMiss?"repeat":
      [data.a,data.b].every(id=>featured.has(id?.toLowerCase()))?"featured":"local";
    return {...result,githubRequests,missReason};
  };
}
self.onmessage = async ({ data }) => {
  const { serial } = data;
  latest = serial;
  if (data.cancel) return;
  const current = () => serial === latest;
  try {
    if (!ready || Date.now()-loadedAt > 3600000) {
      ready = null;
      loadedAt = Date.now();
    }
    ready ??= initialize().catch((error) => {
      ready = null;
      throw error;
    });
    const routes = await ready;
    if (!current()) return;
    const result = await routes(
      data,
      (progress) => postMessage({ serial, progress }),
      current,
    );
    if (current()) postMessage({ serial, result });
  } catch (err) {
    if (current())
      postMessage({
        serial,
        error:
          err instanceof ServiceError
            ? err.message
            : "Couldn’t load the connection data. Please try again.",
      });
  }
};
