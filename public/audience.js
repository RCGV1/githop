// Only fixed groups cross the network. Never transmit a URL or campaign string.
const groups = {
  github:["github.com"], hn:["news.ycombinator.com"], reddit:["reddit.com","redd.it"],
  x:["x.com","twitter.com","t.co"], linkedin:["linkedin.com","lnkd.in"],
  search:["google.com","bing.com","duckduckgo.com","search.yahoo.com","brave.com"],
  social:["bsky.app","mastodon.social","threads.net","facebook.com","instagram.com"]
};
export const sources = [...Object.keys(groups),"direct","other"];
export function sourceOf(referrer) {
  if (!referrer) return "direct";
  try {
    const {hostname:host}=new URL(referrer);
    if (host==="githop.app") return "direct";
    for(const [name,domains] of Object.entries(groups))
      if(domains.some(d=>host===d || host.endsWith("."+d)))return name;
  } catch {}
  return "other";
}

export function automated(ua) {
  return /bot\b|crawler|spider|headless|lighthouse|pagespeed|playwright|puppeteer|selenium|webdriver|phantomjs|prerender|preview|monitor|uptime|curl\/|wget\/|python-|facebookexternalhit|slurp|synthetic/i.test(ua);
}

export function visitType(previous,day) {
  if(previous===day)return null;
  const elapsed=Date.parse(day)-Date.parse(previous);
  return elapsed>0 && elapsed<=30*86400000 ? "return" : "new";
}
