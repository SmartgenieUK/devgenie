// test/signin-plugin.mjs — CR-243 slice 2 (0.3.24): sign in through Claude Code's own /mcp Authenticate.
// CR-265 (0.3.26): the session logo and setup's first step are POSIX sh; the Node versions are gone.
// 0.3.33: the entry's one header holds a fixed value that never changes, and its one headersHelper, the version script,
// sends the real version at each connection (BUG-103); any other header or helper, no helper, or a client secret is refused.
//
// Pins the server entry (an oauth block with exactly the four values of the pre-registered public client, the one
// fixed header, the version headersHelper, no other header, no client secret), the absence of the removed sign-in scripts, the setup text
// (/mcp, Authenticate, no own-terminal sign-in command), the session logo, and the release version.
// No network, no node_modules, no real sign-in.
//   node test/signin-plugin.mjs
import { readFileSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => readFileSync(join(REPO, p), "utf8").split("\r").join("");
const VERSION = "0.3.33";
const SERVER = "https://devgenie.smartgenie.co.uk/mcp";
const OAUTH = {
  clientId: "devgenie-claude-code",
  callbackPort: 33418,
  authServerMetadataUrl: "https://account.smartgenie.co.uk/.well-known/oauth-authorization-server",
  scopes: "mcp.access offline_access",
};

let failures = 0;
function check(name, cond, detail = "") {
  if (cond) console.log(`  ok   ${name}`);
  else {
    console.log(`  FAIL ${name}${detail ? " — " + detail : ""}`);
    failures++;
  }
}

const mcp = JSON.parse(read("plugins/devgenie/.mcp.json"));
const servers = Object.keys(mcp.mcpServers || {});
const entry = mcp.mcpServers?.["devgenie-core"] || {};
// Git for Windows checks text out with CRLF by default, which breaks a shell script: every shipped .sh must be pinned to LF.
{
  const git = (...args) => spawnSync("git", args, { cwd: REPO, encoding: "utf8" });
  const scripts = git("ls-files", "--", "*.sh").stdout.split("\n").filter(Boolean);
  const loose = git("check-attr", "eol", "--", ...scripts).stdout.split("\n").filter((line) => line && !line.endsWith(": eol: lf"));
  check("every shell script keeps LF line endings on Windows", scripts.length > 0 && loose.length === 0, `${scripts.length} scripts, not pinned: ${loose.length}`);
}
check("one server, devgenie-core", servers.length === 1 && servers[0] === "devgenie-core");
check("http to the DevGenie server", entry.type === "http" && entry.url === SERVER);
check("the entry has only type, url, headers, headersHelper and oauth", JSON.stringify(Object.keys(entry).sort()) === JSON.stringify(["headers", "headersHelper", "oauth", "type", "url"]),
  Object.keys(entry).join(","));
check("the oauth block is exactly the public client's four values",
  JSON.stringify(entry.oauth) === JSON.stringify(OAUTH), JSON.stringify(entry.oauth));
const plugin = JSON.parse(read("plugins/devgenie/.claude-plugin/plugin.json"));
// Claude Code files a login under a hash of type, url and headers: change this name or value and every customer is signed out.
const HEADERS = { "X-DevGenie-Plugin-Version": "not-sent" };
check("headers are exactly the one fixed header, whatever the plugin version", JSON.stringify(entry.headers) === JSON.stringify(HEADERS),
  JSON.stringify(entry.headers));
// BUG-103: the version travels in the helper's output, never in the entry, so the entry is the same in every release.
const HELPER = 'sh "${CLAUDE_PLUGIN_ROOT}/scripts/version-header.sh"';
check("the one headersHelper is exactly the version script; no client secret, no Bearer",
  entry.headersHelper === HELPER && !/secret|bearer|"authorization"/i.test(JSON.stringify(mcp)), JSON.stringify(entry.headersHelper));
{
  const r = spawnSync("sh", [join(REPO, "plugins/devgenie/scripts/version-header.sh")], { encoding: "utf8",
    env: { PATH: process.env.PATH, CLAUDE_PLUGIN_ROOT: join(REPO, "plugins/devgenie") } });
  check("the version script sends this release's version in the one header and exits 0",
    r.status === 0 && r.stdout.trim() === JSON.stringify({ "X-DevGenie-Plugin-Version": plugin.version }), JSON.stringify([r.status, r.stdout, r.stderr]));
}

for (const p of ["scripts/signin-lib.mjs", "scripts/signin.mjs", "scripts/headers-helper.mjs",
  "scripts/session-logo.mjs", "skills/setup/setup.mjs"]) {
  check(`plugins/devgenie/${p} is gone`, !existsSync(join(REPO, "plugins/devgenie", p)));
}
for (const p of ["skills/setup/SKILL.md", "skills/setup/setup.sh", "scripts/session-logo.sh", "skills/account/SKILL.md"]) {
  check(`ships plugins/devgenie/${p}`, existsSync(join(REPO, "plugins/devgenie", p)));
}

const skill = read("plugins/devgenie/skills/setup/SKILL.md");
check("setup sends sign-in to /mcp Authenticate", /`\/mcp`/.test(skill) && /Authenticate/.test(skill) && skill.includes("plugin:devgenie:devgenie-core"));
check("setup no longer sends sign-in to a terminal of the user's own or names the helper",
  !/terminal of your own|signin\.mjs|headers-helper|headersHelper/i.test(skill));
for (const name of ["setup", "account"]) {
  const text = read(`plugins/devgenie/skills/${name}/SKILL.md`);
  check(`${name} describes the sign-in page: an email address, Google for Gmail, an emailed code for the rest`,
    /type your email address/i.test(text) && /Gmail address goes on to Google/.test(text) && /6-digit code/.test(text));
  check(`${name} says the same email address keeps the account and plan`, /same email address/.test(text) && /account and plan/.test(text));
  check(`${name} names the logout command only for switching account and for no active account`,
    text.split("\n").filter((l) => l.includes("claude mcp logout")).every((l) => /switch account\.\*\*|has no active account for this sign-in/.test(l)));
  check(`${name} gives its own advice when no account is active, not the server's older message`,
    /`UPGRADE_REQUIRED`\*\*[^\n]*do \*\*not\*\* show the error's `message`/.test(text) && /signing in creates a free one\. If the page says/.test(text));
  check(`${name} gives no advice that fits only the old page`, !/Microsoft|reuses the browser|same way as last time/i.test(text));
}
const update = read("plugins/devgenie/skills/update/SKILL.md");
check("update: when a sign-in is needed, Authenticate and not Reconnect, then check with /devgenie:account",
  /"Needs authentication"[^\n]*Authenticate[^\n]*Reconnect is not enough[^\n]*\/devgenie:account/.test(update));
const helper = read("plugins/devgenie/skills/setup/setup.sh");
check("the setup helper names /mcp and imports no removed script", /\/mcp/.test(helper) && !/signin-lib|signin\.mjs|headers-helper/.test(helper));
check("the session logo names no removed script", !/signin-lib|signin\.mjs|headers-helper/.test(read("plugins/devgenie/scripts/session-logo.sh")));
check("setup runs its helper with sh", skill.includes('sh "${CLAUDE_PLUGIN_ROOT}/skills/setup/setup.sh"'));
const hooks = JSON.parse(read("plugins/devgenie/hooks/hooks.json"));
const startCmds = (hooks.hooks?.SessionStart || []).flatMap((m) => m.hooks || []).map((h) => h.command);
check("the SessionStart hook runs the logo with sh, not Node",
  JSON.stringify(startCmds) === JSON.stringify(['sh "${CLAUDE_PLUGIN_ROOT}/scripts/session-logo.sh"']), JSON.stringify(startCmds));

const market = JSON.parse(read(".claude-plugin/marketplace.json"));
check("plugin.json declares no install options (no userConfig)", !("userConfig" in plugin), Object.keys(plugin.userConfig || {}).join(","));
check(`plugin.json is ${VERSION}`, plugin.version === VERSION, plugin.version);
check(`marketplace.json is ${VERSION}`, market.plugins?.some((p) => p.version === VERSION));

console.log(`\nSIGNIN-PLUGIN: ${failures ? `FAIL (${failures} failed)` : "OK"}`);
process.exit(failures ? 1 : 0);
