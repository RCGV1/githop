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
async function initialize() {
  // Same two assets for every visitor. No search terms leave the worker.
  const [response, live] = await Promise.all([
    fetch("/graph.json?people=10", {referrerPolicy:"no-referrer"}),
    fetch("/hop-index", {signal:AbortSignal.timeout(2500),referrerPolicy:"no-referrer"})
      .then(r => r.ok ? r.json() : null).catch(() => null)
  ]);
  if (!response.ok) throw Error();
  const { profiles, legends } = unpackGraph(await response.json());
  const base = Array.isArray(live)
    ? (live.some(p => p.sharedHop) ? profiles.filter(p => !p.sharedHop) : profiles).concat(live) : profiles;
  return browserRoutes({ base, legends, api });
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
    const before = attempts;
    const result = await routes(
      data,
      (progress) => postMessage({ serial, progress }),
      current,
    );
    if (current()) postMessage({ serial, result: { ...result, githubRequests: attempts - before } });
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
