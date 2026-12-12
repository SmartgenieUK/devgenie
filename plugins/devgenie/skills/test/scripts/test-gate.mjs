#!/usr/bin/env node
// test-gate.mjs - the project's test gate. Installed by the /devgenie:test skill as .devgenie/test-gate.mjs.
//
// Runs the project's own test command (named in .devgenie/test-gate.json, beside this file), exits as that command does,
// and records each completed run: one closed-envelope event in the project's shared history .devgenie/events.jsonl, written through
// the records library the installer copies beside this file as .devgenie/local-records.mjs, and the latest run in
// .devgenie/test-receipt.json. Neither holds the command's output or the command itself. It is a plain runner: it knows nothing about any test framework
// beyond reading a summary line for the counts. A run killed before it ends leaves no row. Each history row also carries the commit the run was
// made on and the tests run: "all", or the test names or paths given after the gate, which are passed on to the command.
//
// Exit codes: the command's own; 1 when the command ended by a signal or could not start; 2 when the gate is not configured
// or a project path is unsafe, or a test name holds anything but a plain name (nothing ran, no history or receipt; unsafe-path refusal writes no hook result either);
// 3 when the command passed but the receipt could not be written. A history that cannot be written never changes the exit
// code: the gate prints a plain message on every such run and exits as the command did. A safe unconfigured gate may tell
// the hook { ran: false }; the hook allows that. Unsafe refusal leaves no result and the hook blocks the commit.
import { spawn, spawnSync } from "node:child_process";
import { lstatSync, readFileSync, realpathSync, renameSync as renameOnce, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const dir = dirname(fileURLToPath(import.meta.url)); // real module folder
const root = dirname(dirname(resolve(process.argv[1]))); // unresolved launch path
function refuseUnsafe(reason) {
  console.error(`The test gate is not set up: ${reason}.`);
  process.exit(2);
}
function gateFolderSafe() {
  try {
    const projectStat = lstatSync(root);
    const folder = join(root, ".devgenie");
    const st = lstatSync(folder);
    return projectStat.isDirectory() && !projectStat.isSymbolicLink()
      && st.isDirectory() && !st.isSymbolicLink()
      && realpathSync(folder) === realpathSync(dir);
  } catch { return false; }
}
if (!gateFolderSafe()) refuseUnsafe("unsafe project folder"); // rule: gate-root
function checkGateLeaves() {
  for (const name of ["test-gate.json", "local-records.mjs"]) {
    try {
      const p = join(dir, name);
      const st = lstatSync(p);
      if (!st.isFile() || st.isSymbolicLink()
          || realpathSync(dirname(p)) !== realpathSync(dir)) refuseUnsafe("unsafe project file");
    } catch (e) {
      if (e.code !== "ENOENT") refuseUnsafe("unsafe project file");
    }
  }
}
checkGateLeaves(); // rule: gate-leaves

// Two gates finishing together can make the receipt rename fail for a moment on Windows (a sharing error). Retry those a
// bounded number of times; any other error, or the last failure, is thrown unchanged.
const RENAME_TRIES = 20;
const SHARING = new Set(["EPERM", "EBUSY", "EACCES"]);
function renameSync(from, to) {
  for (let i = 1; ; i++) {
    try { return renameOnce(from, to); } catch (e) {
      if (!SHARING.has(e?.code) || i >= RENAME_TRIES) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
    }
  }
}
const TAIL_BYTES = 64 * 1024;
const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, "g");

/** Tells the commit hook, when it launched this run, what happened. Written before any report. */
function tellHook(result) {
  const p = process.env.DEVGENIE_TEST_GATE_RESULT_FILE;
  if (!p) return;
  try {
    if (realpathSync(dirname(p)) !== realpathSync(dir)) return; // rule: result-parent
    try {
      if (lstatSync(p).isSymbolicLink()) return; // rule: result-no-link
    } catch (e) { if (e.code !== "ENOENT") return; }
    writeFileSync(p, JSON.stringify(result), { flag: "wx" }); // rule: result-exclusive
  } catch { /* the hook then reports that no result came back */ }
}

function notConfigured(reason) {
  tellHook({ ran: false });
  console.error(`The test gate is not set up: ${reason}. Set it up with: node "<skill folder>/scripts/install.mjs" --command "<your test command>" (the /devgenie:test skill runs install.mjs for you).`);
  process.exit(2);
}

let command;
try {
  const cfg = JSON.parse(readFileSync(join(dir, "test-gate.json"), "utf8"));
  command = cfg?.command;
} catch {
  notConfigured("test-gate.json is missing or is not valid JSON");
}
if (typeof command !== "string" || command.trim() === "") notConfigured("test-gate.json has no test command");

// The tests to run: "all", or the names or paths given after the gate, appended to the command. Each must be a plain word, so no shell
// (sh or cmd) reads it as anything else, and together they fit the history's 256-character field.
const selection = process.argv.slice(2);
const tests = selection.length === 0 ? "all" : selection.join(" ");
if (selection.some((s) => !/^[A-Za-z0-9_./:@+=,-]+$/.test(s)) || tests.length > 256) { // rule: plain-selection
  console.error("The test gate takes test names or paths made only of letters, digits and . / _ - : @ + = , (forward slashes, at most 256 characters in all); nothing was run.");
  process.exit(2);
}
if (selection.length > 0) command = `${command} ${tests}`;

/** The commit the run is made on: HEAD's full id, or "" outside a repository or before the first commit. */
function headCommit() {
  const r = spawnSync("git", ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 10000 });
  const id = r.status === 0 ? r.stdout.trim() : "";
  return /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(id) ? id : ""; // rule: head-commit
}
const commit = headCommit();

// The records library sits beside this file once the installer has copied it; without it the command still runs and every run says so.
let record = null;
let recordProblem = null;
try { ({ appendEvent: record } = await import(pathToFileURL(join(dir, "local-records.mjs")).href)); if (typeof record !== "function") throw new TypeError("no appendEvent"); } catch { record = null; recordProblem = "the records library .devgenie/local-records.mjs is missing or cannot be loaded; run /devgenie:test again to restore it"; } // rule: library-load

/** The last unambiguous summary line in the output tail, as counts; nulls when there is none. */
function parseCounts(text) {
  const ls = text.replace(ANSI, "").split(/\r?\n/);
  let best = { at: -1, passed: null, failed: null };
  const take = (at, passed, failed) => { if (at >= best.at) best = { at, passed, failed }; };
  let pass = null, fail = null;
  ls.forEach((l, i) => {
    let m = /^\s*(?:ℹ|#)\s+(pass|fail)\s+(\d+)\s*$/.exec(l);
    if (m) {
      if (m[1] === "pass") pass = { at: i, n: Number(m[2]) }; else fail = { at: i, n: Number(m[2]) };
      const at = Math.max(pass?.at ?? -1, fail?.at ?? -1);
      take(at, pass?.n ?? 0, fail?.n ?? 0);
      return;
    }
    m = /^\s*Tests:?\s+(.*(?:passed|failed).*)$/.exec(l);
    if (!m) m = /^(?:=+\s*)?((?:\d+ [a-z]+(?:, )?)+)\s+in\s+[\d.]+s/.exec(l);
    if (m) {
      const p = /(\d+) passed/.exec(m[1]);
      const f = /(\d+) failed/.exec(m[1]);
      if (p || f) take(i, p ? Number(p[1]) : 0, f ? Number(f[1]) : 0);
    }
  });
  return { passed: best.passed, failed: best.failed };
}

const started = Date.now();
let tail = Buffer.alloc(0);
let finished = false;
const keep = (chunk) => { tail = Buffer.concat([tail, chunk]); if (tail.length > TAIL_BYTES) tail = tail.subarray(tail.length - TAIL_BYTES); };

function finish(exitCode) {
  if (finished) return;
  finished = true;
  const ok = exitCode === 0;
  const counts = parseCounts(tail.toString("utf8"));
  tellHook({ ran: true, ok, exit_code: exitCode });
  const ts = new Date().toISOString();
  const duration_ms = Date.now() - started;
  let reportFailed = false;
  const history = record === null ? { ok: false, message: recordProblem } : record(root, { component: "test_runner", kind: "run", eventVersion: 2, data: { ok, passed: counts.passed, failed: counts.failed, duration_ms, commit, tests } }); // rule: history-write
  if (!history.ok) console.error(`The test gate could not record this run in the history: ${history.message}`); // rule: history-message
  try {
    const tmp = join(dir, `test-receipt.json.tmp-${process.pid}`);
    writeFileSync(tmp, JSON.stringify({ ts, ok, exit_code: exitCode, passed: counts.passed, failed: counts.failed, duration_ms }, null, 2) + "\n", { flag: "wx" }); // rule: receipt-exclusive
    renameSync(tmp, join(dir, "test-receipt.json"));
  } catch {
    reportFailed = true;
    console.error("The test gate could not write .devgenie/test-receipt.json.");
  }
  process.exit(reportFailed && ok ? 3 : exitCode);
}

const child = spawn(command, { shell: true, cwd: root, stdio: ["ignore", "pipe", "pipe"] });
child.stdout.on("data", (c) => { process.stdout.write(c); keep(c); });
child.stderr.on("data", (c) => { process.stderr.write(c); keep(c); });
child.on("error", (e) => { console.error(`The test gate could not start the test command: ${e.message}`); finish(1); });
child.on("close", (code) => finish(code === null ? 1 : code));
