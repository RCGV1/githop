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
