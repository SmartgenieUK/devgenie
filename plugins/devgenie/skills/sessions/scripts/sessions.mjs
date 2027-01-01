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

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const project = process.env.CLAUDE_PROJECT_DIR || process.cwd();
const here = dirname(fileURLToPath(import.meta.url));
const path = (name) => join(project, name);
const linked = (name) => name.split("/").some((_, i, parts) => {
  try { return lstatSync(path(parts.slice(0, i + 1).join("/")), { throwIfNoEntry: false })?.isSymbolicLink(); }
  catch (error) { if (error.code === "ENOTDIR") return false; throw error; } // a file where a folder belongs is the ownership probe's to report
});
const SETTINGS = ".claude/settings.json", LOCAL = ".claude/settings.local.json", RECORD = ".devgenie/sessions.install.json"; // RECORD is the old install record: read when no ownership entry exists, never written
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

// The status line is written to the local settings file, not the shared one, which a whole team pulls.
// That file is written to, so it must parse.
function readLocal() {
  if (!existsSync(path(LOCAL))) return {};
  let local;
  try { local = JSON.parse(readFileSync(path(LOCAL), "utf8")); } catch { refuse("The local project settings are not valid JSON, so nothing was changed."); }
  if (!plain(local)) refuse("The local project settings have an unsafe shape, so nothing was changed.");
  return local;
}
const USER = () => join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"), "settings.json");
// The developer's own user-settings status line. An unreadable file holds nothing Claude Code uses.
function userStatusLine() {
  if (resolve(USER()) === resolve(path(SETTINGS))) return undefined; // a project in the home folder: that file is the project's
  try { const s = JSON.parse(readFileSync(USER(), "utf8")); return plain(s) ? s.statusLine : undefined; } catch { return undefined; }
}
const set = (v) => v !== undefined && v !== null;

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

// Whether a non-empty list of hook groups holds only entries that run DevGenie's own project scripts.
const OURS = /CLAUDE_PROJECT_DIR\}?\/(?:\.devgenie\/|\.claude\/hooks\/(?:check-pointer\.mjs|record-tokens\.sh|evidence-gate\.mjs))/;
const devgenieOnly = (groups) => Array.isArray(groups) && groups.length > 0
  && groups.every((g) => plain(g) && Array.isArray(g.hooks) && g.hooks.length > 0 && g.hooks.every((h) => OURS.test(JSON.stringify(h))));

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
  const local = readLocal(), localExisted = existsSync(path(LOCAL)); // both settings files parse before anything is written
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
  let changed = false, localChanged = false;
  // An older install put DevGenie's line in the committed project settings: it moves to the local settings, where it still
  // shows as before, when the new script is usable and no local line of the developer's is there.
  const legacy = record.statusline_added === true && (same(settings.statusLine, STATUS) || same(settings.statusLine, OLD_STATUS))
    && usable.has(FILES[0]) && !set(local.statusLine)
    && spawnSync("git", ["-C", project, "ls-files", "--error-unmatch", LOCAL], { stdio: "ignore" }).status !== 0;
  if (legacy) {
    delete settings.statusLine;
    record.statusline_added = false;
    changed = true;
    say(`moved the status line out of ${SETTINGS}`);
  }
  // Never silently hide the developer's own. A local one always wins and is kept. One in the committed project settings or
  // the user settings gives way only to --use-devgenie-status-line, the developer's recorded choice, shown from local settings.
  const user = userStatusLine();
  // A local settings file git already tracks is shared with the team: an ignore rule cannot untrack it, so nothing is added.
  const tracked = spawnSync("git", ["-C", project, "ls-files", "--error-unmatch", LOCAL], { stdio: "ignore" }).status === 0;
  if (same(local.statusLine, STATUS) && record.statusline_local === true) say(`already present the status line in ${LOCAL}`);
  else if (set(local.statusLine)) say(`kept your status line in ${path(LOCAL)}; DevGenie's was not added`);
  else if (!useOurs && !legacy && "statusLine" in settings) say("kept the existing project status line");
  else if (!useOurs && !legacy && set(user)) say(`kept your status line in ${USER()}; DevGenie's was not added`);
  else if (tracked) say(`kept ${LOCAL} as it is: git tracks it, so DevGenie's status line was not added`);
  else if (usable.has(FILES[0])) {
    local.statusLine = STATUS;
    record.statusline_local = true;
    record.local_created ??= !localExisted;
    localChanged = true;
    written.push(`the status line in ${LOCAL}`);
    say(`added the status line in ${LOCAL} (yours only, not committed)`);
    // Not ignored by git (exit 1): exclude it in this clone only, so a later `git add -A` never shares it with the team.
    if (spawnSync("git", ["-C", project, "check-ignore", "-q", LOCAL], { stdio: "ignore" }).status === 1) {
      const ex = spawnSync("git", ["-C", project, "rev-parse", "--git-path", "info/exclude"], { encoding: "utf8" }).stdout.trim();
      if (ex) {
        const file = resolve(project, ex); // git may answer with an absolute path (a linked worktree)
        mkdirSync(dirname(file), { recursive: true });
        // An exclude pattern with a slash is read from the repository root, so a nested project names its own path.
        const prefix = spawnSync("git", ["-C", project, "rev-parse", "--show-prefix"], { encoding: "utf8" }).stdout.trim();
        writeFileSync(file, `${existsSync(file) ? readFileSync(file, "utf8").replace(/([^\n])$/, "$1\n") : ""}/${prefix}${LOCAL}\n`);
        say(`excluded ${LOCAL} from git in ${ex}, because .gitignore does not ignore it`);
      }
    }
  }
  // The older status line goes only when no status command in any scope still names it (an unretargeted one keeps it working).
  const named = [settings.statusLine, local.statusLine, user].some((v) => JSON.stringify(v ?? null).includes(".devgenie/sessions/statusline.mjs"));
  if (!named && OLD_FILE in record.files && existsSync(path(OLD_FILE))) {
    if (owns(record.files[OLD_FILE], readFileSync(path(OLD_FILE)))) {
      unlinkSync(path(OLD_FILE));
      delete record.files[OLD_FILE];
      say(`removed the older ${OLD_FILE}`);
    } else say(`kept ${OLD_FILE} because it changed after install`);
  } else if (!existsSync(path(OLD_FILE))) delete record.files[OLD_FILE];
  if (!entries(settings).some(isHandler) && usable.has(FILES[1])) {
    // A container another DevGenie practice recorded making is treated as made here, and dropped once empty, only while that
    // practice's own entry is still in it now and it holds only DevGenie's own entries; once the entry has gone, the container
    // may be the developer's. Any other container is the developer's and stays. The sessions entry is missing here, so earlier
    // flags are stale and every flag is decided afresh.
    const others = found.ok ? found.practices : {};
    const inEvent = (event, match) => Array.isArray(settings.hooks?.[event])
      && settings.hooks[event].some((g) => plain(g) && Array.isArray(g.hooks) && g.hooks.some((h) => plain(h) && match(h)));
    const taskRows = plain(others.task) && Array.isArray(others.task.settings) ? others.task.settings.filter((r) => plain(r) && typeof r.command === "string") : [];
    const taskIn = (r) => inEvent(r.event, (h) => h.command === r.command);
    const gateIn = (n, file) => plain(others[n]) && others[n].hook_added === true && others[n].hooks_created === true
      && inEvent("PreToolUse", (h) => Array.isArray(h.args) && h.args.includes(`\${CLAUDE_PROJECT_DIR}/.devgenie/${file}`));
    const madeHooks = (others.task?.hooks_created === true && taskRows.some(taskIn)) || gateIn("test", "test-gate-hook.mjs") || gateIn("cac", "cac-hook.mjs");
    const madeEnd = others.task?.end_created === true && taskRows.some((r) => r.event === "SessionEnd" && taskIn(r));
    record.hooks_created = !("hooks" in settings) || (madeHooks && devgenieOnly(Object.values(settings.hooks ?? {}).flat()));
    record.end_created = !("SessionEnd" in (settings.hooks ?? {})) || (madeEnd && devgenieOnly(settings.hooks.SessionEnd));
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
  if (localChanged) writeJson(LOCAL, local);
  say(entries(settings).some((h) => /record-tokens/.test(typeof h.command === "string" ? h.command : "") || ledgerArgs(h.args))
    ? "a token log is already wired and is reused"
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
  const local = record.statusline_local === true && existsSync(path(LOCAL)) ? readLocal() : null;
  let settingsGone = false; // a settings file this install created was removed, so its emptied .claude folder goes too
  if (existsSync(path(SETTINGS)) && (record.hook_added || record.statusline_added)) {
    if (record.hook_added) {
      const ours = entries(settings).some(isHandler); // a container goes only when this undo found its own entry in it
      dropHandler(settings);
      if (ours && record.end_created && settings.hooks?.SessionEnd?.length === 0) delete settings.hooks.SessionEnd;
      if (ours && record.hooks_created && settings.hooks && Object.keys(settings.hooks).length === 0) delete settings.hooks;
    }
    if (record.statusline_added && (same(settings.statusLine, STATUS) || same(settings.statusLine, OLD_STATUS))) delete settings.statusLine;
    if (record.settings_created && Object.keys(settings).length === 0) { unlinkSync(path(SETTINGS)); settingsGone = true; }
    else writeJson(SETTINGS, settings);
    say("removed the unchanged settings entries added by sessions");
  }
  if (local) {
    if (same(local.statusLine, STATUS)) {
      delete local.statusLine;
      if (record.local_created && Object.keys(local).length === 0) { unlinkSync(path(LOCAL)); settingsGone = true; }
      else writeJson(LOCAL, local);
      say(`removed the status line added by sessions from ${LOCAL}`);
    } else say(`kept the status line in ${LOCAL} because it changed after install`);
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
  for (const dir of [".devgenie/sessions", ...(settingsGone ? [".claude"] : [])]) if (existsSync(path(dir)) && readdirSync(path(dir)).length === 0) rmdirSync(path(dir));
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
  if (command !== "report" && (["install", "undo"].includes(command) ? [SETTINGS, LOCAL, RECORD, ...FILES, OLD_FILE] : [SWITCH]).some(linked))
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
