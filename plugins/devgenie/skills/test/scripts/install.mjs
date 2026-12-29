#!/usr/bin/env node
// install.mjs - per-project, opt-in, idempotent setup for the /devgenie:test skill. Run from the project root.
//
//   node install.mjs [--command "<test command>"] [--no-hook] [--kit <staged folder>] [--without-ownership-record]
//   node install.mjs --undo
//   node install.mjs --check-paths <path>...
//
// It writes only under <project>/.devgenie/ and, for the commit hook, the one entry in <project>/.claude/settings.json.
// It copies the test gate, the records library the gate writes its history through, and the commit hook into the project, writes the kit files it is handed (it reads them, never
// interprets them), and records what it wrote in the project's one ownership record (.devgenie/ownership.json, through the shared library; an older .devgenie/test-gate.install.json is still read) so that --undo removes exactly that and
// nothing the developer owns or has edited. Run with no flag again at any time: it is idempotent.
// Exceptional success boundaries share the library's observational writer.
function recordHistory(library, project, kind, practice) {
  try { library.recordOwnershipEvent(project, kind, practice); }
  catch (error) {
    try { console.error(`DevGenie could not record the ownership event: ${String(error?.message ?? error).replace(/[\r\n\t]/g, " ")}`); }
    catch { /* Recording must not affect a successful operation. */ }
  }
}

import { createHash, randomBytes } from "node:crypto";
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, rmdirSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const project = process.cwd();
const dg = join(project, ".devgenie");
const settingsPath = join(project, ".claude", "settings.json");
const RECORD = join(dg, "test-gate.install.json");
const CONFIG = join(dg, "test-gate.json");
let SCRATCH = null; // the one staging file, under a random name the record holds (loadRecord): a run stopped halfway through a write leaves it, never a half-written file
const libraryPath = join(here, "../../../scripts/local-records.mjs"); // the same layout in the repository and in the plugin
const HANDLER = { type: "command", command: "node", args: ["${CLAUDE_PROJECT_DIR}/.devgenie/test-gate-hook.mjs"], timeout: 600 };
const USAGE = 'usage: node install.mjs [--command "<test command>"] [--no-hook] [--kit <staged folder>] [--without-ownership-record] | --undo | --check-paths <path>...';
const warning = (cause) => [
  `DevGenie could not write its ownership record (${cause}).`,
  "/devgenie:uninstall will NOT be able to remove what this install adds unless that is fixed.",
  "Ask the developer which of three things to do, and do nothing until they answer:",
  "  1. Fix the cause, then run this command again.",
  "  2. Carry on without fixing it: run this command again with --without-ownership-record. Uninstall will then leave what it installs.",
  "  3. Quit: stop here.",
].join("\n");

// Line endings are not content. Text is fingerprinted with CRLF read as LF, and a recorded fingerprint taken over the raw,
// LF or CRLF form of the same text still matches (records written before this rule hold either).
const eol = (b, to) => Buffer.from(Buffer.from(b).toString("latin1").replace(/\r?\n/g, to), "latin1");
const digest = (b) => createHash("sha256").update(b).digest("hex");
const owns = (recorded, b) => [Buffer.from(b), eol(b, "\n"), eol(b, "\r\n")].some((x) => digest(x) === recorded);
const sameText = (a, b) => eol(a, "\n").equals(eol(b, "\n"));
const sha = (b) => digest(eol(b, "\n"));
const rel = (p) => relative(project, p).split("\\").join("/");
const say = (m) => console.log(m);
const die = (m) => { console.error(m); process.exit(2); };
const isHandler = (h) => h && typeof h === "object" && h.command === HANDLER.command && JSON.stringify(h.args) === JSON.stringify(HANDLER.args);
const plain = (o) => o !== null && typeof o === "object" && !Array.isArray(o);

/** A path a served file may have: relative, forward slashes, no empty or .. segment. */
function pathOk(p) {
  if (typeof p !== "string" || p === "" || p.includes("\\") || /^([A-Za-z]:|\/)/.test(p)) return false;
  return !p.split("/").some((s) => s === "" || s === "..");
}

function walk(dir, base = dir, checked = false) {
  const out = [];
  if (checked) checkRead(dir, true);
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (checked) checkRead(p, e.isDirectory());
    if (e.isDirectory()) out.push(...walk(p, base, checked)); else out.push(relative(base, p).split("\\").join("/"));
  }
  return out.sort();
}

/** Writes a file whole or not at all, and keeps the permissions it had. */
function put(abs, text) {
  mkdirSync(dirname(abs), { recursive: true });
  const mode = existsSync(abs) ? lstatSync(abs).mode & 0o777 : null;
  writeFileSync(SCRATCH, text, { flag: "wx", mode: mode ?? 0o666 });
  if (mode !== null) chmodSync(SCRATCH, mode); // the umask may have narrowed it
  renameSync(SCRATCH, abs);
}

// `replaced` holds the fingerprint each updated file had before the update. The record is saved before the files are written, so a
// run stopped in between leaves our older text beside a record of the new one: that text is still ours, not the developer's edit.
// `staging` is the random part of the staging file's name. A record of an older version has none, so it is derived from that record:
// every run that starts from the same record looks for the same left-over file.
function loadRecord() {
  const { staging, ...r } = readRecord();
  r.staging = /^[0-9a-f]{16}$/.test(staging) ? staging : r.exists ? sha(JSON.stringify(r.entry)).slice(0, 16) : randomBytes(8).toString("hex");
  SCRATCH = join(dg, `test-gate.install.${r.staging}.tmp`);
  return r;
}

function readRecord() {
  const base = { config_created: false, config_sha: null, settings_created: false, hook_added: false, files: {}, replaced: {} };
  const entry = found.ok ? found.practices.test : undefined; // rule: ownership-first
  if (entry !== undefined) return { ...base, ...entry, entry, exists: true };
  checkRead(RECORD);
  if (!existsSync(RECORD)) return { ...base, exists: false };
  try { const legacy = JSON.parse(readFileSync(RECORD, "utf8")); return { ...base, ...legacy, entry: legacy, exists: true }; } catch { return die(`${rel(RECORD)} is not valid JSON; repair or delete it, then run this again.`); }
}

/** The settings file as { obj, exists }, refusing (exit 2, nothing written) anything whose shape we cannot edit safely. */
function loadSettings() {
  checkRead(settingsPath);
  if (!existsSync(settingsPath)) return { exists: false, obj: {} };
  let obj;
  try { obj = JSON.parse(readFileSync(settingsPath, "utf8")); } catch { return die(`${rel(settingsPath)} is not valid JSON, so the commit hook was not touched and nothing was changed. Repair the file and run this again.`); }
  const bad = (what) => die(`${rel(settingsPath)} has an unexpected shape (${what}), so the commit hook was not touched and nothing was changed.`);
  if (!plain(obj)) bad("the top level is not an object");
  if ("hooks" in obj) {
    if (!plain(obj.hooks)) bad("hooks is not an object");
    if ("PreToolUse" in obj.hooks) {
      if (!Array.isArray(obj.hooks.PreToolUse)) bad("hooks.PreToolUse is not a list");
      for (const g of obj.hooks.PreToolUse) if (!plain(g) || !Array.isArray(g.hooks)) bad("a PreToolUse entry has no hooks list");
    }
  }
  return { exists: true, obj };
}

const wholeHandler = (h) => plain(h) && Object.keys(h).length === Object.keys(HANDLER).length && Object.entries(HANDLER).every(([k, v]) => JSON.stringify(h[k]) === JSON.stringify(v));
const hasHandler = (obj) => (obj.hooks?.PreToolUse ?? []).some((g) => g.matcher === "Bash" && g.hooks.some(wholeHandler));

/** Removes our handler everywhere, pruning only what that empties. False when it was not there: that settings file is not ours to change. */
function dropHandler(obj) {
  const pre = obj.hooks?.PreToolUse;
  if (!pre?.some((g) => g.hooks.some(isHandler))) return false;
  obj.hooks.PreToolUse = pre.map((g) => ({ ...g, hooks: g.hooks.filter((h) => !isHandler(h)) })).filter((g, i) => g.hooks.length > 0 || pre[i].hooks.length === 0);
  if (obj.hooks.PreToolUse.length === 0) delete obj.hooks.PreToolUse;
  if (Object.keys(obj.hooks).length === 0) delete obj.hooks;
  return true;
}

function fromPackageJson() {
  checkRead(join(project, "package.json"));
  try {
    const t = JSON.parse(readFileSync(join(project, "package.json"), "utf8"))?.scripts?.test;
    if (typeof t === "string" && t.trim() !== "" && !t.trim().startsWith('echo "Error: no test specified"')) return "npm test";
  } catch { /* no package.json, or not valid */ }
  return null;
}

function pruneEmpty(dir, stopAt) {
  let d = dir;
  while (d.startsWith(stopAt) && d !== stopAt && existsSync(d) && readdirSync(d).length === 0) { rmdirSync(d); d = dirname(d); }
}

/** True when the bytes at a path are what we recorded there, or what an update that was stopped had still to replace. */
const ours = (record, r, b) => owns(r === rel(CONFIG) ? record.config_sha : record.files[r], b) || owns(record.replaced[r], b);

function removeOwned(record, relPath, abs) {
  if (!existsSync(abs)) { say(`absent ${relPath}`); return; }
  if (ours(record, relPath, readFileSync(abs))) { rmSync(abs); say(`removed ${relPath}`); } else say(`kept (changed since install) ${relPath}`);
}

function checkInside(r, directory = false, absent = false) {
  const refuse = (r) => die(`Refusing ${opts.undo ? "undo" : "install"}: ${String(r)} resolves outside the project or through a link, so nothing was changed.`);
  const outside = (r) => r.startsWith("..") || isAbsolute(r);
  try {
    if (typeof r !== "string" || !pathOk(r)) return refuse(r);
    const abs = resolve(project, r);
    const local = relative(project, abs);
    if (local === "" || outside(local)) return refuse(r);
    const base = realpathSync(project);
    let probe = project;
    const parts = local.split(sep);
    for (let i = -1; i < parts.length; i++) {
      if (i >= 0) probe = join(probe, parts[i]);
      let st;
      try { st = lstatSync(probe); }
      catch (e) { if (e.code === "ENOENT") return; throw e; }
      if (st.isSymbolicLink() || outside(relative(base, realpathSync(probe)))) return refuse(r);
      const wantDir = i < parts.length - 1 || directory;
      if (wantDir ? !st.isDirectory() : !st.isFile()) return refuse(r);
      if (absent && i === parts.length - 1) return refuse(r);
    }
  } catch { return refuse(r); }
}

function checkRead(abs, directory = false) {
  checkInside(relative(project, abs).split(sep).join("/"), directory); // rule: read-containment
}

// ---- argument parsing -------------------------------------------------------------------------------------------------------
const argv = process.argv.slice(2);
const opts = { command: null, noHook: false, undo: false, kit: null, carryOn: false };
if (argv[0] === "--check-paths") {
  const bad = argv.slice(1).find((p) => !pathOk(p));
  if (bad !== undefined) die(`Refusing the path ${JSON.stringify(bad)}: a served file must have a relative path with forward slashes and no .. segment.`);
  checkInside(".devgenie/kit-incoming/test", true); for (const p of argv.slice(1)) checkInside(".devgenie/kit-incoming/test/" + p); // rule: check-paths-components
  process.exit(0);
}
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === "--command" && i + 1 < argv.length) opts.command = argv[++i];
  else if (a === "--kit" && i + 1 < argv.length) opts.kit = argv[++i];
  else if (a === "--no-hook") opts.noHook = true;
  else if (a === "--undo") opts.undo = true;
  else if (a === "--without-ownership-record") opts.carryOn = true;
  else die(USAGE);
}
if (opts.command !== null && opts.command.trim() === "") die(USAGE);
if (opts.undo && opts.carryOn) die(USAGE);
const carryOn = opts.carryOn;

// The ownership record is read and written through the shared records library, so a plugin without it is refused before anything is read or written.
if (!existsSync(libraryPath)) die("The DevGenie records library is missing from this plugin, so nothing was changed. Reinstall the DevGenie plugin."); // rule: library-guard
const library = await import(pathToFileURL(libraryPath).href);
const found = library.readOwnership(project); // on an install an unreadable record is the probe's to report, below
if (opts.undo && !found.ok) die(`${found.message}, so nothing was changed.`);

function preflightUndo(record) {
  const refuse = (r) => die(`Refusing undo: ${String(r)} resolves outside the project or through a link, so nothing was changed.`);
  const guard = checkInside;
  if (!plain(record.files)) return refuse("record.files");
  for (const r of Object.keys(record.files)) guard(r);
  if (record.hook_added) {
    guard(relative(project, settingsPath).split(sep).join("/"));
  }
  if (record.config_created) guard(relative(project, CONFIG).split(sep).join("/"));
  guard(relative(project, RECORD).split(sep).join("/"));
  guard(rel(SCRATCH));
  guard(".devgenie/ownership.json");
  if (Object.keys(found.practices).some((p) => p !== "test")) {
    guard(`.devgenie/ownership.json.tmp-${process.pid}`, false, true);
  }
  guard(relative(project, dirname(settingsPath)).split(sep).join("/"), true);
  guard(".devgenie/kit/test", true);
  guard(".devgenie/kit", true);
}

if (existsSync(dg) && !lstatSync(dg).isDirectory()) die(".devgenie exists but is not a folder, so nothing was changed. Move it aside, then run this again."); // rule: dot-devgenie-folder

// ---- undo -------------------------------------------------------------------------------------------------------------------
if (opts.undo) {
  const record = loadRecord();
  if (!record.exists) { say("absent .devgenie/ownership.json (nothing to remove)"); process.exit(0); }
  preflightUndo(record); // rule: undo-containment
  const parents = new Set();
  for (const r of Object.keys(record.files)) {
    let dir = dirname(resolve(project, r));
    const root = join(dg, "kit", "test");
    while (dir === root || dir.startsWith(root + sep)) {
      parents.add(dir);
      dir = dirname(dir);
    }
  }
  const kitParents = [...parents].sort((a, b) => b.split(sep).length - a.split(sep).length);
  for (const dir of kitParents) checkInside(rel(dir), true);
  const settings = record.hook_added ? loadSettings() : null; // validated before anything is changed
  rmSync(SCRATCH, { force: true });
  if (record.hook_added && settings.exists && dropHandler(settings.obj)) {
    if (record.settings_created && Object.keys(settings.obj).length === 0) { rmSync(settingsPath); say(`removed ${rel(settingsPath)}`); pruneEmpty(dirname(settingsPath), project); } else { put(settingsPath, `${JSON.stringify(settings.obj, null, 2)}\n`); say(`updated ${rel(settingsPath)} (our hook entry removed)`); }
  }
  for (const r of Object.keys(record.files)) removeOwned(record, r, join(project, r));
  if (record.config_created) {
    if (!existsSync(CONFIG)) say(`absent ${rel(CONFIG)}`);
    else if (ours(record, rel(CONFIG), readFileSync(CONFIG))) { rmSync(CONFIG); say(`removed ${rel(CONFIG)}`); } else say(`kept (changed since install) ${rel(CONFIG)}`);
  }
  const dropped = library.removeOwnership(project, "test");
  if (!dropped.ok) die(dropped.message);
  say("removed the test entry of .devgenie/ownership.json");
  if (existsSync(RECORD)) { rmSync(RECORD); say(`removed ${rel(RECORD)}`); }
  for (const dir of kitParents) pruneEmpty(dir, join(dg, "kit"));
  pruneEmpty(join(dg, "kit", "test"), dg);
  pruneEmpty(join(dg, "kit"), dg);
  if (!Object.hasOwn(found.practices, "test")) recordHistory(library, project, "remove", "test"); // rule: test-legacy-remove-history
  say("Undone. The history (.devgenie/events.jsonl, and any older .devgenie/test-runs.jsonl) and the receipt (.devgenie/test-receipt.json) are kept.");
  process.exit(0);
}

// ---- install: validate everything first, then write -------------------------------------------------------------------------
const record = loadRecord();
let cfg = null;
let cfgText = null;
checkRead(CONFIG);
if (existsSync(CONFIG)) { cfgText = readFileSync(CONFIG, "utf8"); try { cfg = JSON.parse(cfgText); } catch { cfg = null; } }
if (cfgText !== null && !plain(cfg)) die(`${rel(CONFIG)} is not a valid JSON object, so nothing was changed. Fix it or delete it, then run this again.`);
const existingCmd = typeof cfg?.command === "string" && cfg.command.trim() !== "" ? cfg.command : null;
const command = opts.command ?? existingCmd ?? fromPackageJson();
if (command === null) die('I could not find your test command. Run this again with --command "<the command that runs your tests>", for example --command "npm test".');

const libraryCopy = readFileSync(libraryPath);

const wantHook = !opts.noHook;
const settings = wantHook || record.hook_added ? loadSettings() : null;

let staged = [];
if (opts.kit !== null) {
  const dir = resolve(project, opts.kit);
  const local = relative(project, dir); const checked = !isAbsolute(local) && local !== ".." && !local.startsWith(".." + sep);
  if (checked) checkRead(dir, true);
  if (!existsSync(dir)) die(`The kit folder ${opts.kit} does not exist.`);
  for (const p of walk(dir, dir, checked)) {
    if (!pathOk(p)) die(`Refusing the kit path ${JSON.stringify(p)}; nothing was written.`);
    staged.push({ path: p, bytes: readFileSync(join(dir, p)) });
  }
}

const shipped = (name) => readFileSync(join(here, name));
const decisions = [];
/** Ownership rule: write a file only when it is absent, or is ours and unedited; otherwise leave it. */
function decide(abs, bytes, kind) {
  checkRead(abs);
  const r = relative(project, abs).split(sep).join("/");
  if (!existsSync(abs)) { decisions.push({ abs, r, bytes, action: "created" }); return; }
  const cur = readFileSync(abs);
  if (sameText(cur, bytes)) { decisions.push({ abs, r, bytes, action: "unchanged" }); return; }
  if (ours(record, r, cur)) { decisions.push({ abs, r, bytes, action: "updated", was: sha(cur) }); return; }
  const why = record.files[r] ? "changed since install" : "not installed by DevGenie";
  if (kind !== "kit") die(`A different file is in the way at ${r} (${why}), so nothing was changed. Move it aside or run --undo, then run this again.`);
  decisions.push({ abs, r, bytes, action: `kept (${why})` });
}
decide(join(dg, "test-gate.mjs"), shipped("test-gate.mjs"), "runner");
decide(join(dg, "local-records.mjs"), libraryCopy, "runner"); // rule: library-copy
if (wantHook) decide(join(dg, "test-gate-hook.mjs"), shipped("test-gate-hook.mjs"), "hook");
for (const s of staged) decide(join(dg, "kit", "test", ...s.path.split("/")), s.bytes, "kit");

// A .devgenie that is a file cannot hold anything, with or without the flag: refuse it plainly before the probe.
const probe = library.ownershipWritable(project); // rule: probe-before-write
if (probe) {
  console.error(warning(probe.message));
  if (!carryOn) process.exit(3); // rule: write-failure-loud
}

const hookScript = join(dg, "test-gate-hook.mjs");
const removeHookFile = !wantHook && record.hook_added && existsSync(hookScript) && ours(record, rel(hookScript), readFileSync(hookScript));

function preflightInstall() {
  for (const d of decisions) {
    if (d.action === "created" || d.action === "updated") checkInside(d.r);
  }
  if (cfgText === null || command !== existingCmd) checkInside(relative(project, CONFIG).split(sep).join("/"));
  checkInside(rel(SCRATCH));
  const removingHook = !wantHook && record.hook_added && settings?.exists;
  const changingSettings = wantHook ? !hasHandler(settings.obj) : removingHook;
  if (changingSettings) {
    checkInside(relative(project, settingsPath).split(sep).join("/"));
    checkInside(relative(project, dirname(settingsPath)).split(sep).join("/"), true);
  }
  if (removingHook || removeHookFile) checkInside(".devgenie/test-gate-hook.mjs");
  if (opts.kit !== null) {
    const dir = resolve(project, opts.kit);
    const incoming = join(dg, "kit-incoming");
    if (dir.startsWith(`${incoming}${sep}`)) {
      checkInside(relative(project, dir).split(sep).join("/"), true);
      checkInside(relative(project, incoming).split(sep).join("/"), true);
    }
  }
}
preflightInstall(); // rule: install-containment

// Compute durable intent before applying any resource changes.
const files = { ...record.files };
const replaced = { ...record.replaced };
for (const d of decisions) {
  if (d.action === "created" || d.action === "updated" || (d.action === "unchanged" && owns(replaced[d.r], d.bytes))) files[d.r] = sha(d.bytes);
  if (d.was) replaced[d.r] = d.was; else delete replaced[d.r];
}
let configCreated = record.config_created;
let configSha = record.config_sha;
let configText = null;
const configOurs = cfgText !== null && record.config_created && ours(record, rel(CONFIG), cfgText);
delete replaced[rel(CONFIG)];
if (cfgText === null || command !== existingCmd) {
  configText = `${JSON.stringify({ ...cfg, command }, null, 2)}\n`;
  configCreated = cfgText === null || configOurs;
  configSha = configCreated ? sha(configText) : null;
  if (configOurs) replaced[rel(CONFIG)] = sha(cfgText);
} else if (configOurs) configSha = sha(cfgText);
let hookAdded = record.hook_added;
let settingsCreated = record.settings_created;
let hooksCreated = record.hooks_created === true; // a hooks object made here is recorded, so the sessions install knows it
let settingsText;
if (wantHook) {
  const obj = settings.obj;
  if (hasHandler(obj)) say(`unchanged ${rel(settingsPath)} (the hook entry is already there)`);
  else {
    hooksCreated = !("hooks" in obj);
    obj.hooks = obj.hooks ?? {};
    obj.hooks.PreToolUse = obj.hooks.PreToolUse ?? [];
    obj.hooks.PreToolUse.push({ matcher: "Bash", hooks: [{ ...HANDLER }] });
    settingsText = `${JSON.stringify(obj, null, 2)}\n`;
    hookAdded = true;
    settingsCreated = !settings.exists;
  }
} else if (record.hook_added) {
  if (settings.exists && dropHandler(settings.obj)) {
    settingsText = settingsCreated && Object.keys(settings.obj).length === 0 ? null : `${JSON.stringify(settings.obj, null, 2)}\n`;
  }
  if (settingsText === undefined || settingsText === null) settingsCreated = false;
  hookAdded = false;
  hooksCreated = false;
}
if (removeHookFile) delete files[rel(hookScript)];
const next = { config_created: configCreated, config_sha: configSha, settings_created: settingsCreated, hook_added: hookAdded, ...(hooksCreated ? { hooks_created: true } : {}), files, replaced, staging: record.staging };
function applySettings() {
  if (settingsText === undefined) return;
  if (settingsText === null) { rmSync(settingsPath); pruneEmpty(dirname(settingsPath), project); }
  else put(settingsPath, settingsText);
  if (wantHook) {
    written.push(`the hook entry in ${rel(settingsPath)}`);
    say(`${settings.exists ? "updated" : "created"} ${rel(settingsPath)}`);
  } else say(`removed the hook entry from ${rel(settingsPath)}`);
}
// A hook removal comes before the save: a run stopped here still has the record that says the hook is ours, so the next run finishes.
// The probe above has already shown that the record can be saved.
rmSync(SCRATCH, { force: true });
if (!wantHook) applySettings();
if (removeHookFile) { rmSync(hookScript); say(`removed ${rel(hookScript)}`); }
if (!probe) {
  const saved = library.writeOwnership(project, "test", next);
  if (!saved.ok) {
    console.error(warning(saved.message));
    process.exit(3);
  }
}

// ---- apply ------------------------------------------------------------------------------------------------------------------
try {
  const { recordProject } = await import(new URL("../../uninstall/scripts/projects.mjs", import.meta.url));
  await recordProject(project);
} catch {}
const written = [];
for (const d of decisions) {
  if (d.action === "created" || d.action === "updated") { put(d.abs, eol(d.bytes, "\n")); written.push(d.r); }
  say(`${d.action} ${d.r}`);
}
if (configText !== null) {
  put(CONFIG, configText);
  written.push(rel(CONFIG));
  say(`${cfgText === null ? "created" : "updated"} ${rel(CONFIG)}`);
} else say(`unchanged ${rel(CONFIG)}`);
if (wantHook) applySettings();
if (probe) { // carried on without fixing: no record anywhere, and the developer is told what uninstall will leave
  say("Installed without an ownership record. /devgenie:uninstall will not remove these:");
  for (const item of written) say(`  ${item}`);
}

if (opts.kit !== null) {
  const dir = resolve(project, opts.kit);
  const incoming = join(dg, "kit-incoming");
  if (dir.startsWith(incoming + sep)) { rmSync(dir, { recursive: true, force: true }); if (existsSync(incoming) && readdirSync(incoming).length === 0) rmdirSync(incoming); }
}

if (probe) recordHistory(library, project, "install", "test"); // rule: test-carry-on-history

say(`Run the gate with: node .devgenie/test-gate.mjs`);
if (wantHook) say("The commit hook blocks Claude's git commits while the test gate is red. It takes effect only in a new Claude Code session: start one, ask Claude to commit with a failing test, and expect the block. Switch it off with DEVGENIE_TEST_GATE=off or \"enforce\": false in .devgenie/test-gate.json, or run install.mjs --undo.");
