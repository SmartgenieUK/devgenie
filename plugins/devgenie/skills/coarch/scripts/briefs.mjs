#!/usr/bin/env node
// briefs.mjs - the file mechanics of two-window working, run from the project root. It writes what it is handed and
// records status changes; the instructions and the starter files themselves come from DevGenie's kit.
//
//   node briefs.mjs install <kit.json> [--without-ownership-record] write each kit file that is not in the project yet; keep existing files
//   node briefs.mjs set <brief> <status> set a brief's status in the brief and the index, and add one report line
//   node briefs.mjs remove <kit.json>    delete the kit's files that are still exactly as installed
//
// <kit.json> is the saved kit result: { instructions, files: [{ path, body }] }, each path relative to the project.
// The report is .devgenie/briefs.jsonl: one JSON line per status change, holding only the time, the brief's name and
// the new status. It stays on this machine. Needs Node 18 or later and nothing else.

// Exceptional success boundaries share the library's observational writer.
function recordHistory(library, project, kind, practice) {
  try { library.recordOwnershipEvent(project, kind, practice); }
  catch (error) {
    try { console.error(`DevGenie could not record the ownership event: ${String(error?.message ?? error).replace(/[\r\n\t]/g, " ")}`); }
    catch { /* Recording must not affect a successful operation. */ }
  }
}

import { closeSync, existsSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, renameSync, rmdirSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, normalize, resolve, sep } from "node:path";

const warning = (cause) => [
  `DevGenie could not write its ownership record (${cause}).`,
  "/devgenie:uninstall will NOT be able to remove what this install adds unless that is fixed.",
  "Ask the developer which of three things to do, and do nothing until they answer:",
  "  1. Fix the cause, then run this command again.",
  "  2. Carry on without fixing it: run this command again with --without-ownership-record. Uninstall will then leave what it installs.",
  "  3. Quit: stop here.",
].join("\n");
const warnOwnership = (cause) => console.error(warning(cause));

// Where the briefs and their index live, relative to the project root.
const BRIEFS_DIR = join("docs", "briefs");
// The local report: one JSON line per status change.
const REPORT = join(".devgenie", "briefs.jsonl");
const lf = (text) => text.replace(/\r\n/g, "\n"); // line endings are not content: a starter that differs only in them is unchanged
// Every status a brief can hold, in the order a brief moves through them.
const STATUSES = ["drafting", "issued", "returned", "accepted", "rejected"];

function fail(message, code = 1) {
  console.error(`briefs: ${message}`);
  process.exit(code);
}

/** Whether anything, a dangling link included, sits at a path. */
function present(p) {
  try { lstatSync(p); return true; } catch { return false; }
}

/** Whether a project-relative path stays inside the project once links and junctions on the way are followed. A link
 *  at the path itself is refused outright, so a dangling link can never be written through. */
function insideProject(rel) {
  const root = realpathSync(process.cwd());
  const target = resolve(rel);
  if (present(target) && lstatSync(target).isSymbolicLink()) return false;
  let probe = target;
  while (!present(probe)) probe = dirname(probe);
  let real;
  try { real = realpathSync(probe); } catch { return false; } // a dangling link on the way leads nowhere known
  return real === root || real.startsWith(root + sep);
}

/** Read the complete response separately from its mapped destinations. */
function readKit(kitPath) {
  if (!kitPath) fail("usage: install|remove <kit.json>", 2);
  if (!existsSync(kitPath)) fail(`no kit file ${kitPath}`);
  let kit;
  try { kit = JSON.parse(readFileSync(kitPath, "utf8")); } catch { fail(`${kitPath} is not valid JSON`); }
  return kit;
}

/** The kit's files, each checked to stay inside the project. */
function kitFiles(kit, kitPath) {
  if (!kit || !Array.isArray(kit.files)) fail(`${kitPath} has no files list`);
  return kit.files.map((f) => {
    if (!f || typeof f.path !== "string" || typeof f.body !== "string") fail(`${kitPath} holds a file without a path and body`);
    const rest = f.path.slice(6);
    if (!f.path.startsWith("files/") || !rest || isAbsolute(rest) || f.path.includes("\\") || rest.split("/").some((part) => !part || part === "." || part === ".." || /^[A-Za-z]:/.test(part))) fail(`refused path outside the project: ${f.path}`);
    const rel = normalize(rest);
    if (isAbsolute(f.path) || f.path.includes("\\") || rel.split(/[\\/]/).includes("..") || !insideProject(rel)) fail(`refused path outside the project: ${f.path}`);
    return { to: rel, shown: rest, body: f.body };
  });
}

async function ownershipLibrary(command) {
  try {
    const library = await import(new URL("../../../scripts/local-records.mjs", import.meta.url));
    const required = command === "install" ? ["ownershipWritable", "writeOwnership"] : ["readOwnership", "removeOwnership"];
    if (required.some((name) => typeof library[name] !== "function")) throw new Error("required ownership functions are missing");
    return library;
  } catch (error) {
    fail(`cannot load the ownership records library (${error.message}); nothing was written`);
  }
}

function writtenList(written) {
  console.error("This run had already written:");
  for (const item of written) console.error(`  ${item}`);
}

async function install(kitPath, withoutOwnership) {
  const project = process.cwd();
  const library = await ownershipLibrary("install");
  const kit = readKit(kitPath);
  const files = kitFiles(kit, kitPath);
  if (present(".devgenie") && !lstatSync(".devgenie").isDirectory()) fail(".devgenie is not a directory; nothing was written");
  const probe = library.ownershipWritable(project);
  if (probe) {
    warnOwnership(probe.message);
    if (!withoutOwnership) process.exit(3);
  }
  try {
    const { recordProject } = await import(new URL("../../uninstall/scripts/projects.mjs", import.meta.url));
    await recordProject(project);
  } catch {}
  const written = [];
  for (const { to, shown, body } of files) {
    if (present(to)) { console.log(`kept ${shown} (already there)`); continue; }
    mkdirSync(dirname(to), { recursive: true });
    writeFileSync(to, body);
    written.push(shown);
    console.log(`created ${shown}`);
  }
  if (!probe) {
    const saved = library.writeOwnership(project, "coarch", kit);
    if (!saved.ok) {
      warnOwnership(saved.message);
      writtenList(written);
      process.exit(3);
    }
  }
  // Consume only the project's fetched input after ownership success or authorized carry-on.
  if (resolve(kitPath) === resolve(project, ".devgenie/kit/coarch.json")) {
    // Native realpath follows links before "..", so a lexical match alone cannot consume another input.
    const real = (p) => { try { return realpathSync.native(p); } catch { return null; } };
    const staged = resolve(project, ".devgenie/kit/coarch.json"), own = real(dirname(staged));
    try {
      if (own && real(dirname(kitPath)) === own) {
        rmSync(staged);
        if (readdirSync(dirname(staged)).length === 0) rmdirSync(dirname(staged)); // the download's emptied folder
      }
    } catch (error) {
      console.error(`briefs: cannot remove the fetched kit input ${kitPath}: ${error.message}`);
      writtenList(written);
      process.exit(1);
    }
  }
  if (probe) {
    recordHistory(library, project, "install", "coarch"); // rule: coarch-carry-on-history
    console.log("Installed without an ownership record. /devgenie:uninstall will not remove these:");
    for (const { shown } of files) console.log(`  ${shown}`);
  }
}

async function remove(kitPath) {
  const project = process.cwd();
  const library = await ownershipLibrary("remove");
  const owned = library.readOwnership(project);
  if (!owned.ok) fail(`cannot read the ownership record (${owned.message}); nothing was removed`);
  const kit = Object.hasOwn(owned.practices, "coarch") ? owned.practices.coarch : readKit(kitPath);
  for (const { to, shown, body } of kitFiles(kit, kitPath)) {
    if (to !== join(BRIEFS_DIR, "TEMPLATE.md") && to !== join(BRIEFS_DIR, "INDEX.md")) { console.log(`kept ${shown} (not a coarch starter)`); continue; } // rule: coarch-starters-only
    if (!existsSync(to)) continue;
    if (lf(readFileSync(to, "utf8")) === lf(body)) { unlinkSync(to); console.log(`removed ${shown}`); }
    else console.log(`kept ${shown} (it has been edited)`);
    // The folders the starter emptied, up to the project root, each only while empty.
    for (let dir = dirname(to); resolve(dir) !== resolve(project) && dir !== "." && existsSync(dir) && readdirSync(dir).length === 0; dir = dirname(dir)) rmdirSync(dir);
  }
  const removed = library.removeOwnership(project, "coarch");
  if (!removed.ok) fail(`starter cleanup completed but cannot remove the ownership entry (${removed.message}); legacy input retained for retry`);
  const legacy = join(project, ".devgenie/kit/coarch.json");
  if (present(legacy)) rmSync(legacy);
  if (!Object.hasOwn(owned.practices, "coarch")) recordHistory(library, project, "remove", "coarch"); // rule: coarch-legacy-remove-history
}

/** Whether staging holds a byte prefix this set invocation could have written. */
function ownStagePrefix(file, bytes, next, report, name, status) {
  if (file !== REPORT) {
    const want = Buffer.from(next);
    return bytes.length <= want.length && want.subarray(0, bytes.length).equals(bytes);
  }
  const base = Buffer.from(report);
  if (bytes.length <= base.length) return base.subarray(0, bytes.length).equals(bytes);
  if (!bytes.subarray(0, base.length).equals(base)) return false;
  const tail = bytes.subarray(base.length);
  const timestampStart = Buffer.byteLength('{"ts":"'), timestampEnd = timestampStart + 24;
  const template = Buffer.from(`{"ts":"${" ".repeat(24)}","brief":${JSON.stringify(name)},"status":${JSON.stringify(status)}}\n`);
  const timestampBytes = Buffer.from("0123456789-:.TZ");
  if (tail.length > template.length) return false;
  for (let i = 0; i < tail.length; i++) {
    if (i >= timestampStart && i < timestampEnd) {
      if (!timestampBytes.includes(tail[i])) return false;
    } else if (tail[i] !== template[i]) return false;
  }
  return true;
}

/** Several briefs may be issued at once, so two `set` commands can overlap. Each holds .devgenie/briefs.lock (a folder,
 *  created atomically) from its first read to its last write; the other waits up to 10 seconds, so no status change
 *  made through `set` is lost. A lock left by a killed command is never taken over: the message says to remove it. */
function lockBriefs() {
  const lock = join(".devgenie", "briefs.lock");
  // Check the folder that holds the lock, not the lock, which another briefs command can release between two reads.
  // Making the lock folder never writes through a link: an existing lock, or a link in its place, only makes mkdir wait.
  if (!insideProject(dirname(lock))) fail(`refused path outside the project: ${lock}`);
  mkdirSync(dirname(lock), { recursive: true });
  const giveUp = Date.now() + 10000;
  for (;;) {
    try { mkdirSync(lock); break; } catch (error) {
      if (error?.code !== "EEXIST") throw error;
      if (Date.now() > giveUp) fail(`another briefs command holds ${lock}: try again, or remove that folder if no command is running`);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    }
  }
  process.on("exit", () => { try { rmdirSync(lock); } catch { /* already gone */ } }); // fail() exits, so release on exit
}

function set(brief, status) {
  if (!brief || !STATUSES.includes(status)) fail(`usage: set <brief> <${STATUSES.join("|")}>`, 2);
  const name = basename(brief).replace(/\.md$/, "");
  const briefFile = join(BRIEFS_DIR, `${name}.md`);
  const indexFile = join(BRIEFS_DIR, "INDEX.md");
  const files = [briefFile, indexFile, REPORT];
  for (const file of files) {
    if (!insideProject(file)) fail(`refused path outside the project: ${file}`);
  }
  if (!existsSync(indexFile)) fail("docs/briefs/INDEX.md is missing: run /devgenie:coarch first");
  if (!existsSync(briefFile)) fail(`no brief docs/briefs/${name}.md`);

  lockBriefs(); // rule: set-lock
  const statusLine = /^Status: ([^\r\n]*)/m;
  const text = readFileSync(briefFile, "utf8");
  const current = statusLine.exec(text);
  if (!current) fail(`docs/briefs/${name}.md has no "Status:" line`);
  const index = readFileSync(indexFile, "utf8");
  const line = new RegExp(`^- ${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} \\| [^|\\r\\n]*\\|`, "m");
  if (!line.test(index)) fail(`${name} is not listed in docs/briefs/INDEX.md: add its line first`);
  const others = [...index.matchAll(/^- (\S+) *\| *issued *\|/gm)].map((m) => m[1]).filter((n) => n !== name); // rule: issued-column
  const report = existsSync(REPORT) ? readFileSync(REPORT, "utf8") : "";
  let newest;
  for (const line of report.split("\n")) {
    try { const row = JSON.parse(line); if (row?.brief === name) newest = row; } catch { /* ignore incomplete report lines */ }
  }
  // A repeated status changes nothing only after its report row was also written.
  if (current[1].trim() === status && index.match(line)[0] === `- ${name} | ${status} |` && newest?.status === status) {
    console.log(`${name} is already ${status}; nothing changed`);
    return;
  }

  // Any number of briefs may be issued at once; say which others are in flight (a note, not a refusal).
  if (status === "issued" && others.length) console.log(`note: ${others.join(", ")} also issued`);

  // Replacements go through functions so a "$" in a name is literal; [^\r\n] keeps a CRLF file's line endings.
  const base = report && !report.endsWith("\n") ? report + "\n" : report; // rule: report-separator
  const changes = [
    [briefFile, text, text.replace(statusLine, () => `Status: ${status}`)],
    [indexFile, index, index.replace(line, () => `- ${name} | ${status} |`)],
    [REPORT, report, `${base}${JSON.stringify({ ts: new Date().toISOString(), brief: name, status })}\n`],
  ];
  // Validate every staging path before removing only our byte prefixes from an interrupted retry.
  const leftovers = [];
  for (const [file, , next] of changes) {
    const stage = `${file}.tmp`;
    if (!insideProject(stage)) fail(`refused path outside the project: ${stage}`);
    if (!present(stage)) continue;
    let own = false;
    if (lstatSync(stage).isFile()) {
      const bytes = readFileSync(stage);
      own = ownStagePrefix(file, bytes, next, base, name, status); // rule: own-stage-prefix
    }
    if (!own) fail(`refused existing staging path: ${stage}`);
    leftovers.push(stage);
  }
  for (const stage of leftovers) unlinkSync(stage);
  mkdirSync(dirname(REPORT), { recursive: true });
  // All or none. Stage: exclusively create each "<file>.tmp"; a failure there changes no real file. Then swap
  // each staged file in with a rename, which never leaves a half-written file; if a swap fails, the files already
  // swapped get their old text back. The report is rewritten whole, never appended, so no partial line can appear.
  const staged = new Set();
  try {
    for (const [file, , next] of changes) {
      const stage = `${file}.tmp`;
      const fd = openSync(stage, "wx");
      staged.add(stage);
      try { writeFileSync(fd, next); } finally { closeSync(fd); }
    }
  } catch (error) {
    for (const stage of staged) try { rmSync(stage, { force: true }); } catch { /* leave it; nothing real changed */ }
    throw error;
  }
  const swapped = [];
  try {
    for (const change of changes) {
      const stage = `${change[0]}.tmp`;
      renameSync(stage, change[0]);
      staged.delete(stage);
      swapped.push(change);
    }
  } catch (error) {
    const stuck = [];
    for (const [file, before] of swapped) try { writeFileSync(file, before); } catch { stuck.push(file); }
    for (const stage of staged) try { rmSync(stage, { force: true }); } catch { /* best effort */ }
    if (stuck.length) error.message += `; could not restore ${stuck.join(", ")}: set its status by hand`;
    throw error;
  }
  console.log(`${name} is now ${status}`);
}

const [command, ...args] = process.argv.slice(2);
try {
  const usage = () => fail("usage: briefs.mjs install <kit.json> [--without-ownership-record] | set <brief> <status> | remove <kit.json>", 2);
  if (command === "install") {
    const paths = args.filter((arg) => !arg.startsWith("--"));
    const flags = args.filter((arg) => arg.startsWith("--"));
    if (paths.length !== 1 || flags.length > 1 || flags.some((arg) => arg !== "--without-ownership-record")) usage();
    await install(paths[0], flags.length === 1);
  } else if (command === "remove") {
    if (args.length !== 1 || args[0].startsWith("--")) usage();
    await remove(args[0]);
  } else if (command === "set") {
    if (args.length !== 2 || args.some((arg) => arg.startsWith("--"))) usage();
    set(args[0], args[1]);
  } else usage();
} catch (error) {
  // A file that cannot be read or written (permissions, a locked file): say which, and exit non-zero.
  fail(`${error.code ?? "error"} on ${String(error.path ?? "").replace(/\\/g, "/") || "a file"}: ${error.message}`);
}
