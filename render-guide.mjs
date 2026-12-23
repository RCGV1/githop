import fs from "node:fs";

// Render only the blocks used by this guide. Escape source text, including
// raw HTML. No client-side Markdown dependency or external request.
export function guide(source, githubUrl = "") {
  const escape = text => text.replaceAll("&","&amp;").replaceAll("<","&lt;")
    .replaceAll(">","&gt;").replaceAll('"',"&quot;");
  const inline = text => escape(text).replace(/`([^`]+)`/g,"<code>$1</code>");
  const headings = [];
  const html = source.trim().split(/\n\n+/).map(block => {
    if (block.startsWith("# ")) return "<h1>"+inline(block.slice(2))+"</h1>";
    if (block.startsWith("## ")) {
      const name = block.slice(3);
      const id = name.toLowerCase().replace(/[^a-z0-9]+/g,"-");
      headings.push('<a href="#'+id+'">'+escape(name)+'</a>');
      return '<h2 id="'+id+'">'+escape(name)+'</h2>';
    }
    if (block.startsWith("```")) {
      if (!block.endsWith("```")) throw Error("Unclosed guide code block");
      return '<pre tabindex="0"><code>'+escape(block.split("\n").slice(1,-1).join("\n"))+'</code></pre>';
    }
    return "<p>"+inline(block)+"</p>";
  }).join("\n");
  const github = githubUrl ? '<a href="'+escape(githubUrl)+'">View on GitHub ↗</a>' : "GitHub release pending";
  const shell = fs.readFileSync("public/leaderboard.html","utf8");
  const header = shell.slice(shell.indexOf("<header>"),shell.indexOf("</header>")+9);
  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="icon" href="/favicon.svg" type="image/svg+xml"><title>How GitHop finds a path · GitHop</title>
<script src="/theme.js"></script>
<script type="module" src="/metrics.js"></script>
<link rel="stylesheet" href="/style.css"><link rel="stylesheet" href="/algorithm.css">
</head><body class="home">
${header}
<main id="guide">
<aside><div><strong>On this page</strong>${headings.join("")}</div></aside>
<article>
<div class="sources"><a href="/algorithm.md" download>Download Markdown ↓</a><span>${github}</span></div>
${html}
<a class="guide" href="#guide">Back to top ↑</a>
</article>
</main></body></html>`;
}
