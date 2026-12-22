// Only for build-verified historical work records. The UTC hour
// and artifact URL contain all the information needed to restore a label.
export function archiveRow(profile) {
  const [owner,writer,,,url] = profile.edges[0];
  return [Date.parse(profile.offline+":00:00Z")/3600000,owner,writer,url];
}

export function unpackGraph(graph) {
  if (!graph.archive?.length) return graph;
  const extra = graph.archive.map(([hour,owner,writer,url]) => {
    const offline = new Date(hour*3600000).toISOString().slice(0,13);
    const [path,comment] = url.split("#");
    const review=comment?.startsWith("pullrequestreview-");
    const commit=path.split("/")[2]==="commit";
    const mode = commit ? "Coauthors" : review || !comment ? "Reviews" : path.split("/")[2] === "pull" ? "PRs" : "Issues";
    const label = (commit ? "Co-authored " : review ? "Reviewed " : comment ? "Commented on " : "Merged ") + path;
    return {a:writer,offline,groups:[],edges:[[owner,writer,mode,label,url]]};
  });
  return {profiles:graph.profiles.concat(extra),legends:graph.legends};
}
