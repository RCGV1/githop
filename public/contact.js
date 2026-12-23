import { showSponsors, sponsors } from "./sponsor.js";
showSponsors(sponsors);
import { track } from "./metrics.js";
const $ = (id) => document.getElementById(id);

const opt = $("optout");
function preference() {
  try {
    if (navigator.globalPrivacyControl || navigator.doNotTrack === "1") {
      opt.textContent = "Counting disabled by your browser";
      opt.disabled = true;
      return;
    }
    opt.textContent = localStorage.getItem("githop.optout")
      ? "Allow anonymous counts"
      : "Turn off anonymous counts";
  } catch {
    opt.hidden = true;
  }
}
opt.onclick = () => {
  if (localStorage.getItem("githop.optout"))
    localStorage.removeItem("githop.optout");
  else { localStorage.setItem("githop.optout", "1"); localStorage.removeItem("githop.countConnectors"); localStorage.removeItem("githop.lastActiveDay"); }
  preference();
};
preference();
track("contact_open");
const form = $("inquiry"),
  notice = $("notice"),
  button = form.querySelector("button");
form.onsubmit = async (e) => {
  e.preventDefault();
  if (button.disabled) return;
  button.disabled = true;
  notice.textContent = "Saving your inquiry…";
  try {
    const result = await fetch("/inquiries", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(Object.fromEntries(new FormData(form))),
      referrerPolicy: "no-referrer",
    });
    if (!result.ok) {
      notice.textContent =
        result.status === 429
          ? "Too many messages. Please try again later."
          : result.status === 400
            ? "Check your email, team and message."
            : "Couldn’t save your message. Please try again.";
      return;
    }
    form.reset();
    form.replaceChildren(notice);
    notice.textContent = "Thanks! Your message is in the GitHop inbox.";
    track("contact_sent");
  } catch {
    notice.textContent = "Couldn’t reach GitHop. Please try again.";
  } finally {
    button.disabled = false;
  }
};
