#!/usr/bin/env node
// Project-scoped installation, removal, switches and local summaries.
// Exceptional success boundaries share the library's observational writer.
function recordHistory(library, project, kind, practice) {
  try { library.recordOwnershipEvent(project, kind, practice); }
  catch (error) {
    try { console.error(`DevGenie could not record the ownership event: ${String(error?.message ?? error).replace(/[\r\n\t]/g, " ")}`); }
    catch { /* Recording must not affect a successful operation. */ }
  }
}

import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const project = process.env.CLAUDE_PROJECT_DIR || process.cwd();
const here = dirname(fileURLToPath(import.meta.url));
const path = (name) => join(project, name);
const linked = (name) => name.split("/").some((_, i, parts) => {
  try { return lstatSync(path(parts.slice(0, i + 1).join("/")), { throwIfNoEntry: false })?.isSymbolicLink(); }
  catch (error) { if (error.code === "ENOTDIR") return false; throw error; } // a file where a folder belongs is the ownership probe's to report
});
const SETTINGS = ".claude/settings.json", RECORD = ".devgenie/sessions.install.json"; // RECORD is the old install record: read when no ownership entry exists, never written
const OWNERSHIP_PRACTICE = "sessions";
const warning = (cause) => [
  `DevGenie could not write its ownership record (${cause}).`,
  "/devgenie:uninstall will NOT be able to remove what this install adds unless that is fixed.",
  "Ask the developer which of three things to do, and do nothing until they answer:",
  "  1. Fix the cause, then run this command again.",
  "  2. Carry on without fixing it: run this command again with --without-ownership-record. Uninstall will then leave what it installs.",
  "  3. Quit: stop here.",
].join("\n");
async function loadLibrary() {
  try { return await import(new URL("../../../scripts/local-records.mjs", import.meta.url).href); }
  catch { return refuse("The DevGenie records library could not be loaded, so nothing was changed. Reinstall the DevGenie plugin."); }
}
const SWITCH = ".devgenie/sessions.off";
// The two hook scripts import the shared records library from a copy beside them, so the library is the fourth recorded file.
// The status line is plain sh, so it runs without Node.
const FILES = ["statusline.sh", "session-end.mjs", "step-log.mjs", "local-records.mjs"].map((name) => `.devgenie/sessions/${name}`);
// An older install's Node status line and its settings entry: replaced when unchanged, like any older copy.
const OLD_FILE = ".devgenie/sessions/statusline.mjs";
const source = (file) => (file.endsWith("/local-records.mjs") ? join(here, "../../../scripts/local-records.mjs") : join(here, file.split("/").at(-1)));
const HANDLER = { type: "command", command: "node", args: ["${CLAUDE_PROJECT_DIR}/.devgenie/sessions/session-end.mjs"], timeout: 10 };
const STATUS = { type: "command", command: 'sh "${CLAUDE_PROJECT_DIR}/.devgenie/sessions/statusline.sh"' };
const OLD_STATUS = { type: "command", command: 'node "${CLAUDE_PROJECT_DIR}/.devgenie/sessions/statusline.mjs"' };
const plain = (obj) => obj !== null && typeof obj === "object" && !Array.isArray(obj);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
// Line endings are not content. Text is fingerprinted with CRLF read as LF, and a recorded fingerprint taken over the raw,
// LF or CRLF form of the same text still matches (records written before this rule hold either).
const eol = (b, to) => Buffer.from(Buffer.from(b).toString("latin1").replace(/\r?\n/g, to), "latin1");
const digest = (b) => createHash("sha256").update(b).digest("hex");
const owns = (recorded, b) => [Buffer.from(b), eol(b, "\n"), eol(b, "\r\n")].some((x) => digest(x) === recorded);
const sameText = (a, b) => eol(a, "\n").equals(eol(b, "\n"));
const sha = (bytes) => digest(eol(bytes, "\n"));
const say = (text) => console.log(text);
class Refusal extends Error {}
const refuse = (text) => { throw new Refusal(text); };
const isHandler = (h) => same(h, HANDLER);
const entries = (settings) => (settings.hooks?.SessionEnd ?? []).flatMap((g) => g.hooks);
const ledgerArgs = (args) => (typeof args === "string" ? args.match(/"[^"]*"|'[^']*'|\S+/g) ?? [] : Array.isArray(args) ? args : [])
  .some((arg) => typeof arg === "string" &&
    /record-tokens.*\.(?:sh|bash|zsh|ksh|[cm]?js|[cm]?ts|py|rb|pl|ps1|cmd|bat)$/.test(arg.replace(/^(['"])(.*)\1$/, "$2").split(/[\\/]/).at(-1)));

function readSettings() {
  if (!existsSync(path(SETTINGS))) return {};
  let settings;
  try { settings = JSON.parse(readFileSync(path(SETTINGS), "utf8")); }
  catch { refuse("The project settings are not valid JSON, so nothing was changed."); }
  if (!plain(settings) || ("hooks" in settings && !plain(settings.hooks))) refuse("The project settings have an unsafe shape, so nothing was changed.");
  if (settings.hooks && "SessionEnd" in settings.hooks) {
    const groups = settings.hooks.SessionEnd;
    if (!Array.isArray(groups) || groups.some((g) => !plain(g) || !Array.isArray(g.hooks) || g.hooks.some((h) => !plain(h)))) {
      refuse("The session hooks have an unsafe shape, so nothing was changed.");
    }
  }
  return settings;
}

// A status line the developer set in the local project settings or their own user settings, which a project
// statusLine would hide. Returns the file that holds it, or null. An unreadable file holds nothing Claude Code uses.
function otherStatusLine() {
  const files = [path(".claude/settings.local.json"), join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"), "settings.json")];
  return files.find((file) => {
    try { const s = JSON.parse(readFileSync(file, "utf8")); return plain(s) && s.statusLine !== undefined && s.statusLine !== null; }
    catch { return false; }
  }) ?? null;
}

function readRecord(owned) {
  let record = owned.practices[OWNERSHIP_PRACTICE]; // rule: ownership-first
  if (record === undefined) {
    if (!existsSync(path(RECORD))) return { files: {}, settings: [], hook_added: false, statusline_added: false, settings_created: false };
    try { record = JSON.parse(readFileSync(path(RECORD), "utf8")); } catch { refuse("The sessions install record is not valid JSON, so nothing was changed."); }
  }
  if (!plain(record) || !plain(record.files) || Object.keys(record.files).some((f) => !FILES.includes(f) && f !== OLD_FILE)) {
    refuse("The sessions install record has an unsafe shape, so nothing was changed.");
  }
  return record;
}

function write(name, text) {
  mkdirSync(dirname(path(name)), { recursive: true });
  writeFileSync(path(name), text);
}
const writeJson = (name, obj) => write(name, JSON.stringify(obj, null, 2) + "\n");

function addHandler(settings) {
  settings.hooks ??= {};
  settings.hooks.SessionEnd ??= [];
  settings.hooks.SessionEnd.push({ hooks: [HANDLER] });
}

function dropHandler(settings) {
  const groups = settings.hooks?.SessionEnd;
  if (!groups) return;
  settings.hooks.SessionEnd = groups.map((g) => ({ ...g, hooks: g.hooks.filter((h) => !isHandler(h)) }))
    .filter((g, i) => g.hooks.length || !groups[i].hooks.length || Object.keys(g).length > 1);
}

async function install(carryOn, useOurs = false) {
  if (!existsSync(source(FILES[3]))) refuse("The DevGenie records library is missing from this plugin, so nothing was changed.");
  const library = await loadLibrary();
  const found = library.readOwnership(project); // an unreadable record is the probe's to report, below
  const settings = readSettings(), record = readRecord(found.ok ? found : { practices: {} });
  const existed = existsSync(path(SETTINGS));
  const written = [];
  const probe = library.ownershipWritable(project); // rule: probe-before-write
  if (probe) {
    console.error(warning(probe.message));
    if (!carryOn) { process.exitCode = 3; return; } // rule: write-failure-loud
  }
  try {
    const { recordProject } = await import(new URL("../../uninstall/scripts/projects.mjs", import.meta.url));
    await recordProject(project);
  } catch {}
  const usable = new Set();
  for (const file of FILES) {
    const bytes = eol(readFileSync(source(file)), "\n"); // a CRLF plugin cache is written LF
    if (!existsSync(path(file))) {
      write(file, bytes);
      record.files[file] = sha(bytes);
      usable.add(file);
      written.push(file);
      say(`added ${file}`);
    } else {
      const current = readFileSync(path(file));
      if (sameText(current, bytes)) {
        usable.add(file);
        say(`already present ${file}`);
      } else if (owns(record.files[file], current)) { // an older copy this installer wrote and the developer has not changed
        write(file, bytes);
        record.files[file] = sha(bytes);
        usable.add(file);
        written.push(file);
        say(`updated ${file}`);
      } else say(`kept ${file} because it differs from the bundled script`);
    }
  }
  let changed = false;
  const older = record.statusline_added === true && same(settings.statusLine, OLD_STATUS); // this installer's older entry
  // Never silently hide the developer's own. --use-devgenie-status-line is their choice to show DevGenie's in this project over
  // one in their user settings; a local one still wins over the project, so it is kept and named either way.
  let theirs = older || "statusLine" in settings ? null : otherStatusLine();
  if (useOurs && theirs && !theirs.endsWith("settings.local.json")) theirs = null;
  if (theirs) say(`kept your status line in ${theirs}; DevGenie's was not added`);
  else if ((older || !("statusLine" in settings)) && usable.has(FILES[0])) {
    settings.statusLine = STATUS;
    record.statusline_added = true;
    changed = true;
    written.push(`the project status line in ${SETTINGS}`);
    say(older ? "updated the project status line" : "added the project status line");
  } else if (same(settings.statusLine, STATUS)) say("already present the project status line");
  else if ("statusLine" in settings) say("kept the existing project status line");
  // The older status line goes only when no status command still names it (an unretargeted one keeps it working).
  const named = JSON.stringify(settings.statusLine ?? null).includes("statusline.mjs");
  if (!named && OLD_FILE in record.files && existsSync(path(OLD_FILE))) {
    if (owns(record.files[OLD_FILE], readFileSync(path(OLD_FILE)))) {
      unlinkSync(path(OLD_FILE));
      delete record.files[OLD_FILE];
      say(`removed the older ${OLD_FILE}`);
    } else say(`kept ${OLD_FILE} because it changed after install`);
  } else if (!existsSync(path(OLD_FILE))) delete record.files[OLD_FILE];
  if (!entries(settings).some(isHandler) && usable.has(FILES[1])) {
    record.hooks_created ??= !("hooks" in settings);
    record.end_created ??= !("SessionEnd" in (settings.hooks ?? {}));
    addHandler(settings);
    record.hook_added = true;
    record.settings = [{ event: "SessionEnd", handler: HANDLER }];
    changed = true;
    written.push(`the session-end hook in ${SETTINGS}`);
    say("added the session-end hook");
  }
  if (changed) {
    if (!existed) record.settings_created = true;
    writeJson(SETTINGS, settings);
  }
  say(entries(settings).some((h) => /record-tokens/.test(typeof h.command === "string" ? h.command : "") || ledgerArgs(h.args))
    ? "the token log from the task practice is already wired and is reused"
    : "no token log is wired, run /devgenie:task to add one; the session log works without it");
  if (probe) { // carried on without fixing: no record anywhere, and the developer is told what uninstall will leave
    say("Installed without an ownership record. /devgenie:uninstall will not remove these:");
    for (const item of written) say(`  ${item}`);
  } else {
    const saved = library.writeOwnership(project, OWNERSHIP_PRACTICE, record);
    if (!saved.ok) { // the probe passed but the write failed (a race): say what this run left behind
      console.error(warning(saved.message));
      console.error("This run had already written:");
      for (const item of written) console.error(`  ${item}`);
      process.exitCode = 3;
      return;
    }
  }
  if (probe) recordHistory(library, project, "install", OWNERSHIP_PRACTICE); // rule: sessions-carry-on-history
  say("start a new session for the hooks to take effect");
}

async function undo() {
  const library = await loadLibrary();
  const owned = library.readOwnership(project);
  if (!owned.ok) refuse(owned.message + ", so nothing was changed.");
  if (owned.practices[OWNERSHIP_PRACTICE] === undefined && !existsSync(path(RECORD))) return say("There is no sessions installation to undo.");
  const legacyOnly = owned.practices[OWNERSHIP_PRACTICE] === undefined;
  const record = readRecord(owned);
  const settings = readSettings();
  if (existsSync(path(SETTINGS)) && (record.hook_added || record.statusline_added)) {
    if (record.hook_added) {
      dropHandler(settings);
      if (record.end_created && settings.hooks?.SessionEnd?.length === 0) delete settings.hooks.SessionEnd;
      if (record.hooks_created && settings.hooks && Object.keys(settings.hooks).length === 0) delete settings.hooks;
    }
    if (record.statusline_added && (same(settings.statusLine, STATUS) || same(settings.statusLine, OLD_STATUS))) delete settings.statusLine;
    if (record.settings_created && Object.keys(settings).length === 0) unlinkSync(path(SETTINGS));
    else writeJson(SETTINGS, settings);
    say("removed the unchanged settings entries added by sessions");
  }
  for (const [file, hash] of Object.entries(record.files)) {
    if (!existsSync(path(file))) continue;
    if (owns(hash, readFileSync(path(file)))) {
      unlinkSync(path(file));
      say(`removed ${file}`);
    } else say(`kept ${file} because it changed after install`);
  }
  const dropped = library.removeOwnership(project, OWNERSHIP_PRACTICE);
  if (!dropped.ok) refuse(dropped.message);
  if (existsSync(path(RECORD))) unlinkSync(path(RECORD));
  if (legacyOnly) recordHistory(library, project, "remove", OWNERSHIP_PRACTICE); // rule: sessions-legacy-remove-history
  say("The local records are kept.");
}

function rows(name) {
  if (!existsSync(path(name))) return [];
  return readFileSync(path(name), "utf8").split(/\r?\n/).flatMap((line) => {
    try { const row = JSON.parse(line); return plain(row) ? [row] : []; } catch { return []; }
  });
}

async function report() {
  let readEvents;
  try { ({ readEvents } = await import(new URL("../../../scripts/local-records.mjs", import.meta.url).href)); }
  catch { refuse("The DevGenie records library could not be loaded, so the report cannot run. Reinstall the DevGenie plugin."); }
  const { rows: all, health } = readEvents(project);
  const sessionRows = all.filter((r) => r.component === "sessions" && r.kind === "session"); // rule: report-rows
  const latest = new Map(), tokens = new Map(), notes = [];
  let skipped = 0;
  for (const row of sessionRows) {
    if (!Number.isFinite(Date.parse(row.data.start))) { skipped += 1; continue; }
    latest.delete(row.data.session);
    latest.set(row.data.session, row.data);
  }
  for (const row of rows("metrics/token-ledger.jsonl")) {
    const billed = row.tokens?.total_billed;
    if (typeof row.session === "string" && Number.isFinite(billed) && billed >= 0) tokens.set(row.session, Math.max(tokens.get(row.session) ?? 0, billed));
  }
  for (const row of latest.values()) {
    const seconds = Math.round(row.duration_s);
    say(`${row.start}\t${Math.floor(seconds / 60)}m ${seconds % 60}s\t${tokens.get(row.session) ?? "-"}\t${row.session.replace(/[\r\n\t]/g, " ")}`);
  }
  for (const [name, h] of Object.entries(health)) {
    const parts = [];
    if (h.state === "unreadable") parts.push(`unreadable (${h.reason})`);
    if (h.malformed) parts.push(`${h.malformed} malformed`);
    if (h.unsupported) parts.push(`${h.unsupported} unsupported`);
    if (h.incompleteTail) parts.push("an unfinished last line");
    if (parts.length) notes.push(`note: .devgenie/${name}: ${parts.join(", ")}`);
  }
  if (skipped) notes.push(`note: ${skipped} session row${skipped === 1 ? "" : "s"} skipped: its start is not a date`);
  for (const note of notes) console.error(note); // rule: report-health
}

try {
  const [command, ...extra] = process.argv.slice(2);
  const flags = new Set(extra), known = ["--without-ownership-record", "--use-devgenie-status-line"];
  const carryOn = flags.has(known[0]), useOurs = flags.has(known[1]);
  if ((extra.length && (command !== "install" || flags.size !== extra.length || extra.some((f) => !known.includes(f)))) || !["install", "undo", "off", "on", "report"].includes(command))
    refuse("Use sessions.mjs with install (optionally --without-ownership-record or --use-devgenie-status-line), undo, off, on or report.");
  if (command !== "report" && (["install", "undo"].includes(command) ? [SETTINGS, RECORD, ...FILES, OLD_FILE] : [SWITCH]).some(linked))
    refuse("A project path is a link, so nothing was changed.");
  if (command === "install") await install(carryOn, useOurs);
  else if (command === "undo") await undo();
  else if (command === "off") { write(SWITCH, ""); say("Session records are off for this project."); }
  else if (command === "on") { if (existsSync(path(SWITCH))) unlinkSync(path(SWITCH)); say("Session records are on for this project."); }
  else await report();
} catch (err) {
  console.error(err instanceof Refusal ? err.message : "The sessions command could not access a local file.");
  process.exitCode = 1;
}
