// client/scripts/session-logo.mjs — the DevGenie logo at session start (CR-227 slice 5, BRIEF-148; owner, 2026-11-11).
//
// Run by the plugin's SessionStart hook (hooks/hooks.json, matcher startup|resume). Prints a logo systemMessage on
// every session start (CR-243 slice 2, BRIEF-296): Claude Code holds the DevGenie sign-in now, and a hook cannot see
// whether that connection is signed in, so the logo no longer depends on it. It reads no sign-in state and no token,
// and exits 0 on any error so a session start never fails because of it.
// CR-258 / BRIEF-309: adds the executing manifest version and a notice only for a newer matching disk-cache version.
import { openSync, fstatSync, readSync, closeSync } from "node:fs";
import { dirname, basename, join, isAbsolute } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// The logo (owner, 2026-11-10; docs/co-arch/evidence/cr227-signin-logo-draft_2026-11-10.txt).
export const LOGO = [
  "",
  "  ⣿⣿⣿⣿⣿⣿⣿⣿                              ⣿⣿⣿⣿⣿⣿⣿⣿                              ⣿⣿                ",
  "  ⣿⣿      ⣿⣿                          ⣿⣿                                                        ",
  "  ⣿⣿      ⣿⣿    ⣿⣿⣿⣿⣿⣿    ⣿⣿      ⣿⣿  ⣿⣿            ⣿⣿⣿⣿⣿⣿    ⣿⣿  ⣿⣿⣿⣿      ⣿⣿⣿⣿        ⣿⣿⣿⣿⣿⣿  ",
  "  ⣿⣿      ⣿⣿  ⣿⣿      ⣿⣿  ⣿⣿      ⣿⣿  ⣿⣿    ⣿⣿⣿⣿  ⣿⣿      ⣿⣿  ⣿⣿⣿⣿    ⣿⣿      ⣿⣿      ⣿⣿      ⣿⣿",
  "  ⣿⣿      ⣿⣿  ⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿  ⣿⣿      ⣿⣿  ⣿⣿      ⣿⣿  ⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿  ⣿⣿      ⣿⣿      ⣿⣿      ⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿",
  "  ⣿⣿      ⣿⣿  ⣿⣿            ⣿⣿  ⣿⣿    ⣿⣿      ⣿⣿  ⣿⣿          ⣿⣿      ⣿⣿      ⣿⣿      ⣿⣿        ",
  "  ⣿⣿⣿⣿⣿⣿⣿⣿      ⣿⣿⣿⣿⣿⣿⣿⣿      ⣿⣿        ⣿⣿⣿⣿⣿⣿⣿⣿    ⣿⣿⣿⣿⣿⣿⣿⣿  ⣿⣿      ⣿⣿    ⣿⣿⣿⣿⣿⣿      ⣿⣿⣿⣿⣿⣿⣿⣿",
  "",
  "  Agentic Code Engineering",
  "",
].join(String.fromCharCode(10));

const MAX_JSON_BYTES = 256 * 1024;
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

function readJson(path) {
  try {
    const fd = openSync(path, "r");
    try {
      const stat = fstatSync(fd);
      if (!stat.isFile() || stat.size > MAX_JSON_BYTES) return null;
      const buffer = Buffer.alloc(MAX_JSON_BYTES + 1);
      let length = 0;
      while (length < buffer.length) {
        const count = readSync(fd, buffer, length, buffer.length - length, null);
        if (count === 0) break;
        length += count;
      }
      if (length > MAX_JSON_BYTES) return null;
      return JSON.parse(buffer.toString("utf8", 0, length));
    } finally {
      closeSync(fd);
    }
  } catch {
    return null;
  }
}

function parseVersion(version) {
  const match = typeof version === "string" && /^\d+\.\d+\.\d+$/.exec(version);
  if (!match || match[0] !== version) return null;
  const parts = version.split(".").map(Number);
  return parts.every((part) => Number.isSafeInteger(part) && part >= 0) ? parts : null;
}

function cachedVersion(pluginRoot, manifest) {
  const name = manifest.name;
  if (typeof name !== "string" || !name || name === "." || name === ".." || basename(name) !== name) return null;
  const plugin = dirname(pluginRoot);
  const marketplace = dirname(plugin);
  const cache = dirname(marketplace);
  const plugins = dirname(cache);
  if (basename(pluginRoot) !== manifest.version || basename(plugin) !== name
      || basename(cache) !== "cache" || basename(plugins) !== "plugins") return null;

  const registry = readJson(join(plugins, "known_marketplaces.json"));
  const market = basename(marketplace);
  if (!isObject(registry) || !Object.hasOwn(registry, market)) return null;
  const entry = registry[market];
  if (!isObject(entry) || typeof entry.installLocation !== "string"
      || !entry.installLocation || !isAbsolute(entry.installLocation)) return null;
  const data = readJson(join(entry.installLocation, ".claude-plugin", "marketplace.json"));
  if (!isObject(data) || !Array.isArray(data.plugins)) return null;
  const matches = data.plugins.filter((entry) => isObject(entry) && entry.name === name);
  return matches.length === 1 ? parseVersion(matches[0].version) : null;
}

function isNewer(latest, installed) {
  for (let i = 0; i < installed.length; i++) {
    if (latest[i] !== installed[i]) return latest[i] > installed[i];
  }
  return false;
}

export async function run(deps = {}) {
  const out = deps.out ?? ((s) => process.stdout.write(s));
  let renderedLogo = LOGO;
  try {
    const pluginRoot = deps.pluginRoot ?? dirname(dirname(fileURLToPath(import.meta.url)));
    const manifest = readJson(join(pluginRoot, ".claude-plugin", "plugin.json"));
    const installed = isObject(manifest) ? parseVersion(manifest.version) : null;
    if (installed) {
      let tagline = `  Agentic Code Engineering v${manifest.version}`;
      try {
        const latest = cachedVersion(pluginRoot, manifest);
        if (latest && isNewer(latest, installed)) tagline += " · update available: run /devgenie:update";
      } catch {
        // An unavailable cache must not hide the installed version.
      }
      renderedLogo = LOGO.replace(/^ {2}Agentic Code Engineering$/m, tagline);
    }
  } catch {
    // An unavailable installed manifest leaves the bare logo.
  }
  try {
    out(`${JSON.stringify({ systemMessage: renderedLogo })}\n`);
  } catch {
    // nothing: no logo is the whole failure mode
  }
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  run().then((c) => { process.exitCode = c; }, () => { process.exitCode = 0; });
}
