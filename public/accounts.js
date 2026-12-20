// The exact handles below include automation registered as ordinary Users.
// Do not use /bot$/ or broad prefixes: they also match people such as abbot.
import { nonPeople } from "./account-audit.js";
const services = new Set([
  "github-actions",
  "github-advanced-security",
  "copilot",
  "copilot-pull-request-reviewer",
  "coderabbitai",
  "angular-robot",
  "claassistant",
  "meshtasticautomation",
  "pccibot",
  "gopherbot",
  "flathubbot",
  "greptile-app",
  "clanky-the-bot",
  "chatgpt-codex-connector",
  "sveltebot-app",
  "vercel",
  "cursor",
  "cursoragent",
  "ampagent",
  "dependabot",
  "renovate",
  "codecov",
  "codecov-commenter",
  "netlify",
  "claude",
  "gemini-code-assist",
  "linear",
  "sonarcloud",
  "devin-ai-integration",
  "microsoft-playwright-automation",
  "testclutch",
  "realtimekit-devprod",
  "presidentobamabot",
  "google-ml-butler",
  "clanky-the-clanker",
  "miss-islington",
  "apex-inc",
  "guniorobot",
  "llvmbot",
  "lock",
  "omarchybot",
  "antfubot",
  "ampprojectbot",
  "perfloop-agent",
  "dispatch-agent-poc",
]);
export const isGhost = (id) => /^ghost$/i.test(id);
export function excluded(id) {
  if (typeof id !== "string" || !id) return true;
  const handle = id.toLowerCase();
  return (
    isGhost(handle) ||
    services.has(handle) ||
    nonPeople.has(handle) ||
    /(?:\[bot\]|-bot)$/.test(handle)
  );
}
