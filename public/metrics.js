export function track(event) {
  if (navigator.globalPrivacyControl || navigator.doNotTrack === "1") return;
  try {
    if (localStorage.getItem("githop.optout")) return;
    fetch("/events", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ event }),
      referrerPolicy: "no-referrer",
      keepalive: true,
    }).catch(() => {});
  } catch {}
}

// Static featured routes bypass the worker. Only worker results have a count.
// Bound the histogram even if a future discovery strategy changes its ceiling.
export function searchEvent(found, githubRequests, precomputed = false) {
  const calls = Math.min(20, githubRequests ?? 0);
  if (!found) return "route:miss:" + calls;
  if (calls) return "route:found:" + calls;
  return precomputed || githubRequests === undefined ? "route:index:0" : "route:cache:0";
}
