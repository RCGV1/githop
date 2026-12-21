// Keep route fragments on result links. A guess starts with the two endpoints
// alone, so the URL doesn't reveal the number or names of intermediaries.
export function shareLinks(url, from, to, count, guessing) {
  const page = new URL(url);
  const person = to.toLowerCase() === "torvalds" ? "Linus Torvalds" : to;
  const hops = count + (count === 1 ? " hop" : " hops");
  if (guessing) {
    page.hash = "";
    page.search = new URLSearchParams({a:from, b:to, guess:"1"});
  }
  const text = guessing
    ? "How many hops separate " + from + " and " + person + " on GitHub?"
    : from + " → " + person + " in " + hops + " on GitHub. How close are you?";
  const intent = new URL("https://twitter.com/intent/tweet");
  intent.search = new URLSearchParams({text, url:page.href});
  return {url:page.href, text, intent:intent.href};
}

// Encode once per rendered card. A late callback can't replace a newer export.
export function pngExport(render, createCanvas = () => document.createElement("canvas")) {
  let pending;
  return {
    reset() { pending = undefined; },
    get() {
      return pending ??= new Promise((resolve, reject) => {
        const canvas = createCanvas();
        render(canvas);
        canvas.toBlob(blob => blob ? resolve(blob) : reject(Error("PNG unavailable")), "image/png");
      });
    }
  };
}
