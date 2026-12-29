#!/usr/bin/env node
// task.mjs - install, set, show and report the active-task pointer for ONE project.
//
//   node task.mjs install <kit-dir> [--without-ownership-record]   add the CLAUDE.md block from the fetched kit and wire the hooks (opt-in, safe to repeat)
//   node task.mjs uninstall   undo exactly what install added
//   node task.mjs set <name>  point the ACTIVE TASK line at <name> (or 'none')
//   node task.mjs show        print the current task and its totals so far
//   node task.mjs report      rebuild .devgenie/tasks.jsonl and print the totals per task
//   node task.mjs off | on    switch both hooks off (and back on) for this project without uninstalling
//
// The project is $CLAUDE_PROJECT_DIR, else the current directory. Everything is project-scoped: nothing is written
// to the plugin, to user settings or outside the project. Exit 0 on success, 1 with one plain message on a refusal, 3 when the
// ownership record (.devgenie/ownership.json, where install records what it added) cannot be written and the developer must choose.
// Exceptional success boundaries share the library's observational writer.
function recordHistory(library, project, kind, practice) {
  try { library.recordOwnershipEvent(project, kind, practice); }
  catch (error) {
    try { console.error(`DevGenie could not record the ownership event: ${String(error?.message ?? error).replace(/[\r\n\t]/g, " ")}`); }
    catch { /* Recording must not affect a successful operation. */ }
  }
}

import { readFileSync, writeFileSync, mkdirSync, existsSync, rmSync, rmdirSync, readdirSync, statSync, lstatSync } from "node:fs";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { POINTER_RE, blockSha, blockText as blockOf, blockUnedited, readPointer, writeReport } from "./task-report.mjs";

const SKILL_DIR = join(dirname(fileURLToPath(import.meta.url)), "..");
const HOOK_FILES = ["check-pointer.mjs", "task-report.mjs", "record-tokens.sh"];
const START = "<!-- task-pointer:start -->";
const END = "<!-- task-pointer:end -->";
const SLUG_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const CARRY_ON = "--without-ownership-record";
const LIBRARY = join(SKILL_DIR, "..", "..", "scripts", "local-records.mjs"); // the same layout in the repository and in the plugin
const warning = (cause) => [
  `DevGenie could not write its ownership record (${cause}).`,
  "/devgenie:uninstall will NOT be able to remove what this install adds unless that is fixed.",
  "Ask the developer which of three things to do, and do nothing until they answer:",
  "  1. Fix the cause, then run this command again.",
  `  2. Carry on without fixing it: run this command again with ${CARRY_ON}. Uninstall will then leave what it installs.`,
  "  3. Quit: stop here.",
].join("\n");

// The two settings entries. The ledger entry is added only when the project has no ledger hook of its own.
const POINTER_CMD = 'node "${CLAUDE_PROJECT_DIR}/.claude/hooks/check-pointer.mjs"';
const LEDGER_CMD = 'sh "${CLAUDE_PROJECT_DIR}/.claude/hooks/record-tokens.sh"';
const OLD_LEDGER_CMD = 'bash "${CLAUDE_PROJECT_DIR}/.claude/hooks/record-tokens.sh"';
const BARE_LEDGER_CMD = "${CLAUDE_PROJECT_DIR}/.claude/hooks/record-tokens.sh"; // the first served entry: no shell form, an empty args list, no timeout
// sha256 (CRLF read as LF) of every record-tokens.sh body DevGenie has served in a scaffold: the five versions of
// methodology/scaffold-files/new/record-tokens.sh, and the older body scaffold-bootstrap.md embedded before the files were served in files[].
// A project's copy that matches one of these is unedited, so the skill's own hook may replace it; any other body is the developer's.
const SCAFFOLD_SHA = new Set([
  "dd8b70ab3421593291b9fd0b14e05e6a2938e84d3aaa2fda230420ec02a1895c",
  "9b0730cf0af429b8d836aa7e6d5319240313d4c490962f7cf57c52d8b93da954",
  "37df4364fec681cf0306683aece74c9ba7fe1ec2db5c979e9f37d5918a6a4032",
  "977bb792510aa25252ced8b126e874bde9483d86c2aa3274f25b616e24ca0d3a",
  "6ed71ff9a6b635fdd3d8c7c49ef56a63b5ed42f4a02c6a71bd8ada5b40953ef3",
  "9574e26cb5f8d37d973b89ec63d8d07b6e81cc64a277ac7e6e8b923a5e3a00ee",
]);

const proj = process.env.CLAUDE_PROJECT_DIR || process.cwd();
const path = (...p) => join(proj, ...p);
const say = (m) => process.stdout.write(`${m}\n`);
class Refusal extends Error {}
const refuse = (m) => {
  throw new Refusal(m);
};

// Line endings are not content. Text is fingerprinted with CRLF read as LF, and a recorded fingerprint taken over the raw,
// LF or CRLF form of the same text still matches (records written before this rule hold either).
const eol = (b, to) => Buffer.from(Buffer.from(b).toString("latin1").replace(/\r?\n/g, to), "latin1");
const digest = (b) => createHash("sha256").update(b).digest("hex");
const owns = (recorded, b) => [Buffer.from(b), eol(b, "\n"), eol(b, "\r\n")].some((x) => digest(x) === recorded);
const sameText = (a, b) => eol(a, "\n").equals(eol(b, "\n"));
const sha = (p) => digest(eol(readFileSync(p), "\n"));
const copyLF = (src, dest) => writeFileSync(dest, eol(readFileSync(src), "\n")); // a CRLF plugin cache is written LF
const readText = (p) => (existsSync(p) ? readFileSync(p, "utf8") : null);

function readSettings() {
  const text = readText(path(".claude", "settings.json"));
  if (text === null) return {};
  try {
    const s = JSON.parse(text);
    if (s && typeof s === "object" && !Array.isArray(s)) return s;
  } catch {
    /* fall through to the refusal */
  }
  return refuse(".claude/settings.json is not valid JSON, so nothing was changed. Fix or remove it, then run install again.");
}

const entriesOf = (settings, event) => (settings.hooks?.[event] ?? []).flatMap((g) => g?.hooks ?? []);

// An argument naming a ledger script is taken as a ledger hook, whatever runs it.
const ledgerArgs = (args) => (typeof args === "string" ? args.match(/"[^"]*"|'[^']*'|\S+/g) ?? [] : Array.isArray(args) ? args : [])
  .some((arg) => typeof arg === "string" &&
    /record-tokens.*\.(?:sh|bash|zsh|ksh|[cm]?js|[cm]?ts|py|rb|pl|ps1|cmd|bat)$/.test(arg.replace(/^(['"])(.*)\1$/, "$2").split(/[\\/]/).at(-1)));

function addEntry(settings, event, command, timeout) {
  settings.hooks ??= {};
  settings.hooks[event] ??= [];
  settings.hooks[event].push({ hooks: [{ type: "command", command, timeout }] });
}

function removeEntry(settings, event, command) {
  const groups = settings.hooks?.[event];
  if (!groups) return;
  for (const g of groups) g.hooks = (g.hooks ?? []).filter((h) => h.command !== command);
  settings.hooks[event] = groups.filter((g) => (g.hooks ?? []).length > 0);
  if (settings.hooks[event].length === 0) delete settings.hooks[event];
  if (Object.keys(settings.hooks).length === 0) delete settings.hooks;
}

const MANIFEST = () => path(".devgenie", "task-pointer.json"); // the older install record: still read, never written by an install, removed by an uninstall

// The ownership record is read and written through the shared records library, so a plugin without it is refused before anything is read or written.
async function loadLibrary() {
  if (!existsSync(LIBRARY)) refuse("The DevGenie records library is missing from this plugin, so nothing was changed. Reinstall the DevGenie plugin."); // rule: library-guard
  return import(pathToFileURL(LIBRARY).href);
}

/** The install record: the task entry of the ownership record, else the older .devgenie/task-pointer.json, else null. */
function loadRecord(library, undo) {
  const found = library.readOwnership(proj); // on an install an unreadable record is the probe's to report
  if (undo && !found.ok) refuse(`${found.message}, so nothing was changed.`);
  const entry = found.ok ? found.practices.task : undefined; // rule: ownership-first
  if (entry !== undefined) return entry;
  const old = readText(MANIFEST());
  return old === null ? null : JSON.parse(old);
}

async function install(kitDir, carryOn) {
  const blockFile = kitDir ? join(kitDir, "claude-block.md") : "";
  if (!blockFile || !existsSync(blockFile)) refuse("install needs the fetched kit: pass the folder that holds claude-block.md (the skill fetches it from DevGenie first).");
  const blockText = readFileSync(blockFile, "utf8");
  if (!blockText.includes(START) || !blockText.includes(END)) refuse("claude-block.md in the kit is not a task pointer block, so nothing was changed.");
  const settings = readSettings(); // refuses before any change when the file cannot be parsed
  const library = await loadLibrary();
  const prior = loadRecord(library, false) ?? {};
  // The containers made here are recorded, so the sessions install knows them. An earlier claim holds only while an entry this
  // install recorded is still in that container now; once the entry has gone, the container may be the developer's.
  const hooksExisted = "hooks" in settings, endExisted = "SessionEnd" in (settings.hooks ?? {});
  const stillIn = (event) => (prior.settings ?? []).some((s) => s.event === event && entriesOf(settings, s.event).some((h) => h.command === s.command));
  const hooksKept = prior.hooks_created === true && (prior.settings ?? []).some((s) => stillIn(s.event));
  const endKept = prior.end_created === true && stillIn("SessionEnd");
  // A .devgenie that is a file cannot hold anything, with or without the flag: refuse it plainly before the probe.
  if (existsSync(path(".devgenie")) && !statSync(path(".devgenie")).isDirectory()) refuse(".devgenie exists but is not a folder, so nothing was changed. Move it aside, then run this again."); // rule: dot-devgenie-folder
  const probe = library.ownershipWritable(proj); // rule: probe-before-write
  if (probe) {
    console.error(warning(probe.message));
    if (!carryOn) process.exit(3); // rule: write-failure-loud
  }
  try {
    const { recordProject } = await import(new URL("../../uninstall/scripts/projects.mjs", import.meta.url));
    await recordProject(proj);
  } catch {}
  const manifest = { block: false, files: {}, settings: [] };
  const done = [];
  const written = new Set();

  // 1. The CLAUDE.md block.
  const claudeMd = readText(path("CLAUDE.md")) ?? "";
  if (claudeMd.includes(START)) {
    manifest.block = prior.block === true;
    if (manifest.block && prior.block_sha !== undefined) manifest.block_sha = prior.block_sha;
    done.push("CLAUDE.md: the block is already there");
  }
  else if (POINTER_RE.test(claudeMd)) done.push("CLAUDE.md: an ACTIVE TASK line already exists, so the block was not added (task.mjs set tidies that line)");
  else {
    const block = readFileSync(blockFile, "utf8").replace(/\r\n/g, "\n");
    writeFileSync(path("CLAUDE.md"), claudeMd + (claudeMd && !claudeMd.endsWith("\n\n") ? (claudeMd.endsWith("\n") ? "\n" : "\n\n") : "") + block);
    written.add("CLAUDE.md");
    manifest.block = true;
    manifest.block_sha = blockSha(blockOf(block));
    done.push("CLAUDE.md: added the Active task block");
  }

  // 2. The hook scripts, copied into the project. A file that is already there and different is never overwritten.
  const conflicts = new Set(); // hook files a different file is already in the way of
  let scaffoldHook = false; // the project's record-tokens.sh is the skill's own and was put there by the scaffold, not by this skill
  mkdirSync(path(".claude", "hooks"), { recursive: true });
  for (const f of HOOK_FILES) {
    const dest = path(".claude", "hooks", f);
    const src = join(SKILL_DIR, "scripts", f);
    if (!existsSync(dest)) {
      copyLF(src, dest);
      written.add(`.claude/hooks/${f}`);
      manifest.files[f] = sha(dest);
      done.push(`.claude/hooks/${f}: added`);
    } else if (sameText(readFileSync(dest), readFileSync(src))) {
      if (prior.files?.[f]) manifest.files[f] = prior.files[f];
      else if (f === "record-tokens.sh") scaffoldHook = true;
      done.push(`.claude/hooks/${f}: already there`);
    } else if (owns(prior.files?.[f], readFileSync(dest))) { // rule: refresh-unedited (our own older copy, unchanged since install, is brought up to date)
      copyLF(src, dest);
      written.add(`.claude/hooks/${f}`);
      manifest.files[f] = sha(dest);
      done.push(`.claude/hooks/${f}: updated`);
    } else if (f === "record-tokens.sh" && SCAFFOLD_SHA.has(sha(dest))) { // rule: adopt-unedited-scaffold-hook: the scaffold wired it, so it is not recorded as ours
      copyLF(src, dest);
      written.add(`.claude/hooks/${f}`);
      scaffoldHook = true;
      done.push(`.claude/hooks/${f}: updated (an unchanged scaffold copy was replaced by the skill's own)`);
    } else {
      conflicts.add(f);
      done.push(`.claude/hooks/${f}: left as it is (a different file is already there)`);
    }
  }

  // Retarget only our exact recorded older entry, paired with the skill's current hook after refresh.
  // A developer-edited hook keeps its older command and undo record; a foreign command is never adopted.
  const ownedOldLedger = (prior.settings ?? []).some((s) => s.event === "SessionEnd" && s.command === OLD_LEDGER_CMD);
  let migratedLedger = false;
  if (!conflicts.has("record-tokens.sh") && ownedOldLedger) {
    for (const h of entriesOf(settings, "SessionEnd")) {
      if (h.command === OLD_LEDGER_CMD) { h.command = LEDGER_CMD; migratedLedger = true; }
    }
  }

  // An unchanged scaffold hook comes with the scaffold's entry, or DevGenie's two older shapes of it. Rewrite those, and only those,
  // to the current entry. The rewritten entry is not added to the manifest: the scaffold wired it, so uninstall leaves it.
  if (scaffoldHook) {
    for (const h of entriesOf(settings, "SessionEnd")) {
      const older = (h.command === BARE_LEDGER_CMD && (h.args === undefined || (Array.isArray(h.args) && h.args.length === 0))) || h.command === OLD_LEDGER_CMD;
      if (older) { delete h.args; h.command = LEDGER_CMD; h.timeout = 30; done.push(".claude/settings.json: an older ledger entry was brought up to date"); }
    }
  }

  // 3. The settings entries.
  const wire = (event, command, timeout) => {
    if (entriesOf(settings, event).some((h) => h.command === command)) {
      if ((prior.settings ?? []).some((s) => s.command === command)) manifest.settings.push({ event, command });
      done.push(`.claude/settings.json: ${event} entry already there`);
    } else {
      addEntry(settings, event, command, timeout);
      manifest.settings.push({ event, command });
      done.push(`.claude/settings.json: added the ${event} entry`);
    }
  };
  // Each entry is wired only when every file it runs is the skill's own, so a developer's file never runs in its place.
  const pointerBlocked = ["check-pointer.mjs", "task-report.mjs"].filter((n) => conflicts.has(n));
  if (pointerBlocked.length) {
    done.push(`.claude/settings.json: no session-start entry was added, because a different ${pointerBlocked.join(" and ")} is in the way. Move or remove it, then run install again.`);
  } else wire("SessionStart", POINTER_CMD, 10);
  if (conflicts.has("record-tokens.sh")) {
    const wired = entriesOf(settings, "SessionEnd").some((h) => /record-tokens/.test(typeof h.command === "string" ? h.command : "") || ledgerArgs(h.args));
    done.push(`.claude/settings.json: ${wired ? "a different record-tokens.sh is in the way, so it was left as it is and the existing session-end ledger entry stays wired to it" : "no session-end entry was added, because a different record-tokens.sh is in the way"}. That file differs from the one DevGenie ships, so whether it has the off switch and the report refresh cannot be told; the session-start check is unaffected.`);
    done.push(`Run \`diff -u .claude/hooks/record-tokens.sh ${join(SKILL_DIR, "scripts", "record-tokens.sh")}\`, show the developer its output and say this file differs from the one DevGenie ships, then ask the developer before replacing anything. To replace it they move it aside and run install again. Until they answer, change nothing.`);
  } else if (entriesOf(settings, "SessionEnd").some((h) => (/record-tokens/.test(typeof h.command === "string" ? h.command : "") || ledgerArgs(h.args)) && h.command !== LEDGER_CMD)) {
    done.push(".claude/settings.json: a ledger hook is already wired, so none was added (an older one files an absent pointer as 'unattributed' and does not refresh the report until the next session starts)");
  } else {
    wire("SessionEnd", LEDGER_CMD, 30);
    if (conflicts.has("task-report.mjs")) {
      done.push(".claude/hooks/task-report.mjs: SessionEnd will skip the report refresh, because a different task-report.mjs is in the way (the ledger row is still written; move or remove the conflicting file, then run install again).");
    }
  }

  // Keep ownership of an unchanged entry even when its hook was edited or another ledger blocks wiring.
  for (const command of [LEDGER_CMD, OLD_LEDGER_CMD]) {
    const recorded = (prior.settings ?? []).some((s) => s.event === "SessionEnd" && s.command === command) ||
      (migratedLedger && command === LEDGER_CMD);
    if (recorded && entriesOf(settings, "SessionEnd").some((h) => h.command === command) &&
      !manifest.settings.some((s) => s.event === "SessionEnd" && s.command === command)) {
      manifest.settings.push({ event: "SessionEnd", command });
    }
  }

  if (spawnSync("sh", ["-c", "command -v jq"], { stdio: "ignore" }).status !== 0) {
    done.push("warning: jq was not found, so the ledger hook writes nothing until it is installed (the session-start check and the report work without it)");
  }
  if (prior.settings_created === true || !existsSync(path(".claude", "settings.json"))) manifest.settings_created = true;
  if (hooksKept || (!hooksExisted && "hooks" in settings)) manifest.hooks_created = true;
  if (endKept || (!endExisted && "SessionEnd" in (settings.hooks ?? {}))) manifest.end_created = true;
  mkdirSync(path(".claude"), { recursive: true });
  writeFileSync(path(".claude", "settings.json"), JSON.stringify(settings, null, 2) + "\n");
  written.add(".claude/settings.json");
  if (!probe) {
    const saved = library.writeOwnership(proj, "task", manifest);
    if (!saved.ok) { // the probe passed but the write failed (a race): say what this run left behind
      console.error(warning(saved.message));
      console.error("This run had already written:");
      for (const item of written) console.error(`  ${item}`);
      process.exit(3);
    }
    written.add(".devgenie/ownership.json");
  }

  const result = spawnSync("git", ["check-ignore", "-z", "--stdin"], {
    cwd: proj, input: [...written].join("\0") + "\0", encoding: "utf8", timeout: 3000, windowsHide: true,
  });
  const ignored = result.status === 0 && !result.error ? (result.stdout ?? "").split("\0") : [];
  const ignoredWrites = [...written].filter((p) => ignored.includes(p));
  if (ignoredWrites.length) {
    done.push(`warning: git ignores ${ignoredWrites.join(", ")}, so those files will not be shared; each developer must run /devgenie:task install once in their own clone.`);
  }

  if (probe) { // carried on without fixing: no record anywhere, and the developer is told what uninstall will leave
    done.push("Installed without an ownership record. /devgenie:uninstall will not remove these:");
    for (const item of written) done.push(`  ${item}`);
  }
  if (probe) recordHistory(library, proj, "install", "task"); // rule: task-carry-on-history
  done.forEach((l) => say(l));
  say("The hooks start working in your next session. To undo all of this: node task.mjs uninstall");
}

async function uninstall() {
  const library = await loadLibrary();
  const owned = library.readOwnership(proj);
  const m = loadRecord(library, true);
  if (m === null) return say("Nothing to undo: no install is recorded for this project.");
  function preflightHookUndo(record) {
    const reject = (destination) => refuse("Refusing uninstall: " + destination + " is not a recorded hook name or is a linked hook destination, so nothing was changed.");
    const names = Object.keys(record.files ?? {});
    for (const name of names) if (!HOOK_FILES.includes(name)) reject(name);
    for (const destination of [path(".claude"), path(".claude", "hooks"), ...names.map((name) => path(".claude", "hooks", name))]) {
      let st;
      try { st = lstatSync(destination); }
      catch (e) { if (e.code === "ENOENT") continue; reject(destination); }
      if (st.isSymbolicLink()) reject(destination);
    }
  }
  preflightHookUndo(m); // rule: task-undo-boundary
  if (m.block) {
    const md = readText(path("CLAUDE.md")) ?? "";
    const a = md.indexOf(START);
    const b = md.indexOf(END);
    if (a !== -1 && b > a) {
      if (!blockUnedited(blockOf(md), m.block_sha)) {
        say("CLAUDE.md: kept the Active task block (it was edited since install, so it stays; delete it by hand if you no longer want it)");
      } else {
        const out = (md.slice(0, a).replace(/\n+$/, "\n") + md.slice(b + END.length).replace(/^\n/, "")).replace(/^\n+$/, "");
        writeFileSync(path("CLAUDE.md"), out);
        say("CLAUDE.md: removed the Active task block");
      }
    }
  }
  let settingsGone = false; // the settings file this install created was removed, so its emptied .claude folder goes too
  if ((m.settings ?? []).length) {
    const settings = readSettings();
    for (const s of m.settings) removeEntry(settings, s.event, s.command);
    if (m.settings_created === true && Object.keys(settings).length === 0) { rmSync(path(".claude", "settings.json"), { force: true }); settingsGone = true; }
    else writeFileSync(path(".claude", "settings.json"), JSON.stringify(settings, null, 2) + "\n");
    say("settings: removed the entries install added");
  }
  for (const [f, hash] of Object.entries(m.files ?? {})) {
    const p = path(".claude", "hooks", f);
    if (!existsSync(p)) continue;
    if (!owns(hash, readFileSync(p))) {
      say(`.claude/hooks/${f}: left in place (it was changed after install)`);
      continue;
    }
    rmSync(p);
    say(`.claude/hooks/${f}: removed`);
  }
  const dropped = library.removeOwnership(proj, "task");
  if (!dropped.ok) refuse(dropped.message);
  rmSync(MANIFEST(), { force: true });
  rmSync(path(".devgenie", "task-pointer.off"), { force: true });
  for (const dir of [path(".claude", "hooks"), ...(settingsGone ? [path(".claude")] : [])]) if (existsSync(dir) && readdirSync(dir).length === 0) rmdirSync(dir);
  if (!Object.hasOwn(owned.practices, "task")) recordHistory(library, proj, "remove", "task"); // rule: task-legacy-remove-history
  say("Left in place: metrics/token-ledger.jsonl and .devgenie/tasks.jsonl (your records).");
}

function set(name) {
  if (name !== "none" && !SLUG_RE.test(name ?? "")) {
    refuse("A task name is lower-case letters, digits, '.', '_' or '-', starting with a letter or digit, at most 64 characters (for example login-page), or 'none'.");
  }
  const md = readText(path("CLAUDE.md"));
  if (md === null || !POINTER_RE.test(md)) refuse("CLAUDE.md has no ACTIVE TASK line. Run: node task.mjs install");
  // Only the name changes: a bullet, bold markup or words around it stay. The scaffold's placeholder after "none" goes with the old name.
  const pointer = new RegExp(`${POINTER_RE.source}( yet - set by the first build)?`, "i");
  writeFileSync(path("CLAUDE.md"), md.replace(pointer, (m, _p, old, placeholder = "") => m.slice(0, m.length - old.length - placeholder.length) + name));
  say(`ACTIVE TASK: ${name}`);
}

function show() {
  const task = readPointer(proj);
  if (task === null) return say("No ACTIVE TASK line in CLAUDE.md. Run: node task.mjs install");
  const t = writeReport(proj).find((r) => r.task === task);
  say(`ACTIVE TASK: ${task}`);
  say(t ? `${t.sessions} session(s), ${t.total_billed} tokens so far` : "No finished session is filed under it yet.");
}

function off() {
  mkdirSync(path(".devgenie"), { recursive: true });
  writeFileSync(path(".devgenie", "task-pointer.off"), "");
  say("The task pointer hooks are off for this project. Run: node task.mjs on");
}

function on() {
  rmSync(path(".devgenie", "task-pointer.off"), { force: true });
  say("The task pointer hooks are on for this project.");
}

function report() {
  const rows = writeReport(proj);
  if (!rows.length) return say("No finished sessions in metrics/token-ledger.jsonl yet.");
  for (const r of rows) say(`${r.task}\t${r.sessions} session(s)\t${r.total_billed} tokens`);
  if (rows.skipped) say(`${rows.skipped} unreadable ledger line(s) were skipped, so the totals may be low.`);
  say("Written to .devgenie/tasks.jsonl");
}

const [cmd, ...rest] = process.argv.slice(2);
const carryOn = rest.includes(CARRY_ON);
const [arg] = rest.filter((a) => a !== CARRY_ON);
try {
  if (carryOn && cmd !== "install") refuse(`${CARRY_ON} goes only with install, so nothing was changed.`);
  if (cmd === "install") await install(arg, carryOn);
  else if (cmd === "uninstall") await uninstall();
  else if (cmd === "set") set(arg);
  else if (cmd === "show") show();
  else if (cmd === "report") report();
  else if (cmd === "off") off();
  else if (cmd === "on") on();
  else refuse("Usage: node task.mjs install <kit-dir> [--without-ownership-record] | uninstall | set <name> | show | report | off | on");
} catch (err) {
  process.stderr.write(`${err instanceof Refusal ? "" : "task: unexpected failure: "}${err.message}\n`);
  process.exit(1);
}
