export const modes = [
  "Coauthors",
  "DNA",
  "Files",
  "Reviews",
  "Fixes",
  "PRs",
  "Tags",
  "Issues",
  "Social",
  "Orgs",
];

// Integer points keep equal-cost routes independent of addition order.
// Hop count takes precedence. Costs rank prefixes at the same depth.
const penalty = {
  Coauthors: 0,
  DNA: 40,
  Files: 120,
  Reviews: 150,
  Fixes: 180,
  PRs: 250,
  Tags: 280,
  Issues: 350,
  Social: 1150,
  Orgs: 1450,
};
export function cost({ m, workCount }) {
  if (m === "Social" || m === "Orgs") return 1000 + penalty[m];
  return 820 + Math.round((180 + penalty[m]) / Math.sqrt(workCount || 1));
}
// Diminishing returns for independent work. Even a very prolific pair
// cannot justify an arbitrarily long detour.
export function finishBonus({ workCount, counts }) {
  if (!counts) return 0;
  const collaborationCount = ["Reviews", "Coauthors", "Fixes", "DNA"].reduce(
    (sum, m) => sum + (counts[m] || 0),
    0,
  );
  return (
    // Overlapping files alone do not justify routing everyone through
    // the most prolific maintainer. Reward recurrence, then flatten out.
    Math.min(1500, Math.round(900 * Math.log2(workCount || 1))) +
    (collaborationCount >= 3 ? 650 : 0)
  );
}
function weakest(path) {
  return path.reduce((i, e) => Math.max(i, modes.indexOf(e.m)), -1);
}
export function compare(a, b) {
  if (!a || !b) return Number(!a) - Number(!b);
  const total = (path) => path.reduce((sum, e) => sum + cost(e), 0);
  return a.length - b.length || total(a) - total(b);
}
export function tier(path) {
  if (!path.length) return "Same account";
  return [
    "Coauthored commit",
    "Line history",
    "Shared files",
    "Review or merge",
    "Issue fix",
    "PR activity",
    "Tag + reply",
    "Issue discussion",
    "Follow",
    "Shared organization",
  ][weakest(path)];
}
