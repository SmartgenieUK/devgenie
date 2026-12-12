#!/usr/bin/env node
// test-gate-hook.mjs - the commit hook. Installed by the /devgenie:test skill as .devgenie/test-gate-hook.mjs and wired into
// the project's .claude/settings.json as a PreToolUse hook on the Bash tool.
//
// When Claude is about to run a git commit, this runs the project's test gate (.devgenie/test-gate.mjs) and blocks the commit,
// with a plain reason on stderr, when the gate is red. Any other command passes straight through. It governs git commits made
// through Claude Code's Bash tool in this project only; it does not see a commit made in a terminal or an IDE.
//
// It fails open on its own problems (bad input, no gate script, a safely unconfigured gate) and closed on red, silent or unsafe project paths.
// Off switches: the environment variable DEVGENIE_TEST_GATE=off, or "enforce": false in .devgenie/test-gate.json.
//
// Test first (a warning, never a block): when the gate is green but no failing run is on record for the commit the
// project is on (no red run since the last commit), the commit goes ahead and Claude is told, through the hook's additionalContext,
// to write the failing test first. It never blocks for this.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, lstatSync, readFileSync, realpathSync, rmSync, writeSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = dirname(dirname(resolve(process.argv[1])));
function hookFolderSafe() {
  try {
    const ps = lstatSync(root);
    const folder = join(root, ".devgenie"); const st = lstatSync(folder);
    return ps.isDirectory() && !ps.isSymbolicLink() && st.isDirectory()
      && !st.isSymbolicLink() && realpathSync(folder) === realpathSync(here);
  } catch { return false; }
}
function hookLeavesSafe() {
  for (const name of ["test-gate.json", "test-gate.mjs"]) {
    try {
      const p = join(here, name); const st = lstatSync(p);
      if (!st.isFile() || st.isSymbolicLink()
          || realpathSync(dirname(p)) !== realpathSync(here)) return false;
    } catch (e) { if (e.code !== "ENOENT") return false; }
  }
  return true;
}
const WIN = process.platform === "win32";
const MAX_SECONDS = 540; // always below the 600 seconds the settings entry gives Claude Code, which lets a call proceed when its own timeout fires
const TAIL_BYTES = 4096;

/** The seconds the hook waits for the gate: an integer from 1 to 540 as configured, otherwise 540. */
export function deadlineSeconds(cfg) {
  const v = cfg?.hook_timeout_seconds;
  return Number.isInteger(v) && v >= 1 && v <= MAX_SECONDS ? v : MAX_SECONDS;
}

/** Split literal shell command words without executing or expanding any input. */
function shellCommands(command) {
  const commands = [];
  commands.hasSubstitution = false;
  commands.unfinishedQuote = false;
  let words = [], word = "", quote = null, started = false;
  const pendingHeredocs = [];
  const doubleEscapes = new Set(["$", "`", '"', "\\", "\n"]);
  const flushWord = () => {
    if (started) words.push(word);
    word = ""; started = false;
  };
  const flushCommand = () => {
    flushWord();
    if (words.length) commands.push(words);
    words = [];
  };
  const scanSubstitutions = (text) => {
    for (let i = 0; i < text.length; i++) {
      if (text[i] === "\\") { i++; continue; }
      if (text[i] === "`" || ("$<>".includes(text[i]) && text[i + 1] === "(")) commands.hasSubstitution = true;
    }
  };
  // Each body line is visited once; heredocs on the same line consume bodies in order.
  const skipHeredocBodies = (newline) => {
    let start = newline + 1;
    for (const { delimiter, stripTabs, expands } of pendingHeredocs) {
      while (start < command.length) {
        const newlineAt = command.indexOf("\n", start);
        const end = newlineAt < 0 ? command.length : newlineAt;
        const line = command.slice(start, end);
        start = newlineAt < 0 ? command.length : end + 1;
        if ((stripTabs ? line.replace(/^\t+/, "") : line) === delimiter) break;
        if (expands) scanSubstitutions(line);
      }
    }
    pendingHeredocs.length = 0;
    return start - 1;
  };
  for (let i = 0; i < command.length; i++) {
    const ch = command[i];
    if (quote === "'") {
      if (ch === "'") quote = null;
      else word += ch;
      continue;
    }
    if (ch === "\\") {
      if (i + 1 >= command.length) break;
      if (quote === '"' && !doubleEscapes.has(command[i + 1])) { word += ch; started = true; continue; }
      if (command[i + 1] === "\n") { i++; continue; }
      word += command[++i]; started = true; continue; // rule: shell-escape
    }
    if (ch === "`" || ((ch === "$" || ch === "<" || ch === ">") && command[i + 1] === "(")) commands.hasSubstitution = true;
    if (quote === '"') {
      if (ch === '"') quote = null;
      else word += ch;
      continue;
    }
    if (ch === "<" && command[i + 1] === "<" && command[i + 2] !== "<" && command[i - 1] !== "<") {
      flushWord();
      i += 2;
      const stripTabs = command[i] === "-";
      if (stripTabs) i++;
      while (command[i] === " " || command[i] === "\t") i++;
      const start = i;
      let delimiter = "", delimiterQuote = null, expands = true;
      for (; i < command.length; i++) { // rule: heredoc-delimiter-word
        const c = command[i];
        if (delimiterQuote === "'") {
          if (c === "'") delimiterQuote = null;
          else delimiter += c;
          continue;
        }
        if (c === "\\") {
          expands = false;
          if (i + 1 >= command.length) break;
          if (delimiterQuote === '"' && !doubleEscapes.has(command[i + 1])) { delimiter += c; continue; }
          if (command[i + 1] === "\n") { i++; continue; }
          delimiter += command[++i]; continue;
        }
        if (delimiterQuote === '"') {
          if (c === '"') delimiterQuote = null;
          else delimiter += c;
          continue;
        }
        if (c === "'" || c === '"') { expands = false; delimiterQuote = c; continue; }
        if (/[\s;&|()<>]/.test(c)) break;
        delimiter += c;
      }
      if (delimiterQuote !== null) commands.unfinishedQuote = true;
      if (i > start) pendingHeredocs.push({ delimiter, stripTabs, expands });
      i--; continue;
    }
    if (ch === "'" || ch === '"') { quote = ch; started = true; continue; } // rule: shell-quote
    if (!started && ch === "#") {
      const start = i;
      while (i < command.length && command[i] !== "\n") i++;
      scanSubstitutions(command.slice(start, i));
      flushCommand(); i--; continue; // Let the newline consume any pending heredoc bodies.
    }
    if (ch === "\n") {
      flushCommand();
      i = skipHeredocBodies(i); // rule: heredoc-body
      continue;
    }
    if (/[;&\u007c()\n]/.test(ch)) { flushCommand(); continue; } // rule: shell-boundary
    if (/\s/.test(ch)) { flushWord(); continue; }
    word += ch; started = true;
  }
  // Keep commands already seen even if Bash would reject an unfinished quote or escape.
  commands.unfinishedQuote ||= quote !== null;
  flushCommand(); return commands; // rule: unfinished-input
}

function isGitWord(word) {
  const basename = typeof word === "string" ? word.split(/[\\/]/).pop() : "";
  return basename === "git" || basename === "git.exe";
}

function commitCandidate(text) {
  const scan = (pattern) => {
    const words = text.replace(/\\\n/g, "").replace(pattern, "").split(/[\s;&|(){}<>$\x60]+/);
    let seenGit = false;
    for (const word of words) {
      if (seenGit && word === "commit") return true;
      if (isGitWord(word)) seenGit = true;
    }
    return false;
  };
  return scan(/['"\\]/g) || scan(/['"]/g); // rule: candidate-separators
}

/** Consume supported launch options; unknown switches gate the next git command without guessing arity. */
function launchPrefixEnd(words, i) {
  const wrapper = words[i++];
  const flags = {
    env: ["-i", "-", "--ignore-environment", "-0", "--null"],
    command: ["-p"],
    timeout: ["--preserve-status", "--foreground", "-v", "--verbose"],
  };
  const operands = {
    env: ["-u", "--unset", "-C", "--chdir"],
    timeout: ["-s", "--signal", "-k", "--kill-after"],
    nice: ["-n", "--adjustment"],
  };
  const equals = {
    env: /^(--unset|--chdir)=/,
    timeout: /^(--signal|--kill-after)=/,
    nice: /^--adjustment=/,
  };
  while (i < words.length && words[i].startsWith("-")) {
    const option = words[i];
    if (option === "--") { i++; break; }
    if (wrapper === "command" && (option === "-v" || option === "-V")) return -2; // rule: command-query
    if (flags[wrapper]?.includes(option) || equals[wrapper]?.test(option)
        || (wrapper === "nice" && /^-\d+$/.test(option))) { i++; continue; }
    if (operands[wrapper]?.includes(option)) {
      if (i + 1 >= words.length) return -1;
      i += 2; continue;
    }
    return words.findIndex((w, k) => k > i && isGitWord(w)); // rule: unknown-wrapper-option
  }
  if (wrapper === "timeout") {
    if (i >= words.length) return -1;
    i++; // Exactly one duration word, without executing or validating the input.
  }
  return i;
}

/** True for a read commit, false for a proven harmless segment, null if unknown. */
function commandIsCommit(words) {
  const shellGrammar = new Set(["if", "then", "elif", "else", "do", "while", "until", "!", "{", "time", "fi", "done", "}"]);
  const launchWrappers = new Set(["timeout", "nohup", "nice", "exec"]);
  let i = 0;
  for (;;) {
    while (/^[A-Za-z_][A-Za-z0-9_]*=/.test(words[i] ?? "")) i++; // rule: leading-assignments
    if (shellGrammar.has(words[i])) { i++; if (words[i - 1] === "time" && words[i] === "-p") i++; continue; } // rule: shell-grammar
    // Bare command/env (including --) keep the existing prefix and assignment walk below.
    const prefixOptions = (words[i] === "command" || words[i] === "env") && words[i + 1]?.startsWith("-") && words[i + 1] !== "--";
    if (launchWrappers.has(words[i]) || prefixOptions) { i = launchPrefixEnd(words, i); if (i < 0) return i === -2 ? false : null; continue; } // rule: launch-wrappers
    if (words[i] === "command" || words[i] === "env") { i++; if (words[i] === "--") i++; continue; } // rule: launch-prefix
    break;
  }
  if (i >= words.length) return false;
  const name = (words[i] ?? "").split(/[\\/]/).pop();
  // Commands that only print or read text, never run it, are proven harmless.
  const readers = new Set(["echo", "printf", "cat", "grep", "egrep", "fgrep", "head", "tail", "wc", "sort", "uniq", "less", "more", "cut"]); // rule: read-only-filters
  if (!isGitWord(words[i++])) return readers.has(name) ? false : null; // rule: git-command-word
  // Arity policy, not argument validation: consume separate operands even if empty,
  // option-looking or named commit. Missing operands cannot launch a subcommand.
  const operandOptions = new Set(["-c", "-C", "--git-dir", "--work-tree", "--namespace", "--super-prefix", "--config-env", "--attr-source"]);
  const queryOptions = new Set(["-h", "--help", "-v", "--version", "--exec-path", "--html-path", "--man-path", "--info-path"]);
  while (i < words.length && words[i].startsWith("-")) {
    const option = words[i];
    if (option === "--") { i++; break; }
    if (queryOptions.has(option) || option.startsWith("--list-cmds=")) return false; // rule: git-query
    if (operandOptions.has(option)) { if (i + 1 >= words.length) return false; i += 2; continue; } // rule: git-operand
    // Nonempty -c<v>/-C<v>, and --git-dir=<v>, --work-tree=<v>, --namespace=<v>,
    // --super-prefix=<v>, --config-env=<v>, --attr-source=<v>, --exec-path=<v>
    // occupy one word (including empty equals-values). No-operand flags -p, -P,
    // --paginate, --no-pager, --bare, --no-replace-objects, --no-lazy-fetch,
    // --no-optional-locks, --no-advice, --literal-pathspecs, --glob-pathspecs,
    // --noglob-pathspecs, --icase-pathspecs also occupy one word. Unknown options
    // advance one word with no guessed operand, preserving future flag support.
    i++;
  }
  if (/^(\d*|&)[<>]/.test(words[i] ?? "")) return null; // rule: git-redirection
  // Subcommands that run a given command (rebase --exec, submodule foreach, bisect run, filter-branch) are never proven harmless.
  if (["rebase", "submodule", "bisect", "filter-branch"].includes(words[i])) return null; // rule: git-runs-commands
  return words[i] === "commit"; // rule: exact-subcommand
}

function candidateExempt(command) {
  const commands = shellCommands(command); // rule: commit-lexer
  if (commands.hasSubstitution || commands.unfinishedQuote) return false;
  return commands.every(words => commandIsCommit(words) === false); // rule: every-segment-harmless
}

/** Gate every raw commit candidate unless the lexer proves every segment harmless. */
export function isCommit(command) {
  if (typeof command !== "string") return false;
  try {
    if (!commitCandidate(command)) return false; // rule: raw-commit-candidate
    if (candidateExempt(command)) return false; // rule: candidate-exemption
    return true;
  } catch { return true; } // rule: exemption-fail-gated
}

const note = (m) => console.error(`DevGenie test gate hook: ${m}`);

function readStdin(ms, max) {
  return new Promise((resolve) => {
    let buf = "";
    const t = setTimeout(() => resolve(buf), ms);
    const done = () => { clearTimeout(t); resolve(buf); };
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (d) => { buf += d; if (buf.length > max) done(); });
    process.stdin.on("end", done);
    process.stdin.on("error", done);
  });
}

function killTree(child) {
  try {
    if (WIN) spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
    else process.kill(-child.pid, "SIGKILL");
  } catch {
    try { child.kill("SIGKILL"); } catch { /* already gone */ }
  }
}

const OFF = "To switch this off: set DEVGENIE_TEST_GATE=off for the session, or put \"enforce\": false in .devgenie/test-gate.json, or run install.mjs --undo.";

function block(headline, tailText) {
  console.error(`DevGenie test gate: this git commit was blocked because ${headline}.`);
  if (tailText) console.error(`Last output of the gate:\n${tailText}`);
  console.error(`Fix the failing test (not the hook), then commit again. ${OFF}`);
  process.exit(2);
}

const TEST_FIRST = "DevGenie test gate: no failing test run is on record since the last commit, so this change may have been written before its test. "
  + "This commit was not blocked: this is a warning. This project works test first: for each change, write the failing test, run node .devgenie/test-gate.mjs "
  + "(add the test's file or name to run just that test) and see it fail, then write the smallest code that makes it pass and run the gate again. "
  + "If this commit changes no behaviour (documents only, or a refactor that existing tests cover), tell the developer so.";

/** True when the history holds a failing gate run made on the commit the project is on now (both "" before the first commit). */
async function redRunSinceLastCommit() {
  const r = spawnSync("git", ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 10000 });
  const head = r.status === 0 ? r.stdout.trim() : "";
  try {
    const { readEvents } = await import(pathToFileURL(join(here, "local-records.mjs")).href);
    return readEvents(root).rows.some((e) => e.component === "test_runner" && e.kind === "run" && e.data?.ok === false && e.data?.commit === head); // rule: red-on-this-commit
  } catch { return false; }
}

/** A warning that lets the call proceed: the text reaches Claude as additionalContext and the developer as a system message. Written
 * synchronously, so process.exit cannot cut it short on a platform where a pipe write is asynchronous. */
function warn(text) {
  writeSync(1, JSON.stringify({ systemMessage: "DevGenie test gate: no failing test run since the last commit (warning only; the commit went ahead).", hookSpecificOutput: { hookEventName: "PreToolUse", additionalContext: text } }) + "\n");
}

async function main() {
  if (process.env.DEVGENIE_TEST_GATE === "off") process.exit(0);
  let command;
  try { command = JSON.parse(await readStdin(5000, 1024 * 1024))?.tool_input?.command; } catch { note("could not read the tool call, so it was let through"); process.exit(0); }
  if (!isCommit(command)) process.exit(0);
  if (!hookFolderSafe()) block("the project .devgenie folder is linked or misplaced", ""); // rule: hook-root
  if (!hookLeavesSafe()) block("unsafe project file", ""); // rule: hook-leaves
  let cfg = {};
  try { cfg = JSON.parse(readFileSync(join(here, "test-gate.json"), "utf8")) ?? {}; } catch { /* no config: the gate reports it */ }
  if (cfg.enforce === false) process.exit(0);
  const gate = join(here, "test-gate.mjs");
  if (!existsSync(gate)) { note("the test gate script is missing, so the commit was let through"); process.exit(0); }
  const resultFile = join(here, `test-gate-result-${process.pid}-${Date.now()}.json`);
  const cleanup = () => {
    try {
      const st = lstatSync(resultFile);
      if (st.isFile() && !st.isSymbolicLink() && realpathSync(dirname(resultFile)) === realpathSync(here)) {
        rmSync(resultFile, { force: true });
      }
    } catch { /* best effort */ }
  };
  const child = spawn(process.execPath, [gate], { cwd: root, stdio: ["ignore", "pipe", "pipe"], detached: !WIN, env: { ...process.env, DEVGENIE_TEST_GATE_RESULT_FILE: resultFile } });
  let tail = Buffer.alloc(0);
  const keep = (c) => { tail = Buffer.concat([tail, c]); if (tail.length > TAIL_BYTES) tail = tail.subarray(tail.length - TAIL_BYTES); };
  child.stdout.on("data", keep);
  child.stderr.on("data", keep);
  const seconds = deadlineSeconds(cfg);
  const closed = new Promise((resolve) => child.on("close", () => resolve("closed")));
  child.on("error", () => { /* handled below: no result file */ });
  const outcome = await Promise.race([closed, new Promise((resolve) => setTimeout(() => resolve("deadline"), seconds * 1000))]);
  if (outcome === "deadline") {
    killTree(child);
    await Promise.race([closed, new Promise((resolve) => setTimeout(resolve, 2000))]);
    child.stdout.destroy();
    child.stderr.destroy();
    cleanup();
    block(`the test gate took longer than ${seconds} seconds, so a green result cannot be confirmed`, "");
  }
  let result = null;
  try {
    const st = lstatSync(resultFile);
    if (!st.isSymbolicLink() && st.isFile() && realpathSync(dirname(resultFile)) === realpathSync(here)) { // rule: result-read
      result = JSON.parse(readFileSync(resultFile, "utf8")); // rule: own-result-json
    }
  } catch { /* none */ }
  cleanup();
  if (result === null) block("the test gate did not report a result, so a green run cannot be confirmed", tail.toString("utf8"));
  if (result.ran === false) { note("the test gate is not set up, so the commit was let through"); process.exit(0); }
  if (result.ok === true) {
    if (!(await redRunSinceLastCommit())) warn(TEST_FIRST); // rule: warn-no-red-run
    process.exit(0);
  }
  block("the test gate is red", tail.toString("utf8"));
}

let launchedHere = false;
try {
  launchedHere = Boolean(process.argv[1])
    && pathToFileURL(realpathSync(resolve(process.argv[1]))).href === import.meta.url;
} catch { /* imported or absent entry point */ }
if (launchedHere) { // rule: linked-entry
  main().catch((e) => { note(`stopped without blocking (${e?.message ?? e})`); process.exit(0); });
}
