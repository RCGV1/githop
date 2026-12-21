export const validUsername = value => /^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/i.test(value);
const reserved = new Set([
  "about", "account", "apps", "codespaces", "collections", "contact", "dashboard",
  "enterprise", "events", "explore", "features", "issues", "join", "login", "logout",
  "marketplace", "new", "notifications", "organizations", "orgs", "pricing", "pulls",
  "search", "security", "settings", "sponsors", "stars", "topics", "trending", "users"
]);

// Only the account segment is kept. Never fetch the pasted URL.
export function username(value) {
  const text = value.trim().replace(/^@/, "");
  const match = /^(?:https?:\/\/)?(?:(www|gist)\.)?github\.com\/([^/?#\s]+)(?:[/?#][^\s]*)?$/i.exec(text);
  if (!match) return text;
  const owner = match[2];
  if (!validUsername(owner) || reserved.has(owner.toLowerCase())) return text;
  // An anonymous Gist URL can have just an ID in place of an owner.
  if (match[1]?.toLowerCase() === "gist" && /^(?:[a-f\d]{20}|[a-f\d]{32})$/i.test(owner)) return text;
  return owner;
}

export function bindUsername(field) {
  // A pasted URL replaces the default target even if the caret isn't selecting it.
  field.addEventListener("paste", event => {
    if (field.readOnly) return;
    const value = event.clipboardData?.getData("text/plain") ?? "";
    const login = username(value);
    if (!validUsername(login) || !value.includes("/")) return;
    event.preventDefault();
    field.value = login;
    field.dispatchEvent(new Event("input", {bubbles:true}));
  });
  function normalize() {
    const login = username(field.value);
    if (validUsername(login) && field.value !== login) field.value = login;
  }
  field.addEventListener("input", event => {
    if (field.readOnly || event.isComposing) return;
    if (field.value.startsWith("@")) field.value = field.value.slice(1);
    // Wait for blur or submission when typing a URL one character at a time.
    if (event.inputType !== "insertText" || event.data?.length > 1) normalize();
  });
  field.addEventListener("blur", normalize);
}
