import {sources} from "../public/audience.js";
const events = new Set([
  "home",
  ...Array.from({length:32},(_,i)=>["sponsor_view:"+(i+1),"sponsor_click:"+(i+1)]).flat(),
  "search",
  "route_error","route:miss:unknown","route:miss:0:repeat","route:miss:0:local","route:miss:0:featured",
  ...Array.from({length:21},(_,i)=>"route:miss:"+i+":feed"),
  "route:index:0",
  "route:cache:0",
  ...Array.from({length:21}, (_,i) => "route:miss:"+i),
  ...Array.from({length:20}, (_,i) => "route:found:"+(i+1)),
  "share_open","share_native","share_copy_image","share_copy_text",
  "share_download_start","share_x_open","invite_copy","invite_native",
  ...sources.flatMap(source=>["visitor:new:"+source,"visitor:return:"+source]),
  "empty",
  "issue_open",
  "contact_open",
  "contact_sent",
]);
export const cleanup =
  "DELETE FROM inquiries WHERE created <= datetime('now','-90 days')";
export async function intake(path, raw, write) {
  if (new TextEncoder().encode(raw).length > 8192) return 413;
  let value;
  try {
    value = JSON.parse(raw);
  } catch {
    return 400;
  }
  if (!value || typeof value !== "object") return 400;
  if (path === "/events") {
    if (Object.keys(value).length !== 1 || !events.has(value.event)) return 400;
    await write(
      "INSERT INTO totals(day,event,hits) VALUES(date('now'),?,1) ON CONFLICT(day,event) DO UPDATE SET hits=hits+1",
      [value.event],
    );
    return 204;
  }
  if (path !== "/inquiries") return 404;
  if (Object.keys(value).length !== 3) return 400;
  const [email, team, message] = ["email", "team", "message"].map((k) =>
    typeof value[k] === "string" ? value[k].trim() : "",
  );
  if (
    !/^\S+@[^\s@]+\.[^\s@]+$/.test(email) ||
    email.length > 254 ||
    !team ||
    team.length > 100 ||
    !message ||
    message.length > 1200
  )
    return 400;
  await write("INSERT INTO inquiries(email,team,message) VALUES(?,?,?)", [
    email,
    team,
    message,
  ]);
  return 201;
}
