#!/usr/bin/env node
// Offline project cleanup, composing the installed practices' existing undo paths.
import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, rmdirSync, writeFileSync } from "node:fs";
import { delimiter, dirname, isAbsolute, join, parse, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { homedir } from "node:os";
import { CREATED_PATHS, info, protectedPath, readProjects } from "./projects.mjs";
import { blockText, blockUnedited } from "../../task/scripts/task-report.mjs";

const SETTINGS = ".claude/settings.json", LOCAL_SETTINGS = ".claude/settings.local.json";
const STAGED = [
  ".devgenie/kit/task/claude-block.md",
  ".devgenie/kit-incoming/test/files/TESTING.md",
  ".devgenie/kit-incoming/cac/files/ADMISSION.md",
  ".devgenie/kit-incoming/cac/files/cac-check.mjs",
];
// What /devgenie:new stages for its process kits, named and removed like the staged kit files above.
const PROCESS_STAGED = [".devgenie/kit-incoming/raise.json", ".devgenie/kit-incoming/cac.json", ".devgenie/kit-incoming/hitl.json", ".devgenie/kit-incoming/install-process.mjs"];
const LEFTOVERS = ["task-pointer.off", "sessions.off", "tasks.jsonl", "closes.jsonl", "compactor.jsonl", "briefs.jsonl", "sessions.jsonl", "test-runs.jsonl", "test-receipt.json", "admissions.jsonl", "dashboard.html", "events.jsonl", "ownership.json"].map((p) => ".devgenie/" + p);
const OWNERSHIP = ".devgenie/ownership.json";
const OWNABLE = ["sessions", "cac", "test", "task", "raise", "coarch"]; // the practices whose install record has moved into the ownership record; the others keep their own file
const FIXED_DIRS = [".devgenie/kit/task", ".devgenie/kit/raise", ".devgenie/kit/hitl", ".devgenie/kit/cac", ".devgenie/kit/test/files", ".devgenie/kit/test", ".devgenie/kit", ".devgenie/evidence-gate", ".devgenie/kit-incoming", ".devgenie/sessions", ".devgenie/events.lock"];
const BUILT = ["state.json", "config.json", "intake.json", "intake-decision.json", "gate.json", "profile.json", "design.json", "gate-ledger.jsonl"].map((p) => ".devgenie/" + p)
  .concat([".claude/statusline.mjs", ".claude/statusline.sh", ".claude/hooks/record-tokens.sh"]);
const PRACTICES = [
  ["task", ".devgenie/task-pointer.json", "../../task/scripts/task.mjs"],
  ["test", ".devgenie/test-gate.install.json", "../../test/scripts/install.mjs"],
  ["cac", ".devgenie/cac.install.json", "../../cac/scripts/install.mjs"],
  ["sessions", ".devgenie/sessions.install.json", "../../sessions/scripts/sessions.mjs"],
  ["raise", ".devgenie/kit-raise.json", "../../raise/scripts/kit-install.mjs"],
  ["coarch", ".devgenie/kit/coarch.json", "../../coarch/scripts/briefs.mjs"],
];
// /devgenie:new's served composition keeps one record per process kit; the evidence gate keeps its own (neither is in the ownership record).
const PROCESS = ["raise", "cac", "hitl"];
const processRecord = (kit) => ".devgenie/kit/" + kit + "/.installed.json";
const PROCESS_EXTRA = [".devgenie/cac-check.mjs", ".devgenie/cac-hook.mjs", ".devgenie/cac-local-records.mjs", ".devgenie/cac.json"];
const processHandler = (kit) => kit === "raise"
  ? { type: "command", command: 'node "$CLAUDE_PROJECT_DIR/.devgenie/kit/raise/records.mjs" hook', timeout: 10 }
  : { type: "command", command: "node", args: ["${CLAUDE_PROJECT_DIR}/.devgenie/cac-hook.mjs"], timeout: 10 };
const BLOCK_FILE = ".devgenie/kit/hitl/PROJECT-PROCESS.md";
const EVIDENCE = ".devgenie/evidence-gate/installed.json", EVIDENCE_SCRIPT = "../../evidence/scripts/install.mjs";
// The gate's per-session read receipts (methodology/kit/evidence/files/.claude/hooks/evidence-gate.mjs readsFile). The gate appends to
// them and keeps no fingerprint, so an edit cannot be told apart: they are named and kept, never deleted.
const EVIDENCE_RECEIPT = /^\.devgenie\/evidence-gate\/reads-[A-Za-z0-9._-]+\.txt$/;
const EVIDENCE_HOOKS = [
  { event: "UserPromptSubmit", matcher: undefined, mode: "remind" },
  { event: "PostToolUse", matcher: "Read|Write|Edit|MultiEdit", mode: "after" },
  { event: "PreToolUse", matcher: "Write|Edit|MultiEdit", mode: "check" },
];
const evidenceHook = (mode) => ({ type: "command", command: "node", args: ["${CLAUDE_PROJECT_DIR}/.claude/hooks/evidence-gate.mjs", mode], timeout: 10 });
const plain = (o) => o !== null && typeof o === "object" && !Array.isArray(o);
// Line endings are not content, exactly as each practice's own undo decides. Text is fingerprinted with CRLF read as LF, and a
// recorded fingerprint taken over the raw, LF or CRLF form of the same text still matches (records written before this rule hold either).
const eol = (b, to) => Buffer.from(Buffer.from(b).toString("latin1").replace(/\r?\n/g, to), "latin1");
const digest = (b) => createHash("sha256").update(b).digest("hex");
// The test installer's staging file, which a stopped run can leave. A record of an older version names none: it is derived from the record.
const testStaging = (r) => `.devgenie/test-gate.install.${r.staging ?? digest(JSON.stringify(r)).slice(0, 16)}.tmp`;
const owns = (recorded, b) => [Buffer.from(b), eol(b, "\n"), eol(b, "\r\n")].some((x) => digest(x) === recorded);
const sameText = (a, b) => eol(a, "\n").equals(eol(b, "\n"));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const formatted = (o) => Buffer.from(JSON.stringify(o, null, 2) + "\n");
const outside = (p) => isAbsolute(p) || p === ".." || p.startsWith(".." + sep);
const local = (root, p) => relative(root, p).split(sep).join("/");
const depth = (p) => p.split("/").length;
const deepest = (a, b) => depth(b) - depth(a) || b.localeCompare(a);
const say = (s) => console.log(s);
const refuse = (message) => { throw new Error(message); };
const display = (s) => String(s).replace(/[\r\n\t]/g, " ");
const realKey = (path) => { const real = realpathSync(path); return process.platform === "win32" ? real.toLowerCase() : real; };
function homeDevGenie(p, name) {
  if (name !== ".devgenie") return false;
  if (realKey(p.root) === realKey(homedir())) return true;
  const target = join(p.root, name), home = join(homedir(), name);
  return !!info(target) && !!info(home) && realKey(target) === realKey(home);
}
function safeRelative(p) {
  return typeof p === "string" && p !== "" && ![...p].some((c) => c === "\\" || c === ":" || c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127) && !p.startsWith("/") &&
    p.split("/").every((part) => part !== "" && part !== "." && part !== ".." && !/[. ]$/.test(part));
}
function validPath(p) {
  if (!safeRelative(p)) refuse("An install record names an unsafe project path.");
  return p;
}
const kitDestination = (name, path) => (name === "raise" ? ".devgenie/kit/raise/" : "") + path.slice(6);
function jsonAt(p, name) {
  try { return JSON.parse(readFileSync(join(p.root, name), "utf8")); }
  catch { refuse("Cannot read the saved record at " + name + "."); }
}
function readRecords(p) {
  const records = {}, names = new Map();
  const add = (name, directory = false) => { validPath(name); names.set(name, directory); };
  for (const name of [SETTINGS, LOCAL_SETTINGS, "CLAUDE.md", ...LEFTOVERS, ...STAGED, ...PROCESS_STAGED, ...BUILT, "metrics/token-ledger.jsonl"]) add(name);
  for (const name of [".devgenie", ".claude", ".claude/hooks", ...FIXED_DIRS]) add(name, true);
  add(".claude/settings.json.tmp-" + process.pid);
  add(".devgenie/cac.install.json.tmp-" + process.pid);
  add(".devgenie/briefs.jsonl.tmp");
  for (const name of p.entry?.created ?? []) { if (!CREATED_PATHS.includes(name)) refuse("Unsafe created path."); add(name, ![SETTINGS, "CLAUDE.md"].includes(name)); }
  let owned = {};
  const ownStat = info(join(p.root, OWNERSHIP));
  if (ownStat) {
    if (ownStat.isSymbolicLink() || !ownStat.isFile()) refuse("The ownership record is linked or cannot be checked.");
    const o = jsonAt(p, OWNERSHIP);
    if (!plain(o) || o.v !== 1 || !plain(o.practices)) refuse("The ownership record has an unexpected shape.");
    for (const name of Object.keys(o.practices)) if (!OWNABLE.includes(name)) refuse("The ownership record names a practice this version cannot remove."); // rule: known-practices
    owned = o.practices;
  }
  const hashOk = (v) => typeof v === "string" && /^[a-f0-9]{64}$/.test(v);
  const booleans = (r, keys) => { if (keys.some((k) => typeof r[k] !== "boolean")) refuse("An install record has an unexpected flag."); };
  for (const [name, marker, script] of PRACTICES) {
    add(marker);
    const fromOwnership = Object.hasOwn(owned, name); // rule: ownership-first
    if (!fromOwnership && !info(join(p.root, marker))) continue;
    const r = fromOwnership ? owned[name] : jsonAt(p, marker); // rule: ownership-wins
    if (!plain(r)) refuse("An install record is not an object.");
    if (name === "raise" || name === "coarch") {
      if (!Array.isArray(r.files) || !r.files.length) refuse("A saved kit has no checkable files list.");
      const seen = new Set();
      for (const f of r.files) {
        if (!plain(f) || typeof f.body !== "string") refuse("A saved kit has an uncheckable body.");
        validPath(f.path);
        if (seen.has(f.path) || !f.path.startsWith("files/") || !safeRelative(f.path.slice(6))) refuse("A saved kit has an unsafe or duplicate path.");
        add(kitDestination(name, f.path));
        seen.add(f.path);
      }
    } else {
      if (!plain(r.files)) refuse("An install record has no checkable file hashes.");
      for (const [file, hash] of Object.entries(r.files)) {
        if (!hashOk(hash)) refuse("An install record has an invalid file hash.");
        if (name === "task") { validPath(file); add(".claude/hooks/" + file); }
        else add(file);
        if (name === "sessions" && !["statusline.sh", "statusline.mjs", "session-end.mjs", "step-log.mjs", "local-records.mjs"].some((f) => file === ".devgenie/sessions/" + f)) refuse("Unexpected session output path.");
        if (name === "cac" && ![".devgenie/cac-check.mjs", ".devgenie/cac-hook.mjs", ".devgenie/cac-local-records.mjs"].includes(file) && !file.startsWith(".devgenie/kit/cac/")) refuse("Unexpected admission output path.");
      }
      if (name === "task") {
        booleans(r, ["block"]);
        if (["settings_created", "hooks_created", "end_created"].some((k) => k in r && typeof r[k] !== "boolean")) refuse("An install record has an unexpected flag.");
        if (r.block_sha !== undefined && !hashOk(r.block_sha)) refuse("An install record has an invalid block fingerprint.");
        if (!Array.isArray(r.settings) || r.settings.some((s) => !plain(s) || typeof s.event !== "string" || typeof s.command !== "string")) refuse("Unexpected task settings record.");
      } else if (name === "sessions") {
        booleans(r, ["hook_added", "statusline_added", "settings_created"]);
        if (["statusline_local", "local_created"].some((k) => k in r && typeof r[k] !== "boolean")) refuse("An install record has an unexpected flag.");
      } else {
        booleans(r, ["config_created", "settings_created", "hook_added"]);
        if ("hooks_created" in r && typeof r.hooks_created !== "boolean") refuse("An install record has an unexpected flag.");
        const config = ".devgenie/" + (name === "test" ? "test-gate" : "cac") + ".json";
        add(config);
        if (r.config_created && !hashOk(r.config_sha)) refuse("An install record has an invalid configuration hash.");
        if (name === "test") {
          if (r.staging !== undefined && !/^[0-9a-f]{16}$/.test(r.staging)) refuse("An install record has an unexpected staging name.");
          add(testStaging(r));
          if (r.replaced !== undefined && (!plain(r.replaced) || !Object.values(r.replaced).every(hashOk))) refuse("An install record has an invalid file hash.");
        }
        if (name === "cac") {
          if (!Array.isArray(r.directories) || new Set(r.directories).size !== r.directories.length) refuse("Unexpected recorded directories.");
          for (const dir of r.directories) {
            add(dir, true);
            if (![".devgenie", ".devgenie/kit", ".devgenie/kit/cac", ".claude"].includes(dir) && !dir.startsWith(".devgenie/kit/cac/")) refuse("Unexpected recorded directory.");
          }
          if (r.config_created ? !hashOk(r.config_sha) : r.config_sha !== null) refuse("Unexpected configuration ownership.");
          if (r.hook_added) {
            if (!hashOk(r.settings_sha)) refuse("Invalid saved settings hash.");
            if (r.settings_created) { if (r.settings_original !== null) refuse("Unexpected saved settings."); }
            else {
              if (typeof r.settings_original !== "string") refuse("Missing original settings.");
              const bytes = Buffer.from(r.settings_original, "base64");
              if (bytes.toString("base64") !== r.settings_original) refuse("Invalid original settings.");
              try { validateSettings(JSON.parse(bytes.toString("utf8"))); }
              catch { refuse("Original settings cannot be checked."); }
            }
          } else if (r.settings_created || r.settings_original !== null || r.settings_sha !== null) refuse("Unexpected settings ownership.");
        }
      }
    }
    const sibling = fileURLToPath(new URL(script, import.meta.url));
    if (!info(sibling)?.isFile()) refuse("A required undo script is missing: " + script + ".");
    records[name] = r;
  }
  records.process = {};
  for (const kit of PROCESS) {
    const marker = processRecord(kit);
    add(marker);
    if (!info(join(p.root, marker))) continue;
    const m = jsonAt(p, marker);
    if (!plain(m) || m.v !== 1 || m.practice !== kit || !plain(m.files) || !Array.isArray(m.directories)) refuse("A saved process kit record has an unexpected shape.");
    for (const [file, entry] of Object.entries(m.files)) {
      validPath(file);
      if (!(file.startsWith(".devgenie/kit/" + kit + "/") || (kit === "cac" && PROCESS_EXTRA.includes(file))) || !plain(entry) || !hashOk(entry.sha)) refuse("A saved process kit record names an unexpected file.");
      add(file);
    }
    for (const dir of m.directories) validPath(dir);
    if (m.hook != null && (kit === "hitl" || !plain(m.hook) || !isDeepStrictEqual(m.hook.handler, processHandler(kit)) || m.hook.matcher !== (kit === "raise" ? "Write|Edit|MultiEdit" : "Bash"))) refuse("A saved process kit record has an unexpected hook.");
    records.process[kit] = m;
  }
  add(EVIDENCE);
  if (info(join(p.root, EVIDENCE))) {
    const m = jsonAt(p, EVIDENCE);
    if (!plain(m) || !Array.isArray(m.files) || !Array.isArray(m.hooks) || m.hooks.some((h) => !EVIDENCE_HOOKS.some((e) => e.mode === h))
      || ("settings_created" in m && typeof m.settings_created !== "boolean")) refuse("The evidence gate record has an unexpected shape.");
    for (const file of m.files) add(validPath(file));
    if (!info(fileURLToPath(new URL(EVIDENCE_SCRIPT, import.meta.url)))?.isFile()) refuse("A required undo script is missing: " + EVIDENCE_SCRIPT + ".");
    records.evidence = m;
  }
  return { records, names };
}
function validateSettings(settings) {
  if (!plain(settings) || ("hooks" in settings && !plain(settings.hooks))) refuse("Project settings have an uncheckable shape.");
  for (const groups of Object.values(settings.hooks ?? {})) {
    if (!Array.isArray(groups) || groups.some((g) => !plain(g) || !Array.isArray(g.hooks) || g.hooks.some((h) => !plain(h)))) refuse("Project hooks have an uncheckable shape.");
  }
  return settings;
}
/** Drop a process kit's recorded handler from its own group (a group with extra fields is a developer edit), as its undo does. */
function withoutProcessHook(obj, hook) {
  const pre = obj.hooks?.PreToolUse;
  if (!Array.isArray(pre)) return false;
  let changed = false;
  obj.hooks.PreToolUse = pre.flatMap((g) => {
    if (g.matcher !== hook.matcher || Object.keys(g).some((k) => !["matcher", "hooks"].includes(k))) return [g];
    const hooks = g.hooks.filter((h) => !isDeepStrictEqual(h, hook.handler));
    if (hooks.length === g.hooks.length) return [g];
    changed = true;
    return hooks.length ? [{ ...g, hooks }] : [];
  });
  if (!obj.hooks.PreToolUse.length) delete obj.hooks.PreToolUse;
  if (!Object.keys(obj.hooks).length) delete obj.hooks;
  return changed;
}
/** CLAUDE.md without the process block, or null when the block there is not the recorded, unedited one. */
// The record holds the block as written (LF); a checkout may have turned CLAUDE.md to CRLF, so both forms are looked for.
function withoutProcessBlock(md, block) {
  for (const nl of ["\n", "\r\n"]) {
    const form = block ? block.replace(/\r?\n/g, nl) : "", i = form ? md.indexOf(form) : -1;
    if (i === -1) continue;
    const before = md.slice(0, i);
    return (before.endsWith(nl + nl) ? before.slice(0, -2 * nl.length) : before) + md.slice(i + form.length);
  }
  return null;
}
const PROCESS_BEGIN = "<!-- devgenie:project-process:begin -->";
function checkPath(p, target, directory) {
  if (outside(relative(p.root, target))) refuse("A recorded path leaves the project.");
  let probe = p.root;
  const parts = relative(p.root, target).split(sep).filter(Boolean);
  for (let i = -1; i < parts.length; i++) {
    if (i >= 0) probe = join(probe, parts[i]);
    const stat = info(probe);
    if (!stat) return;
    // A DevGenie hook can release a lock folder (.devgenie/events.lock) between this look and the resolve; a path that
    // is gone by then is treated as absent, as above. Anything else that fails to resolve still throws.
    // A link is refused before it is resolved, so a link to nowhere is never taken for a path that is gone.
    let real;
    if (!stat.isSymbolicLink()) try { real = realpathSync(probe); } catch (error) { if (error?.code === "ENOENT") return; throw error; }
    if (stat.isSymbolicLink() || outside(relative(p.root, real))) refuse("A project path is a symbolic link, junction or outside the project: " + local(p.root, probe));
    if (i < parts.length - 1 || directory === true) {
      if (!stat.isDirectory()) refuse("A project directory cannot be checked: " + local(p.root, probe));
    } else if (directory === false && !stat.isFile()) refuse("A project file is not regular: " + local(p.root, probe));
    else if (!stat.isFile() && !stat.isDirectory()) refuse("An unsupported project entry was found.");
  }
}
function directoryParents(data) {
  const parents = new Set();
  for (const [name, directory] of data.names) {
    let parent = directory ? name : dirname(name).split(sep).join("/");
    while (parent !== ".") { parents.add(parent); parent = dirname(parent).split(sep).join("/"); }
  }
  return [...parents].sort();
}
function inventory(p, visit = () => {}, parents = []) {
  const nodes = new Map();
  function scan(name) {
    const absolute = join(p.root, name);
    if (protectedPath(absolute)) { nodes.set(name, { type: "protected" }); return; }
    visit(absolute);
    const stat = info(absolute);
    if (!stat) return;
    nodes.set(name, { type: stat.isSymbolicLink() ? "link" : stat.isDirectory() ? "directory" : "file" });
    if (!stat.isDirectory() || stat.isSymbolicLink()) return;
    let children;
    try { children = readdirSync(absolute); } catch (error) { if (error?.code === "ENOENT") { nodes.delete(name); return; } throw error; } // a released lock folder
    for (const child of children.sort()) scan(name + "/" + child);
  }
  for (const name of [".claude", ".devgenie"]) scan(name);
  // Outside the cleanup trees, inspect only named parents and their immediate entries.
  for (const name of parents) {
    if (name === ".claude" || name.startsWith(".claude/") || name === ".devgenie" || name.startsWith(".devgenie/")) continue;
    const absolute = join(p.root, name);
    visit(absolute);
    const stat = info(absolute);
    if (!stat) continue;
    nodes.set(name, { type: stat.isSymbolicLink() ? "link" : stat.isDirectory() ? "directory" : "file" });
    if (!stat.isDirectory() || stat.isSymbolicLink()) continue;
    for (const child of readdirSync(absolute).sort()) {
      const key = name + "/" + child, target = join(p.root, key);
      visit(target);
      const entry = info(target);
      if (entry) nodes.set(key, { type: entry.isSymbolicLink() ? "link" : entry.isDirectory() ? "directory" : "file" });
    }
  }
  return nodes;
}
function preflightProject(p) {
  // Inspect the supplied spelling before any canonicalisation can conceal a link.
  let ancestor = parse(p.root).root;
  for (const part of relative(ancestor, p.root).split(sep).filter(Boolean)) {
    ancestor = join(ancestor, part);
    const stat = info(ancestor);
    if (!stat || stat.isSymbolicLink() || !stat.isDirectory()) refuse("The project root has a linked or uncheckable parent.");
  }
  inventory(p, (absolute) => checkPath(p, absolute));
  const data = readRecords(p);
  for (const [name, directory] of data.names) checkPath(p, join(p.root, name), directory);
  inventory(p, (absolute) => checkPath(p, absolute), directoryParents(data));
  for (const [folder, reserved] of [
    [".claude", (name) => name.startsWith("settings.json.tmp")],
    [".devgenie", (name) => name.startsWith("cac.install.json.tmp-") || name === "briefs.jsonl.tmp"],
  ]) {
    if (info(join(p.root, folder))) for (const name of readdirSync(join(p.root, folder))) {
      if (reserved(name)) refuse("A reserved undo staging entry already exists: " + folder + "/" + name);
    }
  }
}
function preflightHardlinks(p, names) {
  const paths = new Set([p.root]);
  for (const name of names) {
    let path = join(p.root, name);
    while (path !== p.root) { paths.add(path); path = dirname(path); }
  }
  for (const path of paths) {
    if (protectedPath(path)) continue;
    const stat = info(path);
    if (stat?.isFile() && stat.nlink > 1) refuse("A project file has hard links: " + local(p.root, path));
  }
}

// A read-only model of the existing undo decisions. Its output is also the apply report.
function projectPlan(p, data, nodes) {
  const lines = ["Practice removal may create .devgenie/events.jsonl during apply; final cleanup removes that history too."], reported = new Set(), cleanup = [];
  function include(name) {
    let current = name;
    while (current && current !== ".") {
      if (!nodes.has(current)) {
        const stat = info(join(p.root, current));
        if (stat) nodes.set(current, { type: stat.isSymbolicLink() ? "link" : stat.isDirectory() ? "directory" : "file" });
      }
      const parent = dirname(current).split(sep).join("/");
      if (parent === current) break;
      current = parent;
    }
  }
  for (const name of data.names.keys()) include(name);
  const has = (name) => nodes.has(name);
  const bytes = (name) => {
    const node = nodes.get(name);
    if (!node || node.type !== "file") return null;
    node.bytes ??= readFileSync(join(p.root, name));
    return node.bytes;
  };
  const text = (name) => bytes(name)?.toString("utf8") ?? "";
  function notice(line, name) { lines.push(display(line)); if (name) reported.add(name); }
  function remove(name, message = "removes: " + name, own = false) {
    if (!has(name)) return;
    nodes.delete(name);
    notice(message, name);
    if (own && name !== ".devgenie/events.jsonl") cleanup.push({ name, type: "file" });
  }
  function emptyDirectory(name, own = false) {
    if (homeDevGenie(p, name)) {
      if (!reported.has(name)) notice("keeps: .devgenie (your home DevGenie folder is never removed)", name);
      return;
    }
    if (nodes.get(name)?.type !== "directory" || [...nodes.keys()].some((key) => key.startsWith(name + "/"))) return;
    nodes.delete(name);
    notice("removes: " + name, name);
    if (own && name !== ".devgenie/events.lock") cleanup.push({ name, type: "directory" });
  }
  function prune(name, stop) {
    while (name !== stop && has(name)) {
      const before = has(name); emptyDirectory(name);
      if (before && has(name)) break;
      name = dirname(name).split(sep).join("/");
    }
  }
  function write(name, value) { nodes.set(name, { type: "file", bytes: Buffer.isBuffer(value) ? value : Buffer.from(value) }); }
  const settings = () => validateSettings(has(SETTINGS) ? JSON.parse(text(SETTINGS)) : {});
  function settingsChanges(next) {
    const entries = (obj) => [...Object.values(obj.hooks ?? {}).flatMap((groups) => groups.flatMap((g) => g.hooks)), ...(plain(obj.statusLine) ? [obj.statusLine] : [])];
    const remaining = entries(next);
    for (const entry of entries(settings())) {
      const index = remaining.findIndex((h) => same(h, entry));
      if (index !== -1) remaining.splice(index, 1);
      else if (typeof entry.command === "string") notice("removes: " + SETTINGS + " hook entry " + entry.command + " (any change you made to that entry goes too)");
    }
  }
  function saveSettings(value, name, removeEmpty = false) {
    settingsChanges(value);
    const next = formatted(value), prior = bytes(SETTINGS);
    if (removeEmpty && Object.keys(value).length === 0) remove(SETTINGS);
    else {
      if (!prior || !prior.equals(next)) notice("removes: " + SETTINGS + " " + name + " settings entries");
      write(SETTINGS, next);
    }
  }
  function owned(name, ...hashes) {
    if (!has(name)) return;
    if (bytes(name) && hashes.some((hash) => owns(hash, bytes(name)))) remove(name);
    else notice("kept: " + name + " (differs from the DevGenie original)", name);
  }
  const r = data.records;
  if (r.task) {
    if (r.task.block) {
      const md = text("CLAUDE.md"), start = "<!-- task-pointer:start -->", end = "<!-- task-pointer:end -->";
      const a = md.indexOf(start), b = md.indexOf(end);
      if (a !== -1 && b > a) {
        if (!blockUnedited(blockText(md), r.task.block_sha)) notice("keeps: CLAUDE.md task block (you edited it, so it stays; delete it by hand if you no longer want it)");
        else {
          write("CLAUDE.md", (md.slice(0, a).replace(/\n+$/, "\n") + md.slice(b + end.length).replace(/^\n/, "")).replace(/^\n+$/, ""));
          notice("removes: CLAUDE.md task block between its markers");
        }
      }
    }
    if (r.task.settings.length) {
      const obj = settings();
      for (const entry of r.task.settings) {
        const groups = obj.hooks?.[entry.event];
        if (!groups) continue;
        for (const group of groups) group.hooks = group.hooks.filter((h) => h.command !== entry.command);
        obj.hooks[entry.event] = groups.filter((g) => g.hooks.length > 0);
        if (!obj.hooks[entry.event].length) delete obj.hooks[entry.event];
        if (!Object.keys(obj.hooks).length) delete obj.hooks;
      }
      saveSettings(obj, "task", r.task.settings_created === true);
    }
    for (const [file, hash] of Object.entries(r.task.files)) owned(".claude/hooks/" + file, hash);
    emptyDirectory(".claude/hooks");
    if (!has(SETTINGS)) prune(".claude", ".");
    remove(".devgenie/task-pointer.json"); remove(".devgenie/task-pointer.off");
  }
  if (r.test) {
    if (r.test.hook_added && has(SETTINGS)) {
      const obj = settings(), pre = obj.hooks?.PreToolUse;
      if (pre) {
        const isHandler = (h) => h.command === "node" && same(h.args, ["${CLAUDE_PROJECT_DIR}/.devgenie/test-gate-hook.mjs"]);
        obj.hooks.PreToolUse = pre.map((g) => ({ ...g, hooks: g.hooks.filter((h) => !isHandler(h)) })).filter((g, i) => g.hooks.length > 0 || pre[i].hooks.length === 0);
        if (!obj.hooks.PreToolUse.length) delete obj.hooks.PreToolUse;
        if (!Object.keys(obj.hooks).length) delete obj.hooks;
      }
      saveSettings(obj, "test", r.test.settings_created);
      if (!has(SETTINGS)) prune(".claude", ".");
    }
    const replaced = r.test.replaced ?? {}; // what an update that was stopped had still to replace
    for (const [file, hash] of Object.entries(r.test.files)) owned(file, hash, replaced[file]);
    if (r.test.config_created) owned(".devgenie/test-gate.json", r.test.config_sha, replaced[".devgenie/test-gate.json"]);
    remove(".devgenie/test-gate.install.json"); remove(testStaging(r.test));
    const parents = new Set();
    for (const file of Object.keys(r.test.files)) {
      let dir = dirname(relative(p.root, resolve(p.root, file))).split(sep).join("/");
      while (dir === ".devgenie/kit/test" || dir.startsWith(".devgenie/kit/test/")) {
        parents.add(dir);
        dir = dirname(dir).split(sep).join("/");
      }
    }
    for (const dir of [...parents].sort(deepest)) prune(dir, ".devgenie/kit");
    prune(".devgenie/kit/test", ".devgenie"); prune(".devgenie/kit", ".devgenie");
  }
  if (r.cac) {
    if (r.cac.hook_added && has(SETTINGS)) {
      const original = bytes(SETTINGS), obj = settings();
      if (owns(r.cac.settings_sha, original)) {
        settingsChanges(r.cac.settings_created ? {} : JSON.parse(Buffer.from(r.cac.settings_original, "base64").toString("utf8")));
        if (r.cac.settings_created) remove(SETTINGS);
        else {
          const next = Buffer.from(r.cac.settings_original, "base64");
          if (!original.equals(next)) notice("removes: " + SETTINGS + " admission settings entries");
          write(SETTINGS, next);
        }
      } else {
        const handler = { type: "command", command: "node", args: ["${CLAUDE_PROJECT_DIR}/.devgenie/cac-hook.mjs"], timeout: 10 };
        const match = (h) => Object.keys(h).length === Object.keys(handler).length && h.type === handler.type && h.command === handler.command && h.timeout === handler.timeout && same(h.args, handler.args);
        const pre = obj.hooks?.PreToolUse;
        if (pre) {
          obj.hooks.PreToolUse = pre.flatMap((g) => {
            if (g.matcher !== "Bash") return [g];
            const hooks = g.hooks.filter((h) => !match(h));
            return hooks.length === g.hooks.length ? [g] : hooks.length ? [{ ...g, hooks }] : [];
          });
          if (!obj.hooks.PreToolUse.length) delete obj.hooks.PreToolUse;
          if (!Object.keys(obj.hooks).length) delete obj.hooks;
        }
        if (r.cac.settings_created && !Object.keys(obj).length) settingsChanges(obj);
        if (r.cac.settings_created && !Object.keys(obj).length) remove(SETTINGS);
        else if (!same(JSON.parse(original.toString("utf8")), obj)) saveSettings(obj, "admission");
      }
    }
    for (const [file, hash] of Object.entries(r.cac.files)) owned(file, hash);
    if (r.cac.config_created) owned(".devgenie/cac.json", r.cac.config_sha);
    remove(".devgenie/cac.install.json");
    for (const dir of [...r.cac.directories].sort(deepest)) emptyDirectory(dir);
  }
  if (r.sessions) {
    const had = { settings: has(SETTINGS), local: has(LOCAL_SETTINGS) }; // its undo removes .claude when emptied after deleting a settings file
    const statuses = [{ type: "command", command: 'sh "${CLAUDE_PROJECT_DIR}/.devgenie/sessions/statusline.sh"' },
      { type: "command", command: 'node "${CLAUDE_PROJECT_DIR}/.devgenie/sessions/statusline.mjs"' }];
    if (has(SETTINGS) && (r.sessions.hook_added || r.sessions.statusline_added)) {
      const obj = settings();
      if (r.sessions.hook_added) {
        const groups = obj.hooks?.SessionEnd;
        const handler = { type: "command", command: "node", args: ["${CLAUDE_PROJECT_DIR}/.devgenie/sessions/session-end.mjs"], timeout: 10 };
        const ours = (groups ?? []).some((g) => (g.hooks ?? []).some((h) => same(h, handler))); // as the sessions undo: containers go only with its entry
        if (groups) obj.hooks.SessionEnd = groups.map((g) => ({ ...g, hooks: g.hooks.filter((h) => !same(h, handler)) }))
          .filter((g, i) => g.hooks.length || !groups[i].hooks.length || Object.keys(g).length > 1);
        if (ours && r.sessions.end_created && obj.hooks?.SessionEnd?.length === 0) delete obj.hooks.SessionEnd;
        if (ours && r.sessions.hooks_created && obj.hooks && !Object.keys(obj.hooks).length) delete obj.hooks;
      }
      if (r.sessions.statusline_added && statuses.some((status) => same(obj.statusLine, status))) delete obj.statusLine;
      saveSettings(obj, "sessions", r.sessions.settings_created);
    }
    // The status line lives in the developer's own local settings; only an unchanged DevGenie line goes.
    if (r.sessions.statusline_local && has(LOCAL_SETTINGS)) {
      let obj;
      try { obj = JSON.parse(text(LOCAL_SETTINGS)); } catch { refuse("The local project settings are not valid JSON."); }
      if (!plain(obj)) refuse("The local project settings have an uncheckable shape.");
      if (same(obj.statusLine, statuses[0])) {
        delete obj.statusLine;
        if (r.sessions.local_created && !Object.keys(obj).length) remove(LOCAL_SETTINGS);
        else { write(LOCAL_SETTINGS, formatted(obj)); notice("removes: " + LOCAL_SETTINGS + " sessions status line"); }
      } else notice("kept: " + LOCAL_SETTINGS + " status line (differs from the DevGenie original)");
    }
    for (const [file, hash] of Object.entries(r.sessions.files)) owned(file, hash);
    remove(".devgenie/sessions.install.json");
    if ((had.settings && !has(SETTINGS)) || (had.local && !has(LOCAL_SETTINGS))) emptyDirectory(".claude");
  }
  if (r.raise) {
    const obj = settings(), pre = obj.hooks?.PreToolUse;
    let changed = false;
    if (Array.isArray(pre)) {
      const command = 'node "$CLAUDE_PROJECT_DIR/.devgenie/kit/raise/records.mjs" hook';
      const kept = [];
      for (const group of pre) {
        const hooks = group.hooks, rest = hooks.filter((h) => h.command !== command);
        if (hooks.length !== rest.length) changed = true;
        if (rest.length === hooks.length) kept.push(group);
        else if (rest.length) kept.push({ ...group, hooks: rest });
      }
      if (changed) {
        if (kept.length) obj.hooks.PreToolUse = kept; else delete obj.hooks.PreToolUse;
        if (!Object.keys(obj.hooks).length) delete obj.hooks;
        saveSettings(obj, "raise");
      }
    }
    for (const file of r.raise.files.map((f) => ({ ...f, path: kitDestination("raise", f.path) }))) {
      if (!has(file.path)) continue;
      if (bytes(file.path) && sameText(bytes(file.path), file.body)) remove(file.path);
      else notice("kept: " + file.path + " (differs from the DevGenie original)", file.path);
    }
    remove(".devgenie/kit-raise.json");
  }
  if (r["coarch"]) {
    for (const file of r["coarch"].files.map((f) => ({ ...f, path: kitDestination("coarch", f.path) }))) {
      if (!["docs/briefs/TEMPLATE.md", "docs/briefs/INDEX.md"].includes(file.path)) {
        if (has(file.path)) notice("kept: " + file.path + " (not a brief starter)", file.path);
        continue;
      }
      if (!has(file.path)) continue;
      if (sameText(text(file.path), file.body)) remove(file.path, "removes: " + file.path + " (identical to the DevGenie starter; kept if you changed it)");
      else notice("kept: " + file.path + " (differs from the DevGenie original)", file.path);
      const dir = dirname(file.path).split(sep).join("/");
      if (dir !== ".") prune(dir, ".");
    }
    remove(".devgenie/kit/coarch.json");
  }
  if (r.evidence) {
    if (has(SETTINGS)) {
      const obj = settings();
      let changed = false;
      for (const { event, matcher, mode } of EVIDENCE_HOOKS) {
        const groups = obj.hooks?.[event];
        if (!groups || !r.evidence.hooks.includes(mode)) continue;
        const kept = groups.map((g) => ((g.matcher ?? undefined) === matcher ? { ...g, hooks: g.hooks.filter((h) => !same(h, evidenceHook(mode))) } : g))
          .filter((g, i) => g.hooks.length > 0 || groups[i].hooks.length === 0);
        if (same(kept, groups)) continue;
        changed = true;
        if (kept.length) obj.hooks[event] = kept; else delete obj.hooks[event];
      }
      if (changed) { if (!Object.keys(obj.hooks).length) delete obj.hooks; saveSettings(obj, "evidence gate", r.evidence.settings_created === true); }
    }
    for (const file of r.evidence.files) remove(file);
    remove(EVIDENCE);
    for (const file of r.evidence.files) { const dir = dirname(file).split(sep).join("/"); if (dir !== ".") emptyDirectory(dir); }
    if (!has(SETTINGS)) prune(".claude", ".");
  }
  for (const kit of PROCESS) {
    const m = r.process[kit];
    if (!m) continue;
    if (m.hook && has(SETTINGS)) {
      const obj = settings();
      if (withoutProcessHook(obj, m.hook)) saveSettings(obj, kit + " process kit");
    }
    if (kit === "hitl" && text("CLAUDE.md").includes(PROCESS_BEGIN)) {
      const recorded = m.files[BLOCK_FILE], file = bytes(BLOCK_FILE);
      const next = withoutProcessBlock(text("CLAUDE.md"), recorded && file && owns(recorded.sha, file) ? file.toString("utf8") : null);
      if (next === null) notice("keeps: CLAUDE.md project process block (you edited it, so it stays; delete it by hand if you no longer want it)");
      else { write("CLAUDE.md", next); notice("removes: CLAUDE.md project process block between its markers"); }
    }
    for (const [file, entry] of Object.entries(m.files)) owned(file, entry.sha);
    remove(processRecord(kit));
    for (const dir of m.directories.filter((d) => d.startsWith(".devgenie/kit/" + kit + "/")).sort(deepest)) emptyDirectory(dir, true);
  }
  for (const name of LEFTOVERS.concat(STAGED, PROCESS_STAGED)) if (nodes.get(name)?.type === "file") remove(name, "removes: " + name, true);
  const directories = new Set(FIXED_DIRS);
  for (const [name, node] of nodes) if (node.type === "directory" && name.startsWith(".devgenie/kit-incoming/")) directories.add(name);
  for (const name of [...directories].sort(deepest)) emptyDirectory(name, true);
  for (const name of [...(p.entry?.created ?? [])].sort(deepest)) {
    if (nodes.get(name)?.type === "directory") emptyDirectory(name, true);
    else if (name === SETTINGS && has(name)) {
      if (same(JSON.parse(text(name)), {})) remove(name, "removes: " + name, true);
    } else if (name === "CLAUDE.md" && has(name) && !text(name).trim()) remove(name, "removes: " + name, true);
    if (has(name) && !reported.has(name)) notice("keeps: " + name + " (contains project content)", name);
  }
  // Named whether or not the evidence gate's record is still there (an earlier --remove deletes it).
  for (const [name, node] of [...nodes]) {
    if (node.type === "file" && EVIDENCE_RECEIPT.test(name)) notice("keeps: " + name + " (an evidence gate read receipt; delete it by hand if you no longer want it)", name);
  }
  emptyDirectory(".devgenie", true);
  for (const [name, node] of [...nodes].sort(([a], [b]) => a.localeCompare(b))) {
    if (node.type === "directory") {
      if ((name === ".devgenie" || name.startsWith(".devgenie/")) && !reported.has(name)) notice("keeps: " + name + " (contains retained project entries)", name);
      continue;
    }
    if (BUILT.includes(name) || /^\.devgenie\/scripts\/[^/]+\.sh$/.test(name)) notice("left: " + name + " (part of the project DevGenie built)", name);
    else if (!reported.has(name) && (name.startsWith(".devgenie/kit/task/") || name.startsWith(".devgenie/kit-incoming/"))) notice("keeps: " + name + " (not a DevGenie file name)", name);
    else if (!reported.has(name) && name.startsWith(".devgenie/")) notice("keeps: " + name + " (not owned by a saved installation)", name);
  }
  if (has("metrics/token-ledger.jsonl")) notice("keeps: metrics/token-ledger.jsonl (may have another writer)");
  if (has(SETTINGS) && !reported.has(SETTINGS)) notice("keeps: " + SETTINGS + " (contains project settings)");
  if (has("CLAUDE.md") && !reported.has("CLAUDE.md")) notice("keeps: CLAUDE.md (contains project content)");
  return { lines, cleanup };
}

function prepareProject(p) {
  preflightProject(p);
  const data = readRecords(p);
  if (homeDevGenie(p, ".devgenie") && data.records.cac?.directories.includes(".devgenie")) {
    say("keeps: .devgenie (your home DevGenie folder is never removed)");
    refuse("The saved admission undo could remove your home DevGenie folder.");
  }
  const nodes = inventory(p, () => {}, directoryParents(data));
  preflightHardlinks(p, new Set([...data.names.keys(), ...nodes.keys()]));
  if (info(join(p.root, SETTINGS))) validateSettings(jsonAt(p, SETTINGS));
  p.records = data.records;
  p.plan = projectPlan(p, data, nodes);
}
function runUndo(p, name, args) {
  const script = name === "evidence" ? EVIDENCE_SCRIPT : PRACTICES.find(([id]) => id === name)[2];
  const result = spawnSync(process.execPath, [fileURLToPath(new URL(script, import.meta.url)), ...args], {
    cwd: p.root, env: { ...process.env, CLAUDE_PROJECT_DIR: p.root }, shell: false,
    encoding: "utf8", windowsHide: true, maxBuffer: 4 * 1024 * 1024,
  });
  p.undoOutput.push({ name, stdout: result.stdout ?? "", stderr: result.stderr ?? "" });
  if (result.stderr) process.stderr.write(result.stderr);
  if (result.error || result.status !== 0) refuse(name + " undo stopped; earlier completed changes remain. The project stays on the list.");
}
function cleanupRaise(p) {
  for (const file of p.records.raise.files) {
    const destination = join(p.root, kitDestination("raise", file.path));
    if (!info(destination)?.isFile()) continue;
    if (sameText(readFileSync(destination), file.body)) rmSync(destination);
  }
  if (info(join(p.root, ".devgenie/kit-raise.json"))) rmSync(join(p.root, ".devgenie/kit-raise.json"));
}
/** Undo /devgenie:new's process kits by their own records, exactly as planned: owned unedited files, the recorded hooks and an unedited process block. */
function cleanupProcess(p) {
  for (const kit of PROCESS) {
    const m = p.records.process[kit];
    if (!m) continue;
    const settingsPath = join(p.root, SETTINGS);
    if (m.hook && info(settingsPath)?.isFile()) {
      checkPath(p, settingsPath, false);
      const obj = validateSettings(jsonAt(p, SETTINGS));
      if (withoutProcessHook(obj, m.hook)) writeFileSync(settingsPath, formatted(obj));
    }
    const mdPath = join(p.root, "CLAUDE.md"), blockPath = join(p.root, BLOCK_FILE);
    if (kit === "hitl" && info(mdPath)?.isFile() && info(blockPath)?.isFile() && m.files[BLOCK_FILE]) {
      checkPath(p, mdPath, false);
      const file = readFileSync(blockPath);
      const next = owns(m.files[BLOCK_FILE].sha, file) ? withoutProcessBlock(readFileSync(mdPath, "utf8"), file.toString("utf8")) : null;
      if (next !== null) writeFileSync(mdPath, next);
    }
    for (const [file, entry] of Object.entries(m.files)) {
      const absolute = join(p.root, file);
      checkPath(p, absolute, false);
      if (info(absolute)?.isFile() && owns(entry.sha, readFileSync(absolute))) rmSync(absolute);
    }
    const marker = join(p.root, processRecord(kit));
    if (info(marker)?.isFile()) rmSync(marker);
  }
}
async function recordRaiseRemoval(p) {
  try {
    const library = await import(new URL("../../../scripts/local-records.mjs", import.meta.url));
    library.recordOwnershipEvent(p.root, "remove", "raise");
  } catch (error) {
    try { console.error(`DevGenie could not record the ownership event: ${display(error?.message ?? error)}`); }
    catch { /* History never changes cleanup success. */ }
  }
}
function cleanupHistory(p) {
  const dir = join(p.root, ".devgenie"), lock = join(dir, "events.lock"), stream = join(dir, "events.jsonl");
  // Recheck every ancestor after the undos, including paths absent in the saved plan.
  let ancestor = parse(p.root).root;
  for (const part of relative(ancestor, p.root).split(sep).filter(Boolean)) {
    ancestor = join(ancestor, part);
    const st = info(ancestor);
    if (!st || st.isSymbolicLink() || !st.isDirectory()) refuse("History cleanup has a linked or uncheckable parent.");
  }
  checkPath(p, dir, true);
  if (!info(dir)) return;
  checkPath(p, lock, true);
  let held;
  try {
    try { mkdirSync(lock); // rule: cleanup-acquire-own-lock
    } catch (error) { refuse("Cannot acquire history cleanup lock .devgenie/events.lock: " + display(error.message)); }
    held = info(lock);
    checkPath(p, dir, true);
    const stat = info(stream);
    const streamReason = stat && (stat.isSymbolicLink() || !stat.isFile() || stat.nlink !== 1)
      ? "Cannot clean .devgenie/events.jsonl: linked or nonregular history stream." : null;
    if (streamReason) refuse(streamReason); // rule: final-history-stream-safe
    if (stat) {
      const current = info(stream);
      if (!current || current.dev !== stat.dev || current.ino !== stat.ino) refuse("History stream changed after inspection.");
      rmSync(stream);
    }
  } finally {
    if (held) {
      checkPath(p, lock, true);
      const current = info(lock);
      if (!current || current.dev !== held.dev || current.ino !== held.ino || readdirSync(lock).length) refuse("History cleanup lock changed; it was retained.");
      rmdirSync(lock);
    }
  }
}
function cleanupLeftovers(p) {
  for (const action of p.plan.cleanup) {
    if (action.type === "directory" && homeDevGenie(p, action.name)) continue;
    const absolute = join(p.root, action.name), stat = info(absolute);
    if (!stat) continue;
    if (action.type === "directory") {
      if (stat.isDirectory() && readdirSync(absolute).length === 0) rmdirSync(absolute);
    } else if (stat.isFile()) {
      if (action.name === SETTINGS && !same(JSON.parse(readFileSync(absolute, "utf8")), {})) continue;
      if (action.name === "CLAUDE.md" && readFileSync(absolute, "utf8").trim()) continue;
      rmSync(absolute);
    }
  }
}
async function applyProject(p) {
  p.undoOutput = [];
  if (p.records.task) {
    runUndo(p, "task", ["uninstall"]);
  }
  if (p.records.test) {
    runUndo(p, "test", ["--undo"]);
  }
  if (p.records.cac) {
    runUndo(p, "cac", ["--undo"]);
  }
  if (p.records.sessions) {
    runUndo(p, "sessions", ["undo"]);
  }
  if (p.records.raise) {
    runUndo(p, "raise", ["guard-off"]);
    cleanupRaise(p);
    await recordRaiseRemoval(p); // rule: raise-cleanup-history
  }
  if (p.records["coarch"]) {
    runUndo(p, "coarch", ["remove", ".devgenie/kit/coarch.json"]);
  }
  if (p.records.evidence) runUndo(p, "evidence", ["--remove"]);
  cleanupProcess(p);
  cleanupHistory(p); // rule: final-history-recheck
  cleanupLeftovers(p);
  for (const line of p.plan.lines) {
    const kept = /^kept: (.*) \(differs from the DevGenie original\)$/.exec(line);
    if (kept && !info(join(p.root, kept[1]))) continue;
    say(line);
  }
}
function findCLI() {
  const path = Object.entries(process.env).find(([key]) => /^path$/i.test(key))?.[1] ?? "";
  const name = process.platform === "win32" ? "claude.exe" : "claude";
  for (const directory of path.split(delimiter).filter(Boolean)) {
    const candidate = resolve(directory.replace(/^"|"$/g, ""), name);
    if (protectedPath(candidate)) continue;
    try { if (lstatSync(candidate).isFile()) return candidate; } catch { /* Try the next PATH entry. */ }
  }
  return null;
}
function pluginCall(exe, args) {
  return spawnSync(exe, args, { shell: false, timeout: 30000, encoding: "utf8", windowsHide: true, maxBuffer: 4 * 1024 * 1024 });
}
function pluginList() {
  const exe = findCLI();
  if (!exe) return null;
  try {
    const result = pluginCall(exe, ["plugin", "list", "--json"]);
    if (result.error || result.status !== 0) return null;
    const rows = JSON.parse(result.stdout);
    if (!Array.isArray(rows) || rows.some((r) => !plain(r) || typeof r.id !== "string" || !["user", "project", "local"].includes(r.scope))) return null;
    const plugins = rows.filter((row) => row.id.startsWith("devgenie@"));
    return { exe, plugins };
  } catch { return null; }
}
function fallback() { say("left: /plugin uninstall devgenie@smartgenie (run this yourself if plugin removal is still needed)"); }
function planPlugins(refused) {
  const result = pluginList();
  if (refused) {
    for (const row of result?.plugins ?? []) say("keeps: plugin " + row.id + " (not removed while a project is refused)");
    return;
  }
  if (!result) { say("Apply will print the manual plugin command because listing is unavailable."); fallback(); return; }
  for (const row of result.plugins) say("removes: plugin " + row.id + " (scope: " + row.scope + ")");
}
function removePlugins() {
  const result = pluginList();
  if (!result) { fallback(); return false; }
  let failed = false;
  for (const row of result.plugins) {
    const removal = pluginCall(result.exe, ["plugin", "uninstall", "-s", row.scope, row.id]);
    if (removal.error || removal.status !== 0) { failed = true; fallback(); }
    else say("removes: plugin " + row.id + " (scope: " + row.scope + ")");
  }
  return failed;
}
function machineAdvice() {
  say("Optional: /plugin marketplace remove smartgenie");
  say("Your DevGenie account remains; use the portal to close it.");
}
function updateList(store, projects, all) {
  const projectsFile = store.file;
  if (!store.exists) return;
  readProjects();
  if (all && projects.length === 0) {
    rmSync(projectsFile);
    return;
  }
  if (same(projects, store.data.projects)) return;
  const temporary = projectsFile + ".tmp-" + process.pid + "-" + randomUUID();
  let made = false;
  try {
    writeFileSync(temporary, JSON.stringify({ version: 1, projects }, null, 2) + "\n", { flag: "wx", mode: 0o600 });
    made = true;
    renameSync(temporary, projectsFile);
    made = false;
  } finally { if (made) rmSync(temporary, { force: true }); }
}
function argumentsFor(argv) {
  const [verb, ...args] = argv, opts = { all: false, also: [] };
  if (!["plan", "apply"].includes(verb)) return null;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--all" && !opts.all) opts.all = true;
    else if (args[i] === "--also" && args[i + 1] && !args[i + 1].startsWith("--")) opts.also.push(args[++i]);
    else return null;
  }
  if (opts.also.length && !opts.all) return null;
  return { verb, opts };
}
async function main() {
  const parsed = argumentsFor(process.argv.slice(2));
  if (!parsed) { say("refused: Use plan or apply, optionally --all and repeated --also <folder>; --also needs --all."); return 2; }
  const { verb, opts } = parsed;
  if (opts.all) {
    say("Sign out in a terminal of your own with claude mcp logout plugin:devgenie:devgenie-core before confirming removal, while the plugin is still installed. /mcp shows the connection. Plugin releases 0.3.9 to 0.3.23 also kept a saved sign-in in ~/.devgenie/auth/; you may delete that folder yourself.");
  }
  say("Saved records have limits: overwritten original bytes cannot be restored; a pre-existing identical starter is removed under the disclosed comparison rule.");
  say("Listed-name staged kit files go even if edited; unknown names stay. A task block you edited stays; an unedited one is removed, and neighbouring whitespace may change.");
  say("left: ~/.claude/settings.json (a possible retained project status line; user settings were not inspected)");
  const store = readProjects(), list = store.data;
  const candidates = [process.env.CLAUDE_PROJECT_DIR || process.cwd(), ...opts.also];
  if (opts.all) {
    for (const entry of list.projects) {
      candidates.push(entry.root);
    }
  }
  const seen = new Set(), projects = [], completed = new Set();
  let failed = false;
  for (const folder of candidates) {
    const root = resolve(folder);
    try {
      if (protectedPath(root)) refuse("Sign-in storage is outside project cleanup.");
      const stat = info(root);
      if (!stat) {
        if (!seen.has(root)) say("keeps: " + display(root) + " (gone; removed from the list during apply)");
        seen.add(root); completed.add(root); continue;
      }
      const canonical = realpathSync(root);
      if (seen.has(canonical)) continue;
      seen.add(canonical);
      const p = { root, canonical, entry: list.projects.find((e) => e.root === canonical) };
      prepareProject(p);
      projects.push(p);
    } catch (error) { failed = true; say("refused: " + display(root) + ": " + display(error.message)); }
  }
  if (verb === "plan") {
    for (const p of projects) {
      say("Project: " + display(p.root));
      p.plan.lines.forEach(say);
    }
    if (opts.all) { planPlugins(failed); machineAdvice(); }
    return failed ? 1 : 0;
  }
  for (const p of projects) {
    say("Project: " + display(p.root));
    try { await applyProject(p); completed.add(p.canonical); }
    catch (error) { failed = true; say("refused: " + display(p.root) + ": " + display(error.message)); }
  }
  updateList(store, list.projects.filter((entry) => !completed.has(entry.root)), opts.all);
  if (opts.all && !failed) {
    failed = removePlugins();
  }
  if (opts.all) machineAdvice();
  return failed ? 1 : 0;
}
try { process.exitCode = await main(); }
catch (error) { say("refused: " + display(error.message)); process.exitCode = 1; }
