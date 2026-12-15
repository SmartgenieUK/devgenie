// Shared local-records library: the one place DevGenie components on a developer's machine record observed history and read it back.
// Plain Node, no dependency. History goes to one append-only file per project, .devgenie/events.jsonl, one JSON object per line
// in a closed envelope: v, id, ts, component, kind, event_version, data. Nothing here leaves the machine.
//
// Writing, appendEvent(projectDir, { component, kind, eventVersion, data }, { lockWaitMs, onContended }):
//   1. The event is validated against the KINDS table and sized (8 KiB of UTF-8 including its newline) before any file is touched.
//   2. A cooperative lock is taken by creating the directory .devgenie/events.lock, retrying for lockWaitMs (default 2000 ms).
//      A lock this call did not create is never removed, and a stale lock is never stolen: a paused live writer cannot be told
//      from a dead one. A lock left behind blocks recording until someone deletes that folder by hand with every session stopped.
//   3. A link, a non-regular file, a hard-linked file, or a file whose identity changed after inspection is refused.
//   4. If an earlier writer left an unterminated tail, one separating newline is written first and the damaged bytes are kept.
//   5. The event is written in full, the descriptor closed and the lock removed, each in its own protected step.
// It returns { ok: true, id } or { ok: false, code, message } and never throws. code is one of invalid-event, too-large,
// unsafe-path, lock-busy, io-error. A failure can leave no event, a damaged fragment, or a complete event (a later step
// failed), so a caller that retries can duplicate it. Success is not a durability acknowledgement: nothing is flushed.
// The writer can wait up to lockWaitMs for the lock; individual file-system calls are not time-bounded.
//
// Reading, readEvents(projectDir) returns { rows, health }. Only complete lines are returned: an unterminated tail is withheld
// and reported, malformed and unsupported lines are counted, never dropped silently. Rows from the old per-skill files come first
// (file order), then the stream's rows (file order): the order across sources is not time order. Each row carries its source.
// The old files are only ever read, never written, copied or deleted. The reader reads the whole file as it was when opened;
// bounded streaming reads, a size warning and rotation wait for the dashboard reader.
//
// Known limit: O_NOFOLLOW covers only the last path component, so a process that can already write the project and replaces
// the .devgenie directory with a link between the check and the write is not stopped, on Windows and on POSIX alike.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

export const MAX_BYTES = 8192;
// KINDS[component][kind][eventVersion] is an exact payload schema: key -> list of allowed strings, "string" (up to 256 characters),
// "number" (a finite number), "boolean" (true or false) or "number-or-null" (a finite number, or null when none was read).
// A producer adds its own entry, with its own exclusions: no code, prompts, file contents, transcripts, command output or credentials.
export const KINDS = {
  ownership: {
    install: { 1: { practice: ["sessions", "cac", "test", "task", "raise", "coarch"] } },
    remove: { 1: { practice: ["sessions", "cac", "test", "task", "raise", "coarch"] } },
  },
  compactor: { advice: { 1: { advice: ["COMPACT", "CLEAR"] } } },
  // Sessions and steps (CR-237 slice 2). A session event: the session id, the first and last transcript timestamps and the elapsed seconds.
  // A step event: the step and outcome words the practice supplied, the ACTIVE TASK slug and the project folder name.
  sessions: {
    session: { 1: { session: "string", start: "string", end: "string", duration_s: "number" } },
    step: { 1: { step: "string", outcome: "string", task: "string", project: "string" } },
  },
  // Close (CR-237 slice 3): the task name the developer supplied, whether the work was finished, the count of uncommitted entries
  // (null when Git was unavailable) and whether the task practice is installed.
  close: { close: { 1: { task: "string", finished: "boolean", uncommitted: "number-or-null", task_practice: "boolean" } } },
  // Test runs (CR-237 slice 3): whether the run passed, the counts read from a summary line (null when none was read) and the duration.
  // Version 2 (CR-240 phase 2) adds the commit the run was made on ("" outside a repository or before the first commit) and the tests
  // run: "all", or the test names or paths the gate was given. Never the command or its output.
  test_runner: { run: {
    1: { ok: "boolean", passed: "number-or-null", failed: "number-or-null", duration_ms: "number" },
    2: { ok: "boolean", passed: "number-or-null", failed: "number-or-null", duration_ms: "number", commit: "string", tests: "string" },
  } },
  // Change-admission refusals (CR-237 slice 4): the outcome (always refused), the reason code the decision returned, and the cited change ids as
  // one space-separated string (the table has no list rule, so the checker drops trailing whole ids until the string fits 256 characters).
  // Never the commit message, a path or a record's contents.
  change_admission: { refusal: { 1: { outcome: ["refused"], reason: ["unsupported_form", "missing_citation", "missing_record", "not_admitted"], cited_ids: "string" } } },
};
// Old per-skill record files that are read alongside the stream. A later slice adds a row here, not a reader.
const LEGACY = [{
  file: "compactor.jsonl", component: "compactor", kind: "advice", keys: ["advice", "ts"],
  valid: (r) => typeof r.ts === "string" && (r.advice === "COMPACT" || r.advice === "CLEAR"),
  toData: (r) => ({ advice: r.advice }),
}, {
  file: "sessions.jsonl", component: "sessions", kind: "session", keys: ["duration_s", "end", "session", "start", "ts"],
  valid: (r) => typeof r.ts === "string" && typeof r.session === "string" && typeof r.start === "string" && Number.isFinite(Date.parse(r.start)) && typeof r.end === "string" && Number.isFinite(r.duration_s),
  toData: (r) => ({ session: r.session, start: r.start, end: r.end, duration_s: r.duration_s }),
}, {
  file: "step-ledger.jsonl", component: "sessions", kind: "step", keys: ["outcome", "project", "step", "task", "tokens", "ts"],
  valid: (r) => ["ts", "step", "outcome", "project", "task"].every((k) => typeof r[k] === "string") && r.tokens === null,
  toData: (r) => ({ step: r.step, outcome: r.outcome, task: r.task, project: r.project }),
}, {
  file: "closes.jsonl", component: "close", kind: "close", keys: ["finished", "task", "task_practice", "ts", "uncommitted"],
  valid: (r) => typeof r.ts === "string" && typeof r.task === "string" && typeof r.finished === "boolean" && typeof r.task_practice === "boolean" && (r.uncommitted === null || Number.isFinite(r.uncommitted)),
  toData: (r) => ({ task: r.task, finished: r.finished, uncommitted: r.uncommitted, task_practice: r.task_practice }),
}, {
  file: "test-runs.jsonl", component: "test_runner", kind: "run", keys: ["duration_ms", "failed", "ok", "passed", "ts"],
  valid: (r) => typeof r.ts === "string" && typeof r.ok === "boolean" && Number.isFinite(r.duration_ms) && (r.passed === null || Number.isFinite(r.passed)) && (r.failed === null || Number.isFinite(r.failed)),
  toData: (r) => ({ ok: r.ok, passed: r.passed, failed: r.failed, duration_ms: r.duration_ms }),
}, {
  // This old file names its time `time`, not `ts`: tsKey says which key holds it.
  file: "admissions.jsonl", component: "change_admission", kind: "refusal", keys: ["cited_ids", "outcome", "reason", "time"], tsKey: "time",
  valid: (r) => typeof r.time === "string" && r.outcome === "refused" && ["unsupported_form", "missing_citation", "missing_record", "not_admitted"].includes(r.reason) && Array.isArray(r.cited_ids) && r.cited_ids.every((id) => typeof id === "string"),
  toData: (r) => ({ outcome: r.outcome, reason: r.reason, cited_ids: r.cited_ids.join(" ") }),
}, {
  // The evidence gate's refusals report (CR-230), written by its evidence-report.mjs: the project-relative file whose write was refused,
  // the check that refused it, and whether a later write to that file landed (only the newest row for a file is ever marked).
  file: "evidence-refusals.jsonl", component: "evidence", kind: "refusal", keys: ["check", "file", "retry_passed", "ts"],
  valid: (r) => typeof r.ts === "string" && typeof r.file === "string" && typeof r.check === "string" && typeof r.retry_passed === "boolean",
  toData: (r) => ({ file: r.file, check: r.check, retry_passed: r.retry_passed }),
}, {
  // The two-window practice's brief report (CR-230), written by briefs.mjs set: the brief's name and the status it moved to.
  file: "briefs.jsonl", component: "two_window", kind: "brief_status", keys: ["brief", "status", "ts"],
  valid: (r) => typeof r.ts === "string" && typeof r.brief === "string" && ["drafting", "issued", "returned", "accepted", "rejected"].includes(r.status),
  toData: (r) => ({ brief: r.brief, status: r.status }),
}];
const ENVELOPE = ["component", "data", "event_version", "id", "kind", "ts", "v"];
const CONTENDED = ["EEXIST", "EPERM", "EACCES", "EBUSY"];
const BAD = Symbol("malformed");
const UNSUPPORTED = Symbol("unsupported");

const fail = (code, message) => ({ ok: false, code, message });
const plain = (o) => typeof o === "object" && o !== null && !Array.isArray(o);
const sameKeys = (o, keys) => JSON.stringify(Object.keys(o).sort()) === JSON.stringify([...keys].sort());
const schemaFor = (c, k, v) => KINDS[c]?.[k]?.[v]; // rule: kinds-table
const schemaOk = (s) => plain(s);
const valueOk = (rule, v) => Array.isArray(rule) ? typeof v === "string" && rule.includes(v) : rule === "number" ? Number.isFinite(v) : rule === "boolean" ? typeof v === "boolean" : rule === "number-or-null" ? v === null || Number.isFinite(v) : rule === "string" && typeof v === "string" && v.length <= 256; // rule: number-rule
function payloadOk(schema, data) {
  if (!plain(data) || !sameKeys(data, Object.keys(schema))) return false;
  return Object.entries(schema).every(([key, rule]) => valueOk(rule, data[key]));
}
function lstatOrNull(p) {
  try { return fs.lstatSync(p); } catch (error) { if (error.code === "ENOENT") return null; throw error; }
}
function unsafeReason(st, wantDirectory) {
  if (st.isSymbolicLink()) return "is a link";
  if (wantDirectory) return st.isDirectory() ? null : "is not a directory";
  if (!st.isFile()) return "is not a regular file";
  if (st.nlink > 1) return "has more than one hard link";
  return null;
}
const unsafe = (st, wantDirectory) => unsafeReason(st, wantDirectory); // rule: link-refusal
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

function acquire(lockPath, lockWaitMs, onContended) {
  const deadline = Date.now() + lockWaitMs;
  for (;;) {
    try {
      fs.mkdirSync(lockPath);
      return { ok: true, owned: true };
    } catch (error) {
      if (!CONTENDED.includes(error.code)) return fail("io-error", `Could not create the lock folder ${lockPath}: ${error.message}`);
      /* rule: no-stealing */
      if (typeof onContended === "function") onContended();
      if (Date.now() >= deadline) break; // rule: retry-until-deadline
      sleep(5 + Math.floor(Math.random() * 20));
    }
  }
  return fail("lock-busy", `Another recording holds the lock folder ${lockPath}. If no DevGenie session is running, delete that folder by hand and try again.`);
}
function release(held, lockPath) {
  if (!held.owned) return null;
  try { fs.rmdirSync(lockPath); return null; } catch (error) {
    return fail("io-error", `The event was written but the lock folder ${lockPath} could not be removed: ${error.message}`);
  }
}
function prepareDirectory(dir) {
  let st = lstatOrNull(dir);
  if (!st) {
    try { fs.mkdirSync(dir); } catch (error) { if (error.code !== "EEXIST") throw error; }
    st = lstatOrNull(dir);
  }
  const reason = st ? unsafe(st, true) : "could not be created";
  return reason ? fail("unsafe-path", `Cannot record: ${dir} ${reason}.`) : null;
}
function writeLocked(dir, buffer, id) {
  const file = path.join(dir, "events.jsonl");
  const st = lstatOrNull(file);
  const reason = st ? unsafe(st, false) : null;
  if (reason) return fail("unsafe-path", `Cannot record: ${file} ${reason}.`);
  let fd;
  let outcome;
  let closeError = null;
  try {
    // An existing file is opened without O_CREAT so a swapped link cannot create a missing outside target; a new file is created exclusively.
    fd = fs.openSync(file, st ? fs.constants.O_RDWR | fs.constants.O_APPEND | (fs.constants.O_NOFOLLOW ?? 0) : "ax");
    const opened = fs.fstatSync(fd);
    if (!opened.isFile() || opened.nlink !== 1 || (st && (opened.dev !== st.dev || opened.ino !== st.ino))) {
      outcome = fail("unsafe-path", `Cannot record: ${file} changed after inspection.`);
    } else {
      if (opened.size > 0) {
        const tail = Buffer.alloc(1);
        fs.readSync(fd, tail, 0, 1, opened.size - 1);
        const last = tail[0];
        if (last !== 10) fs.writeSync(fd, "\n"); // rule: separate-tail
      }
      let offset = 0;
      while (offset < buffer.length) offset += fs.writeSync(fd, buffer, offset, buffer.length - offset);
      outcome = { ok: true, id };
    }
  } finally {
    if (fd !== undefined) { try { fs.closeSync(fd); } catch (error) { closeError = error; } }
  }
  return closeError ? fail("io-error", `The event was written but ${file} could not be closed: ${closeError.message}`) : outcome;
}

export function appendEvent(projectDir, event, options) {
  let result;
  try {
    const { component, kind, eventVersion = 1, data } = event ?? {};
    const { lockWaitMs = 2000, onContended } = options ?? {};
    const schema = typeof component === "string" && typeof kind === "string" ? schemaFor(component, kind, eventVersion) : undefined;
    if (!Number.isInteger(eventVersion) || eventVersion < 1 || !schemaOk(schema) || !payloadOk(schema, data)) {
      return fail("invalid-event", "The event is not one this version of DevGenie can record.");
    }
    const envelope = {
      v: 1,
      id: crypto.randomUUID(), // rule: unique-id
      ts: new Date().toISOString(),
      component,
      kind,
      event_version: eventVersion,
      data,
    };
    const line = JSON.stringify(envelope) + "\n";
    const size = Buffer.byteLength(line); // rule: cap-bytes
    if (size > MAX_BYTES) return fail("too-large", "The event is larger than the 8 KiB limit."); // rule: cap-enforced
    const dir = path.join(projectDir, ".devgenie");
    const refused = prepareDirectory(dir);
    if (refused) return refused;
    const lockPath = path.join(dir, "events.lock");
    const held = acquire(lockPath, lockWaitMs, onContended); // rule: take-lock
    if (!held.ok) return held;
    try {
      result = writeLocked(dir, Buffer.from(line, "utf8"), envelope.id);
      /* rule: legacy-untouched */
    } finally {
      const released = release(held, lockPath); // rule: release-lock
      if (released) result = released;
    }
    return result;
  } catch (error) {
    return { ok: false, code: "io-error", message: `Could not record the event: ${error.message}` }; // rule: never-throw
  }
}

// Observational only: preserve the mutation's result even when recording fails.
export function recordOwnershipEvent(projectDir, kind, practice) {
  let result;
  try { result = appendEvent(projectDir, { component: "ownership", kind, eventVersion: 1, data: { practice } }); }
  catch (error) { result = fail("io-error", String(error?.message ?? error)); } // rule: ownership-catch-throw
  if (!result.ok) { // rule: ownership-recording-failed
    try {
      const cause = String(result.message).replace(/[\r\n\t]/g, " ");
      console.error(`DevGenie could not record the ownership event: ${cause}`); // rule: ownership-failure-visible
    } catch { /* A diagnostic must not change the operation's outcome. */ }
  }
  return result;
}

function parseEvent(line) {
  if (Buffer.byteLength(line) + 1 > MAX_BYTES) return BAD;
  let o;
  try { o = JSON.parse(line); } catch { return BAD; }
  if (!plain(o) || !sameKeys(o, ENVELOPE) || typeof o.v !== "number" || typeof o.id !== "string" || typeof o.ts !== "string"
    || typeof o.component !== "string" || typeof o.kind !== "string" || !Number.isInteger(o.event_version) || o.event_version < 1 || !plain(o.data)) return BAD;
  if (o.v !== 1) return UNSUPPORTED;
  const schema = schemaFor(o.component, o.kind, o.event_version);
  if (!schemaOk(schema)) return UNSUPPORTED;
  if (!payloadOk(schema, o.data)) return BAD;
  return { source: "events.jsonl", v: o.v, id: o.id, ts: o.ts, component: o.component, kind: o.kind, event_version: o.event_version, data: o.data };
}
function legacyParser(entry) {
  return (line) => {
    if (Buffer.byteLength(line) + 1 > MAX_BYTES) return BAD;
    let o;
    try { o = JSON.parse(line); } catch { return BAD; }
    if (!plain(o) || !sameKeys(o, entry.keys) || !entry.valid(o)) return BAD;
    return { source: entry.file, ts: o[entry.tsKey ?? "ts"], component: entry.component, kind: entry.kind, data: entry.toData(o) };
  };
}
function scan(dir, dirReason, name, parseLine) {
  const health = { state: "ok", malformed: 0, unsupported: 0, incompleteTail: false };
  const out = [];
  const file = path.join(dir, name);
  const bad = () => { health.malformed += 1; }; // rule: count-malformed
  const unreadable = (reason) => { health.state = "unreadable"; health.reason = reason; return { health, out }; };
  if (dirReason) return unreadable(`${dir} ${dirReason}.`);
  const st = lstatOrNull(file);
  if (!st) { health.state = "missing"; return { health, out }; }
  const reason = unsafe(st, false);
  if (reason) return unreadable(`${file} ${reason}.`);
  let text;
  const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
  try {
    const opened = fs.fstatSync(fd);
    if (!opened.isFile() || opened.nlink !== 1 || opened.dev !== st.dev || opened.ino !== st.ino) return unreadable(`${file} changed while it was being read.`);
    const buffer = Buffer.alloc(opened.size);
    let got = 0;
    while (got < buffer.length) {
      const n = fs.readSync(fd, buffer, got, buffer.length - got, got);
      if (n === 0) break;
      got += n;
    }
    text = buffer.subarray(0, got).toString("utf8");
  } finally { fs.closeSync(fd); }
  const lastNl = text.lastIndexOf("\n");
  const complete = text.slice(0, lastNl + 1); // rule: complete-lines-only
  health.incompleteTail = text.length > lastNl + 1;
  const lines = complete === "" ? [] : complete.split("\n"); // an empty complete prefix (no file bytes, or only an unfinished line) holds no line
  if (complete.endsWith("\n")) lines.pop();
  for (const line of lines) {
    const parsed = parseLine(line);
    if (parsed === BAD) bad();
    else if (parsed === UNSUPPORTED) health.unsupported += 1;
    else out.push(parsed);
  }
  return { health, out };
}

export function readEvents(projectDir) {
  try {
    const dir = path.join(projectDir, ".devgenie");
    const st = lstatOrNull(dir);
    const dirReason = st ? unsafe(st, true) : null;
    function readSource(name, parseLine) {
      try {
        return scan(dir, dirReason, name, parseLine);
      } catch (error) {
        return { health: { state: "unreadable", reason: `${path.join(dir, name)} could not be read: ${error.message}.`, malformed: 0, unsupported: 0, incompleteTail: false }, out: [] };
      }
    }
    const rows = [];
    const health = {};
    const legacyRows = [];
    for (const entry of LEGACY) {
      const r = readSource(entry.file, legacyParser(entry)); // rule: legacy-source-read
      health[entry.file] = r.health;
      legacyRows.push(...r.out);
    }
    const stream = readSource("events.jsonl", parseEvent); // rule: stream-source-read
    health["events.jsonl"] = stream.health;
    rows.push(...legacyRows); // rule: legacy-once
    rows.push(...stream.out);
    return { rows, health };
  } catch (error) {
    return { rows: [], health: { "events.jsonl": { state: "unreadable", reason: `Could not read the records: ${error.message}`, malformed: 0, unsupported: 0, incompleteTail: false } } };
  }
}

// ── The token ledger (CR-230 slice 1) ────────────────────────────────────────────────────────────────────────────────────────
// metrics/token-ledger.jsonl is the task practice's ledger (record-tokens.sh): one row per finished session, cumulative for a
// resumed session. It is read here, never written, repaired or truncated, and it is not an event source (no envelope, no KINDS).
// readTokenLedger(projectDir) returns { rows, health } and never throws. A row is an explicit projection; a line that is not a
// well-formed row counts as malformed; an unfinished last line is withheld, as for every other source.
const COUNTERS = ["input", "output", "cache_creation", "cache_read"];
const isCount = (n) => Number.isSafeInteger(n) && n >= 0;
const pick = (o, keys) => Object.fromEntries(keys.map((k) => [k, o[k]]));
const strOr = (v) => typeof v === "string" ? v : "";
function parseLedgerLine(line) {
  let o;
  try { o = JSON.parse(line); } catch { return BAD; }
  if (!plain(o) || typeof o.ts !== "string" || !Number.isFinite(Date.parse(o.ts)) || typeof o.session !== "string" || typeof o.task !== "string") return BAD;
  if (!plain(o.tokens) || ![...COUNTERS, "total_billed"].every((k) => isCount(o.tokens[k]))) return BAD;
  if (!plain(o.by_model) || !Object.values(o.by_model).every((m) => plain(m) && COUNTERS.every((k) => isCount(m[k])))) return BAD;
  return {
    source: "token-ledger.jsonl", ts: o.ts, session: o.session, task: o.task, project: strOr(o.project), user_email: strOr(o.user_email), hostname: strOr(o.hostname),
    tokens: pick(o.tokens, [...COUNTERS, "total_billed"]), by_model: Object.fromEntries(Object.entries(o.by_model).map(([model, m]) => [model, pick(m, COUNTERS)])),
  };
}
export function readTokenLedger(projectDir) {
  try {
    const dir = path.join(projectDir, "metrics");
    const st = lstatOrNull(dir);
    const r = scan(dir, st ? unsafe(st, true) : null, "token-ledger.jsonl", parseLedgerLine); // rule: ledger-source-read
    return { rows: r.out, health: r.health };
  } catch (error) {
    return { rows: [], health: { state: "unreadable", reason: `The token ledger could not be read: ${error.message}.`, malformed: 0, unsupported: 0, incompleteTail: false } };
  }
}

// ── The intake readiness report (CR-268) ─────────────────────────────────────────────────────────────────────────────────────
// .devgenie/intake.json is intake's marker (write-intake-marker.sh: the s_intake decision verbatim plus "gate"). Its unsigned
// readiness report and for_your_admin checklist are read here, never written. readReadiness(projectDir) returns
// { report, health } and never throws: report is null unless health.state is "ok"; state is missing (no intake recorded),
// none (intake recorded without a readiness report: a software build, or a server before contract v1.55), ok, malformed or
// unreadable. Every field is an explicit projection; one field of the wrong shape, or a missing for_your_admin beside a
// report, makes the whole report malformed; a file-system failure is unreadable, bad JSON malformed.
const str = (v) => typeof v === "string" && v.length <= 2000;
const strList = (v) => Array.isArray(v) && v.length <= 100 && v.every(str);
const listOf = (v, ok) => Array.isArray(v) && v.length <= 100 && v.every((x) => plain(x) && ok(x));
const hitOk = (x) => ["key", "decision", "stage", "problem"].every((k) => str(x[k])) && (str(x.value) || strList(x.value));
const controlOk = (x) => ["platform", "decision", "control", "switch_on"].every((k) => str(x[k])) && (x.build_in === undefined || str(x.build_in));
const MARKER_MAX = 1024 * 1024;
const adminOk = (x) => ["platform", "decision", "do"].every((k) => str(x[k]));
export function readReadiness(projectDir) {
  const result = (state, reason, report = null) => ({ report, health: { state, reason } });
  try {
    const dir = path.join(projectDir, ".devgenie"), file = path.join(dir, "intake.json");
    const dst = lstatOrNull(dir);
    const dirReason = dst ? unsafe(dst, true) : null;
    if (dirReason) return result("unreadable", `${dir} ${dirReason}.`);
    const st = dst ? lstatOrNull(file) : null;
    if (!st) return result("missing", "No intake has been recorded in this project.");
    const reason = unsafe(st, false);
    if (reason) return result("unreadable", `${file} ${reason}.`);
    if (st.size > MARKER_MAX) return result("malformed", `${file} is larger than ${MARKER_MAX} bytes.`);
    let text, o;
    try { text = fs.readFileSync(file, "utf8"); } catch (error) { return result("unreadable", `${file} could not be read: ${error.message}.`); }
    try { o = JSON.parse(text); } catch { return result("malformed", `${file} is not valid JSON.`); }
    if (!plain(o) || o.gate !== "intake") return result("malformed", `${file} is not an intake marker.`);
    const r = o.readiness;
    if (r === undefined || r === null) return result("none", "The recorded intake carries no readiness report: intake returns one for an agent build once every question is answered.");
    const da = plain(r) ? r.decisions_avoided : undefined;
    // The checklist beside the report must be stated: an array, or null for an admin. A missing one is not read as "admin".
    const admin = o.for_your_admin;
    if (!plain(r) || !listOf(r.hit_later, hitOk) || !listOf(r.platform_controls, controlOk) || !plain(da) || !strList(da.decisions)
      || da.count !== da.decisions.length || (admin !== null && !listOf(admin, adminOk))) return result("malformed", `${file} holds a readiness report of the wrong shape.`);
    return result("ok", "The readiness report of the recorded intake was read.", {
      verdict: str(o.verdict) ? o.verdict : "",
      decided_at: plain(o.receipt) && str(o.receipt.decided_at) ? o.receipt.decided_at : "",
      hit_later: r.hit_later.map((x) => pick(x, ["key", "value", "decision", "stage", "problem"])),
      for_your_admin: admin === null ? null : admin.map((x) => pick(x, ["platform", "decision", "do"])),
      platform_controls: r.platform_controls.map((x) => ({ ...pick(x, ["platform", "decision", "control", "switch_on"]), ...(x.build_in === undefined ? {} : { build_in: x.build_in }) })),
      decisions_avoided: { count: da.count, decisions: [...da.decisions] },
    });
  } catch (error) { return result("unreadable", `The intake record could not be read: ${error.message}.`); }
}

// ── The project's records (CR-230: the records board and the change-admission view) ────────────────────────────────────────
// docs/records/*.md are the project's change, bug and owner-decision records (the raise and hitl kits). They are read here, never
// written. readRecordFiles(projectDir) is async (it may load the records kit) and never rejects; it returns { rows, health }. Each row
// is a projection of the front matter: { file, type, id, title, status, raised, description, severity, resolution, question,
// recommendation, problems }, each field the recorded string or "". The front matter is read the way the commit admission check
// reads it (cac-check.mjs), so a record that check cannot read is one the board says it cannot read.
// problems comes from the project's own records kit when it is installed (.devgenie/kit/raise/records.mjs, else the hitl kit's copy,
// a regular file): its readRecords(dir) is the full check `records.mjs check` runs; it writes nothing. It reads every record file
// itself, so it is used only when no record file was skipped. Without a loadable kit,
// problems is a light check instead (unreadable front matter, an unknown type, an id that does not match the file, a status outside
// its kind's list, a shared id) and health.check says "light".
// Health: missing (no docs/records folder), unreadable (the folder is a link, not a folder, or could not be listed), or ok, with
// skipped counting record files that are links, not regular files or could not be read (a skipped file is never shown as a record),
// check "kit" or "light", and kitReason saying why the kit's check was not used.
const RECORD_STATUS = { change: ["open", "accepted", "parked", "closed"], bug: ["open", "fixed", "closed"], hitl: ["open", "resolved", "withdrawn"] };
const RECORD_FIELDS = ["type", "id", "title", "status", "raised", "description", "severity", "resolution", "question", "recommendation"];
// null when the block is absent, unclosed, or has a line that is not `name: value`, a repeated name or an unbalanced quote.
function frontMatter(text) {
  const all = text.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").split("\n");
  const close = all.indexOf("---", 1);
  if (all[0] !== "---" || close < 0) return null;
  const out = {};
  for (const raw of all.slice(1, close)) {
    if (raw.trim() === "" || raw.trimStart().startsWith("#")) continue;
    const hit = raw.match(/^([a-z][a-z0-9_-]*):\s*(.*)$/);
    if (hit === null || Object.hasOwn(out, hit[1])) return null;
    let v = hit[2].trim();
    const opens = v.startsWith('"') || v.startsWith("'"), closes = v.endsWith('"') || v.endsWith("'");
    if (opens || closes) {
      if (!(v.length >= 2 && opens && v[0] === v[v.length - 1])) return null; // a quoted value needs the same quote at both ends
      v = v.slice(1, -1);
    }
    out[hit[1]] = v;
  }
  return out;
}
function recordRow(file, text) {
  const f = frontMatter(text);
  const row = { file, ...Object.fromEntries(RECORD_FIELDS.map((k) => [k, typeof f?.[k] === "string" ? f[k] : ""])), problems: [] };
  if (!f) { row.problems.push("its front matter could not be read"); return row; }
  if (!Object.hasOwn(RECORD_STATUS, row.type)) row.problems.push(row.type ? `the type '${row.type}' is not change, bug or hitl` : "it has no type");
  else {
    if (!new RegExp(`^${row.type}-\\d{3,}$`).test(row.id) || file !== `${row.id}.md`) row.problems.push("its id does not match its file name"); // rule: record-id-matches-file
    if (!RECORD_STATUS[row.type].includes(row.status)) row.problems.push(row.status ? `the status '${row.status}' is not one a ${row.type} can have` : "it has no status");
  }
  return row;
}
const RECORDS_KITS = [".devgenie/kit/raise/records.mjs", ".devgenie/kit/hitl/records.mjs"];
// file -> the kit's problem sentences, or { reason } when no kit check could be used.
async function kitProblems(projectDir, dir) {
  const kit = RECORDS_KITS.filter((rel) => !linkedAncestor(projectDir, rel)).map((rel) => path.join(projectDir, rel)).find((p) => { const st = lstatOrNull(p); return st && !unsafe(st, false); }); // rule: kit-no-linked-ancestors
  if (!kit) return { reason: "the records kit is not installed in this project" };
  try {
    const m = await import(pathToFileURL(kit).href);
    if (typeof m.readRecords !== "function") return { reason: "the installed records kit has no readRecords" };
    const list = m.readRecords(dir);
    return new Map(list.map((r) => [r.file, Array.isArray(r.problems) ? r.problems.map(String) : []])); // rule: records-kit-problems
  } catch (error) { return { reason: `the records kit's check failed: ${String(error?.message ?? error)}` }; }
}
export async function readRecordFiles(projectDir) {
  const health = { state: "ok", skipped: 0, check: "light" };
  try {
    const dir = path.join(projectDir, "docs", "records");
    const above = linkedAncestor(projectDir, "docs/records"); // a linked docs folder could be anywhere: never read through it
    if (above) return { rows: [], health: { state: "unreadable", skipped: 0, check: "light", reason: `${above}.` } }; // rule: records-no-linked-ancestors
    const st = lstatOrNull(dir);
    if (!st) return { rows: [], health: { state: "missing", skipped: 0, check: "light" } };
    const reason = unsafe(st, true);
    if (reason) return { rows: [], health: { state: "unreadable", skipped: 0, check: "light", reason: `${dir} ${reason}.` } };
    const rows = [];
    for (const file of fs.readdirSync(dir).filter((n) => n.endsWith(".md") && n !== "INDEX.md" && !n.startsWith("_")).sort()) {
      const p = path.join(dir, file);
      try {
        const fst = lstatOrNull(p);
        if (!fst || unsafe(fst, false)) { health.skipped += 1; continue; } // rule: record-file-safety
        rows.push(recordRow(file, fs.readFileSync(p, "utf8")));
      } catch { health.skipped += 1; }
    }
    const byId = new Map();
    for (const r of rows) if (r.id) byId.set(r.id, (byId.get(r.id) ?? 0) + 1);
    for (const r of rows) if (r.id && byId.get(r.id) > 1) r.problems.push(`another record also has the id '${r.id}'`);
    // The kit's readRecords lists and reads every record file itself, without these safety checks, so it runs only when no file was skipped.
    const full = !rows.length ? { reason: "there are no records to check" }
      : health.skipped ? { reason: "a record file was skipped, so the records kit's check, which reads every file, was not run" } // rule: kit-only-when-safe
        : await kitProblems(projectDir, dir);
    if (full instanceof Map) {
      health.check = "kit";
      for (const r of rows) r.problems = full.get(r.file) ?? ["the records kit did not check this file"];
    } else health.kitReason = full.reason;
    return { rows, health };
  } catch (error) {
    return { rows: [], health: { state: "unreadable", skipped: 0, check: "light", reason: `The records could not be read: ${error.message}.` } };
  }
}

// ── What is installed and wired (CR-230: the features panel) ───────────────────────────────────────────────────────────────
// probeFiles(projectDir, rels) returns { rel: "present" | "absent" | "unsafe" | "unreadable" } and never throws: present means a regular,
// unlinked file under folders that are not links (a linked folder on the way makes it unsafe). Nothing is opened or read. readProjectSettings(projectDir) reads .claude/settings.json and .claude/settings.local.json
// (the project's own settings, never the user's; a linked .claude folder is refused) and returns { commands, statusLine, health }: commands is every hook entry's command
// and arguments joined by spaces, statusLine the status line command or null, and health per file { state: missing | ok | malformed
// | unreadable, reason? }. Nothing is written.
// The folders between the project and rel (".claude", ".claude/hooks"): the first that is a link or not a folder, as a reason; else null.
// Absent folders are not a reason (the path is then simply absent).
function linkedAncestor(projectDir, rel) {
  const parts = rel.split("/").slice(0, -1);
  for (let i = 1; i <= parts.length; i++) {
    const dir = path.join(projectDir, ...parts.slice(0, i)), st = lstatOrNull(dir);
    if (!st) return null;
    const reason = unsafe(st, true);
    if (reason) return `${dir} ${reason}`; // rule: no-linked-ancestors
  }
  return null;
}
export function probeFiles(projectDir, rels) {
  const out = {};
  for (const rel of rels) {
    try {
      if (linkedAncestor(projectDir, rel)) { out[rel] = "unsafe"; continue; }
      const st = lstatOrNull(path.join(projectDir, rel));
      out[rel] = !st ? "absent" : unsafe(st, false) ? "unsafe" : "present"; // rule: probe-regular-files
    } catch { out[rel] = "unreadable"; }
  }
  return out;
}
export function readProjectSettings(projectDir) {
  const commands = [], health = {};
  let statusLine = null;
  for (const name of ["settings.json", "settings.local.json"]) {
    const file = path.join(projectDir, ".claude", name);
    try {
      const above = linkedAncestor(projectDir, `.claude/${name}`); // a linked .claude could be the user's own folder: never read through it
      if (above) { health[name] = { state: "unreadable", reason: `${above}.` }; continue; }
      const st = lstatOrNull(file);
      if (!st) { health[name] = { state: "missing" }; continue; }
      const reason = unsafe(st, false);
      if (reason) { health[name] = { state: "unreadable", reason: `${file} ${reason}.` }; continue; }
      let o;
      try { o = JSON.parse(fs.readFileSync(file, "utf8")); } catch (error) {
        health[name] = error instanceof SyntaxError ? { state: "malformed", reason: `${file} is not valid JSON.` } : { state: "unreadable", reason: `${file} could not be read: ${error.message}.` };
        continue;
      }
      if (!plain(o) || (o.hooks !== undefined && !plain(o.hooks))) { health[name] = { state: "malformed", reason: `${file} is not a settings object.` }; continue; }
      for (const groups of Object.values(o.hooks ?? {})) {
        for (const g of Array.isArray(groups) ? groups : []) {
          for (const h of Array.isArray(g?.hooks) ? g.hooks : []) {
            if (plain(h) && typeof h.command === "string") commands.push([h.command, ...(Array.isArray(h.args) ? h.args.map(String) : [])].join(" "));
          }
        }
      }
      if (plain(o.statusLine) && typeof o.statusLine.command === "string") statusLine = o.statusLine.command;
      health[name] = { state: "ok" };
    } catch (error) { health[name] = { state: "unreadable", reason: `${file} could not be read: ${error.message}.` }; }
  }
  return { commands, statusLine, health };
}

// readSwitchConfigs(projectDir, rels) reads each named project config (".devgenie/cac.json", ".devgenie/test-gate.json") for its
// "enforce" switch and returns { rel: { state: missing | ok | malformed | unreadable, enforce?, reason? } }; never through a link
// or a linked folder, never written, never throws.
export function readSwitchConfigs(projectDir, rels) {
  const out = {};
  for (const rel of rels) {
    const file = path.join(projectDir, rel);
    try {
      const above = linkedAncestor(projectDir, rel);
      if (above) { out[rel] = { state: "unreadable", reason: `${above}.` }; continue; }
      const st = lstatOrNull(file);
      if (!st) { out[rel] = { state: "missing" }; continue; }
      const reason = unsafe(st, false);
      if (reason) { out[rel] = { state: "unreadable", reason: `${file} ${reason}.` }; continue; } // rule: switch-config-safety
      let o;
      try { o = JSON.parse(fs.readFileSync(file, "utf8")); } catch (error) { out[rel] = error instanceof SyntaxError ? { state: "malformed", reason: `${file} is not valid JSON.` } : { state: "unreadable", reason: `${file} could not be read: ${error.message}.` }; continue; }
      out[rel] = plain(o) ? { state: "ok", enforce: o.enforce } : { state: "malformed", reason: `${file} is not a settings object.` };
    } catch (error) { out[rel] = { state: "unreadable", reason: `${file} could not be read: ${error.message}.` }; }
  }
  return out;
}

// ── The intake report (CR-230: the intake report panel) ──────────────────────────────────────────────────────────────────
// docs/inputs/intake-report.json is written by intake's served writer (write-intake-marker.sh) from the signed decision. It is read
// here, never written. readIntakeReport(projectDir) returns { report, health } and never throws: health.state is missing, ok,
// malformed, unsupported (another schema) or unreadable (a link, a linked folder on the way, or a read failure), with a reason.
// report is a projection: { schema, verdict, starting_type, depth, decided_at, card: [{ key, status, answer, other_used }],
// open_for_foundation: [key], gaps: [{ element, rating, load_bearing, refused }] }; an answer is its values joined, or its
// choices as "<force> <value>", or "".
const INTAKE_SCHEMAS = ["intake-report/v2", "intake-report/v3"];
const textOf = (v) => typeof v === "string" ? v : "";
function cardAnswer(a) {
  if (Array.isArray(a?.values)) return a.values.map(String).join(", ");
  if (Array.isArray(a?.choices)) return a.choices.map((c) => `${textOf(c?.force).replace(/_/g, " ")} ${textOf(c?.value)}`.trim()).join("; ");
  return "";
}
export function readIntakeReport(projectDir) {
  const rel = "docs/inputs/intake-report.json", file = path.join(projectDir, rel);
  try {
    const above = linkedAncestor(projectDir, rel);
    if (above) return { report: null, health: { state: "unreadable", reason: `${above}.` } };
    const st = lstatOrNull(file);
    if (!st) return { report: null, health: { state: "missing" } };
    const reason = unsafe(st, false);
    if (reason) return { report: null, health: { state: "unreadable", reason: `${file} ${reason}.` } };
    let o;
    try { o = JSON.parse(fs.readFileSync(file, "utf8")); } catch (error) {
      return { report: null, health: error instanceof SyntaxError ? { state: "malformed", reason: `${file} is not valid JSON.` } : { state: "unreadable", reason: `${file} could not be read: ${error.message}.` } };
    }
    if (!plain(o)) return { report: null, health: { state: "malformed", reason: `${file} is not a report object.` } };
    if (!INTAKE_SCHEMAS.includes(o.schema)) return { report: null, health: { state: "unsupported", reason: `${file} has schema ${JSON.stringify(o.schema ?? null)}, not one this dashboard reads.` } }; // rule: intake-schema
    if (!plain(o.card)) return { report: null, health: { state: "malformed", reason: `${file} has no solution card.` } };
    const report = {
      schema: o.schema, verdict: textOf(o.verdict), starting_type: textOf(o.starting_type), depth: textOf(o.depth), decided_at: textOf(o.decided_at),
      card: Object.entries(o.card).map(([key, a]) => ({ key, status: textOf(a?.status), answer: cardAnswer(a), other_used: a?.other_used === true })),
      open_for_foundation: Array.isArray(o.open_for_foundation) ? o.open_for_foundation.map(String) : [],
      gaps: Array.isArray(o.gaps) ? o.gaps.filter(plain).map((g) => ({ element: textOf(g.element), rating: textOf(g.rating), load_bearing: g.load_bearing === true, refused: g.refused === true })) : [],
    };
    return { report, health: { state: "ok" } };
  } catch (error) { return { report: null, health: { state: "unreadable", reason: `${file} could not be read: ${error.message}.` } }; }
}

// ── The ownership record (CR-237 slice 5) ────────────────────────────────────────────────────────────────────────────────────
// .devgenie/ownership.json is a current-state snapshot of what DevGenie installed: { v: 1, practices: { <practice>: <that practice's install record> } }.
// It is kept apart from the event stream on purpose: the stream is lossy (ADR-0009), so it is never the authority for what uninstall may remove.
// Each function returns a result and never throws. There is no lock: two installers writing at once can lose one entry (a stated limit).
export const OWNERSHIP_FILE = ".devgenie/ownership.json";
const ownershipPaths = (projectDir) => ({ dir: path.join(projectDir, ".devgenie"), file: path.join(projectDir, ".devgenie", "ownership.json") });

/** { ok: true, practices } (empty when absent), or { ok: false, code, message }.
 * Every result includes health: { state, reason }; state is missing, ok, malformed, unsupported-version or unreadable.
 * Snapshot health has no JSONL tail semantics. Reads never write; existing caller fields and failure codes are retained. */
export function readOwnership(projectDir) {
  const unreadable = (code, message) => ({ ...fail(code, message), health: { state: "unreadable", reason: message } }); // rule: ownership-health-unreadable
  const malformed = (message) => ({ ...fail("malformed", message), health: { state: "malformed", reason: message } });
  try {
    const { dir, file } = ownershipPaths(projectDir);
    const dst = lstatOrNull(dir);
    const dirReason = dst ? unsafe(dst, true) : null;
    if (dirReason) return unreadable("unsafe-path", `${dir} ${dirReason}`);
    const st = dst ? lstatOrNull(file) : null;
    if (!st) return { ok: true, practices: {}, health: { state: "missing", reason: "No ownership snapshot has been recorded." } }; // rule: ownership-health-missing
    const reason = unsafe(st, false);
    if (reason) return unreadable("unsafe-path", `${file} ${reason}`);
    let text;
    // A read failure keeps the caller fields it always had (malformed, the JSON message); only health names it unreadable.
    try { text = fs.readFileSync(file, "utf8"); } catch (error) { return { ...unreadable("io-error", `Could not read the ownership record: ${error.message}`), ...fail("malformed", `${file} is not valid JSON`) }; }
    let o;
    try { o = JSON.parse(text); } catch { return malformed(`${file} is not valid JSON`); }
    if (plain(o) && Number.isInteger(o.v) && o.v > 0 && o.v !== 1) return { ...fail("malformed", `${file} is not a version 1 ownership record`), health: { state: "unsupported-version", reason: `Ownership snapshot version ${o.v} is not supported.` } }; // rule: ownership-health-unsupported-version
    if (!plain(o) || o.v !== 1 || !plain(o.practices) || !Object.values(o.practices).every(plain)) return malformed(`${file} is not a version 1 ownership record`);
    return { ok: true, practices: o.practices, health: { state: "ok", reason: "A valid version 1 ownership snapshot was read." } };
  } catch (error) { return unreadable("io-error", `Could not read the ownership record: ${error.message}`); }
}

/** null when writeOwnership could succeed now, else { message }. Probes with a scratch file that it removes; a folder it had to create is removed again. */
export function ownershipWritable(projectDir) {
  const { dir } = ownershipPaths(projectDir);
  const probe = path.join(dir, `ownership.json.tmp-${process.pid}-probe`);
  let made = false;
  let probed = false;
  try {
    const read = readOwnership(projectDir);
    if (!read.ok) return { message: read.message };
    if (!lstatOrNull(dir)) { fs.mkdirSync(dir); made = true; }
    fs.writeFileSync(probe, "", { flag: "wx" });
    probed = true;
    return null;
  } catch (error) { return { message: `${error.message}` }; } // rule: probe-before-write
  finally {
    try { if (probed) fs.rmSync(probe, { force: true }); } catch { /* best effort */ }
    try { if (made) fs.rmdirSync(dir); } catch { /* a leftover folder is harmless */ }
  }
}

function saveOwnership(projectDir, practices) {
  const { dir, file } = ownershipPaths(projectDir);
  const tmp = `${file}.tmp-${process.pid}`;
  let staged = false;
  try {
    if (Object.keys(practices).length === 0) { fs.rmSync(file, { force: true }); return { ok: true }; }
    const refused = prepareDirectory(dir);
    if (refused) return refused;
    fs.writeFileSync(tmp, JSON.stringify({ v: 1, practices }, null, 2) + "\n", { flag: "wx" });
    staged = true;
    fs.renameSync(tmp, file);
    return { ok: true };
  } catch (error) {
    try { if (staged) fs.rmSync(tmp, { force: true }); // rule: owned-staging-cleanup
    } catch { /* nothing more to do */ }
    return fail("io-error", `Could not write the ownership record: ${error.message}`);
  }
}

/** Sets one practice's entry (the whole file is rewritten through a scratch file and a rename). { ok: true } or { ok: false, message }. */
export function writeOwnership(projectDir, practice, record) {
  const read = readOwnership(projectDir);
  if (!read.ok) return read;
  if (typeof practice !== "string" || !plain(record)) return fail("invalid-event", "An ownership entry needs a practice name and an object.");
  const saved = saveOwnership(projectDir, { ...read.practices, [practice]: record });
  if (saved.ok) recordOwnershipEvent(projectDir, "install", practice); // rule: ownership-install-after-save
  return saved;
}

/** Deletes one practice's entry, and the file when none is left. A missing entry is { ok: true }. */
export function removeOwnership(projectDir, practice) {
  const read = readOwnership(projectDir);
  if (!read.ok) return read;
  if (!Object.hasOwn(read.practices, practice)) return { ok: true };
  const { [practice]: _gone, ...rest } = read.practices;
  const saved = saveOwnership(projectDir, rest);
  if (saved.ok) recordOwnershipEvent(projectDir, "remove", practice); // rule: ownership-remove-after-save
  return saved;
}
