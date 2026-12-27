#!/usr/bin/env node
// Local presentation of the shared readers' observations. No records are written.
import fs from "node:fs";
import path from "node:path";

// A colon before "//" is escaped too, so a recorded string that spells a URL renders the same but leaves no http/https reference in the page.
const escape = (value) => String(value).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]).replace(/:(?=\/\/)/g, "&#58;");
const fileCount = (files) => Array.isArray(files) ? files.length : files && typeof files === "object" ? Object.keys(files).length : "unavailable";
const healthy = (h) => h.state === "ok" && !h.malformed && !h.unsupported && !h.incompleteTail;
// A source never written (a practice not installed, or nothing recorded yet) is absent, not a fault.
const fault = (h) => h.state !== "missing" && !healthy(h);
const warning = "Source incomplete/unavailable";
const cells = (values) => values.map((v) => `<td>${escape(v)}</td>`).join("");

// ── Usage and sessions (CR-230 slice 1) ──
// A ledger row joins the session event with the same session id; an empty or "unknown" id joins nothing. Ledger rows are
// cumulative snapshots: per session, in time order, each row credits only the increase over the highest count so far.
const joinable = (id) => typeof id === "string" && id !== "" && id !== "unknown";
const add = (map, key, n) => map.set(key, (map.get(key) ?? 0) + n);
const COUNTERS = ["input", "output", "cache_creation", "cache_read"];
const listOf = (map) => [...map].map(([k, n]) => `${k}: ${n}`).join("; ");
const duration = (s) => { const n = Math.round(s); return `${Math.floor(n / 60)}m ${n % 60}s`; };
function usage(events, ledger) {
  const sessions = new Map(), byTask = new Map(), byModel = new Map();
  const entry = (key, id) => {
    if (!sessions.has(key)) sessions.set(key, { id, joinable: key.startsWith("s:"), timing: null, rows: [], tasks: new Map(), models: new Map(), tokens: null, inconsistent: false });
    return sessions.get(key);
  };
  for (const r of events.rows) {
    if (r.component !== "sessions" || r.kind !== "session" || !joinable(r.data.session)) continue;
    const s = entry("s:" + r.data.session, r.data.session);
    if (!s.timing || Date.parse(r.data.end) > Date.parse(s.timing.end)) s.timing = r.data;
  }
  const groups = new Map();
  ledger.rows.forEach((row, i) => {
    const key = joinable(row.session) ? "s:" + row.session : "u:" + i; // rule: ledger-join-key
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ row, i });
  });
  for (const [key, list] of groups) {
    const s = entry(key, list[0].row.session);
    list.sort((a, b) => (Date.parse(a.row.ts) - Date.parse(b.row.ts)) || a.i - b.i);
    let high = 0;
    const tokenHigh = {}, modelHigh = new Map(); // the highest value seen so far of each counter, never lowered
    for (const { row } of list) {
      const total = row.tokens.total_billed;
      const delta = Math.max(0, total - high); // rule: ledger-increments
      // Any counter lower than its highest so far, or a model seen before and missing now, is a conflicting snapshot.
      if (total < high || COUNTERS.some((k) => row.tokens[k] < (tokenHigh[k] ?? 0))) s.inconsistent = true;
      if ([...modelHigh.keys()].some((model) => !Object.hasOwn(row.by_model, model))) s.inconsistent = true;
      high = Math.max(high, total);
      for (const k of COUNTERS) tokenHigh[k] = Math.max(tokenHigh[k] ?? 0, row.tokens[k]);
      add(s.tasks, row.task, delta); add(byTask, row.task, delta);
      for (const [model, c] of Object.entries(row.by_model)) {
        const before = modelHigh.get(model) ?? {};
        let gain = 0;
        for (const k of COUNTERS) {
          if (c[k] < (before[k] ?? 0)) s.inconsistent = true;
          gain += Math.max(0, c[k] - (before[k] ?? 0));
          before[k] = Math.max(before[k] ?? 0, c[k]);
        }
        modelHigh.set(model, before);
        add(s.models, model, gain); add(byModel, model, gain);
      }
      s.rows.push(row);
    }
    s.tokens = high;
  }
  const first = (s) => s.timing ? Date.parse(s.timing.start) : s.rows.length ? Date.parse(s.rows[0].ts) : Infinity;
  const ordered = [...sessions.values()].sort((a, b) => (first(a) - first(b)) || (a.timing ? 0 : 1) - (b.timing ? 0 : 1) || String(a.id).localeCompare(String(b.id)));
  return { sessions: ordered, byTask, byModel };
}
function ledgerHealthNotes(h) {
  if (h.state === "missing") return ["Token ledger missing; usage unavailable."];
  if (h.state !== "ok") return [`Token ledger unreadable; usage unavailable: ${h.reason || h.state}`];
  const out = [];
  if (h.malformed) out.push(`${h.malformed} malformed token row${h.malformed === 1 ? "" : "s"} skipped; totals are partial.`);
  if (h.incompleteTail) out.push("The last token row is unfinished and was withheld; totals are partial.");
  return out;
}
function usagePanel(events, ledger) {
  const u = usage(events, ledger), available = ledger.health.state === "ok";
  const ledgerNotes = ledgerHealthNotes(ledger.health); // rule: ledger-health-shown
  if (available && !ledger.rows.length && !ledgerNotes.length) ledgerNotes.push("No token rows recorded.");
  const h = ledger.health;
  const note = (s) => [!s.joinable && "session id not recorded; not joined", s.joinable && !s.rows.length && "no token rows", !s.timing && s.joinable && "no session record", s.inconsistent && "inconsistent snapshots; totals incomplete"].filter(Boolean).join("; ");
  const sessionRows = u.sessions.map((s) => `<tr>${cells([
    s.id, s.timing ? s.timing.start : "unavailable", s.timing ? duration(s.timing.duration_s) : "unavailable",
    s.rows.length ? listOf(s.tasks) : "unavailable", s.tokens === null ? "unavailable" : s.tokens, s.rows.length ? listOf(s.models) : "unavailable", note(s),
  ])}</tr>`).join("\n");
  const totals = (map, label) => available
    ? `<table><thead><tr><th>${label}</th><th>Tokens</th></tr></thead><tbody>${[...map].map(([k, n]) => `<tr>${cells([k, n])}</tr>`).join("\n")}</tbody></table>`
    : "<p>Usage unavailable.</p>";
  const tokenRows = u.sessions.flatMap((s) => s.rows.map((r) => `<tr>${cells([s.id, r.ts, r.task, r.tokens.total_billed, r.tokens.input, r.tokens.output, r.tokens.cache_creation, r.tokens.cache_read, r.user_email, r.hostname])}</tr>`)).join("\n");
  return `<h2>Usage and sessions</h2><p>Duration is elapsed transcript time. Tokens are token counts (input, output, cache creation and cache read), not money.</p>
<h3>Token ledger health</h3><table><thead><tr><th>Source</th><th>State</th><th>Malformed</th><th>Incomplete tail</th><th>Reason</th></tr></thead><tbody><tr>${cells(["token-ledger.jsonl", h.state, h.malformed, h.incompleteTail, h.reason ?? ""])}</tr></tbody></table>
${ledgerNotes.length ? `<ul>${ledgerNotes.map((n) => `<li>${escape(n)}</li>`).join("")}</ul>` : ""}
<h3>Sessions (${u.sessions.length})</h3><table><thead><tr><th>Session</th><th>Start</th><th>Duration</th><th>Tasks</th><th>Tokens</th><th>Models</th><th>Note</th></tr></thead><tbody>${sessionRows}</tbody></table>
<h3>Tokens by task</h3>${totals(u.byTask, "Task")}
<h3>Tokens by model</h3>${totals(u.byModel, "Model")}
<h3>Token rows</h3><p>Recorded user and host are identity proxies the ledger recorded, not a verified sign-in.</p>
<table><thead><tr><th>Session</th><th>Time</th><th>Task</th><th>Total</th><th>Input</th><th>Output</th><th>Cache creation</th><th>Cache read</th><th>Recorded user</th><th>Recorded host</th></tr></thead><tbody>${tokenRows}</tbody></table>`;
}

// ── The records board and the change-admission view (CR-230) ──
// Both read docs/records through readRecordFiles. A change admits code commits when its record is readable, its id matches its
// file and its status is open or accepted: the same test the commit admission check (cac-check.mjs) applies.
const KIND_LABELS = [["change", "Changes"], ["bug", "Bugs"], ["hitl", "Owner decisions (HITLs)"]];
const idNumber = (id) => Number(String(id).match(/-(\d+)$/)?.[1] ?? Infinity);
const byId = (a, b) => (idNumber(a.id) - idNumber(b.id)) || a.file.localeCompare(b.file);
// The id must be one a commit message can cite (change- and three or more digits), as the check's citation pattern requires.
const admits = (r) => r.type === "change" && /^change-\d{3,}$/.test(r.id) && r.file === `${r.id}.md` && ["open", "accepted"].includes(r.status); // rule: change-admits
function recordsHealthNotes(h) {
  if (h.state === "missing") return ["No records folder (docs/records): no change, bug or decision has been raised in this project, or the records kit is not installed."];
  if (h.state !== "ok") return [`The records could not be read; the board is unavailable: ${h.reason || h.state}`];
  const out = h.skipped ? [`${h.skipped} record file${h.skipped === 1 ? " was" : "s were"} skipped (a link, not a regular file, or unreadable); the board is incomplete.`] : [];
  if (h.check !== "kit" && h.kitReason !== "there are no records to check") out.push(`Problems are a light check only: ${h.kitReason || "the records kit's check was not used"}.`);
  return out;
}
const noteList = (list) => list.length ? `<ul>${list.map((n) => `<li>${escape(n)}</li>`).join("")}</ul>` : "";
const RECORD_DETAIL = ["type", "status", "raised", "description", "severity", "resolution", "question", "recommendation"];
function recordsPanel(records) {
  const notes = recordsHealthNotes(records.health); // rule: records-health-shown
  const kinds = KIND_LABELS.map(([kind, label]) => [label, records.rows.filter((r) => r.type === kind).sort(byId)]);
  const other = records.rows.filter((r) => !KIND_LABELS.some(([kind]) => kind === r.type));
  if (other.length) kinds.push(["Unrecognised records", other.sort(byId)]);
  const detail = (r) => `<details><summary>${escape(r.id || r.file)}: ${escape(r.title)}</summary><dl><dt>File</dt><dd>${escape("docs/records/" + r.file)}</dd>
${RECORD_DETAIL.filter((k) => r[k] !== "").map((k) => `<dt>${escape(k)}</dt><dd>${escape(r[k])}</dd>`).join("")}${r.problems.length ? `<dt>Problems</dt><dd>${escape(r.problems.join("; "))}</dd>` : ""}</dl></details>`;
  const table = ([label, rows]) => `<h3>${escape(label)} (${rows.length})</h3>${rows.length ? `<table><thead><tr><th>Id</th><th>Title</th><th>Status</th><th>Problems</th></tr></thead><tbody>${rows.map((r) => `<tr>${cells([r.id || r.file, r.title, r.status, r.problems.join("; ")])}</tr>`).join("\n")}</tbody></table>
${rows.map(detail).join("\n")}` : "<p>None recorded.</p>"}`;
  return `<h2>Records board</h2><p>The project's changes, bugs and owner decisions, read from docs/records. Problems come from the records kit's own check when it is installed.</p>
${noteList(notes)}${records.health.state === "ok" ? kinds.map(table).join("\n") : ""}`;
}
const REFUSAL_WORDS = { missing_citation: "no change was cited", missing_record: "the cited change has no record", not_admitted: "the cited change is not open or accepted", unsupported_form: "the commit command's form is not supported" };
function admissionPanel(records, events, ownership) {
  const refusals = events.rows.filter((r) => r.component === "change_admission" && r.kind === "refusal"); // rule: admission-refusals
  const incomplete = ["events.jsonl", "admissions.jsonl"].filter((name) => events.health[name] && events.health[name].state !== "missing" && !healthy(events.health[name]));
  const cited = new Map();
  for (const r of refusals) for (const id of new Set(String(r.data.cited_ids).split(" ").filter(Boolean))) cited.set(id, (cited.get(id) ?? 0) + 1);
  const changes = records.rows.filter((r) => r.type === "change").sort(byId);
  const installed = ownership.ok ? (Object.hasOwn(ownership.practices, "cac") ? "yes" : "not recorded") : "unavailable";
  const notes = [...recordsHealthNotes(records.health), ...incomplete.map((name) => `${name} is ${events.health[name].state === "ok" ? "incomplete" : events.health[name].state}; recorded refusals may be missing.`)];
  const changeRows = changes.map((r) => `<tr>${cells([r.id || r.file, r.title, r.status, admits(r) ? "yes" : "no", cited.get(r.id) ?? 0])}</tr>`).join("\n");
  const refusalRows = refusals.map((r) => `<tr>${cells([r.ts, REFUSAL_WORDS[r.data.reason] ?? r.data.reason, r.data.cited_ids || "none"])}</tr>`).join("\n");
  return `<h2>Change admission (Delivery Clipboard)</h2><p>A code commit is admitted when its message cites a change whose record is open or accepted. Only refusals are recorded: a commit with no refusal is not proof that it was checked or passed.</p>
<p>Admission check installed (from the ownership record): ${escape(installed)}</p>${noteList(notes)}
<h3>Changes and admission (${changes.length})</h3>${records.health.state !== "ok" ? "<p>Changes unavailable.</p>" : changes.length ? `<table><thead><tr><th>Change</th><th>Title</th><th>Status</th><th>Admits code commits now</th><th>Recorded refusals citing it</th></tr></thead><tbody>${changeRows}</tbody></table>` : "<p>No change records.</p>"}
<h3>Recorded refusals (${refusals.length})</h3>${refusals.length ? `<table><thead><tr><th>Time</th><th>Reason</th><th>Cited changes</th></tr></thead><tbody>${refusalRows}</tbody></table>` : "<p>No refusals recorded.</p>"}`;
}

// ── What you have, and what the evidence gate refused (CR-230) ──
// A feature is installed when its script is a regular file in the project, and active when a hook entry (or, for the status line,
// the status line command) in the project's own .claude/settings.json or settings.local.json names that script; another tool's
// status line is not DevGenie's. A wired feature switched off by a switch its hook reads (a project switch file, its environment
// variable as this command sees it, or "enforce": false in its project config) reads off, naming the switch; an unreadable config
// reads unknown. The token ledger cannot tell: only the task practice's copy of its script reads the task pointer switches (the
// copy /devgenie:new writes does not).
const FEATURES = [
  { name: "Token ledger", files: [".claude/hooks/record-tokens.sh"], hook: "record-tokens.sh", maybe: [{ file: ".devgenie/task-pointer.off" }, { env: "DEVGENIE_TASK_POINTER" }] },
  { name: "Status line", files: [".claude/statusline.sh", ".claude/statusline.mjs", ".devgenie/sessions/statusline.sh", ".devgenie/sessions/statusline.mjs"], status: true },
  { name: "Session logging", files: [".devgenie/sessions/session-end.mjs"], hook: "session-end.mjs", off: [{ file: ".devgenie/sessions.off" }, { env: "DEVGENIE_SESSIONS" }] },
  { name: "Task pointer check", files: [".claude/hooks/check-pointer.mjs"], hook: "check-pointer.mjs", off: [{ file: ".devgenie/task-pointer.off" }, { env: "DEVGENIE_TASK_POINTER" }] },
  { name: "Records kit and its guard", files: [".devgenie/kit/raise/records.mjs"], hook: "kit/raise/records.mjs", off: [{ env: "DEVGENIE_RECORDS_GUARD" }] },
  { name: "Owner decisions kit", files: [".devgenie/kit/hitl/hitl.mjs"] },
  { name: "Change admission check", files: [".devgenie/cac-check.mjs"], hook: "cac-hook.mjs", off: [{ env: "DEVGENIE_CAC" }, { config: ".devgenie/cac.json" }] },
  { name: "Test gate", files: [".devgenie/test-gate.mjs", ".devgenie/test-gate-hook.mjs"], hook: "test-gate-hook.mjs", off: [{ env: "DEVGENIE_TEST_GATE" }, { config: ".devgenie/test-gate.json" }] },
  { name: "Evidence gate", files: [".claude/hooks/evidence-gate.mjs"], hook: "evidence-gate.mjs" },
];
const SWITCHES = FEATURES.flatMap((f) => [...(f.off ?? []), ...(f.maybe ?? [])]);
const FEATURE_FILES = [...new Set([...FEATURES.flatMap((f) => f.files), ...SWITCHES.filter((sw) => sw.file).map((sw) => sw.file)])];
const SWITCH_CONFIGS = [...new Set(SWITCHES.filter((sw) => sw.config).map((sw) => sw.config))];
// The switch that turns a feature off, as its hook reads it: a name, { unknown } when its config cannot be read, or null.
function switchedBy(sw, files, configs) {
  if (sw.file) return files[sw.file] && files[sw.file] !== "absent" ? sw.file : null; // any entry at that path, as the hooks read it
  if (sw.env) return process.env[sw.env] === "off" ? `${sw.env}=off` : null; // rule: feature-off-env
  const c = configs[sw.config];
  if (!c || c.state === "missing") return null;
  if (c?.state !== "ok") return { unknown: `${sw.config} could not be read` }; // rule: feature-off-config-health
  return c.enforce === false ? `"enforce": false in ${sw.config}` : null;
}
function featureState(f, files, settings, configs) {
  const seen = f.files.map((rel) => files[rel]);
  const installed = seen.includes("present") ? "yes" : seen.some((x) => x === "unsafe" || x === "unreadable") ? "unavailable (a link or unreadable)" : "no";
  const readable = Object.values(settings.health).some((h) => h.state === "ok");
  const broken = Object.values(settings.health).some((h) => h.state === "malformed" || h.state === "unreadable");
  let active;
  if (!f.hook && !f.status) active = "no hook needed";
  else if (!readable && broken) active = "unavailable (project settings unreadable)";
  else if (f.status) active = f.files.some((rel) => (settings.statusLine ?? "").includes(rel)) ? "yes" : installed === "yes" ? "not in project settings (a solo project keeps it in your user settings)" : "no status line in project settings"; // rule: status-line-ours
  else active = settings.commands.some((c) => c.includes(f.hook)) ? "yes" : "no hook in project settings"; // rule: feature-active
  if (active === "yes") {
    const off = f.off?.map((sw) => switchedBy(sw, files, configs)).find(Boolean); // rule: feature-off-switch
    const maybe = f.maybe?.map((sw) => switchedBy(sw, files, configs)).find(Boolean);
    if (typeof off === "string") active = `off (${off})`;
    else if (off) active = `unknown: ${off.unknown}`;
    else if (maybe) active = `unknown: ${maybe} switches off the task practice's copy only`;
  }
  return { installed, active };
}
function featuresPanel(files, settings) {
  const notes = Object.entries(settings.health).filter(([, h]) => h.state === "malformed" || h.state === "unreadable").map(([name, h]) => `.claude/${name} could not be used; active states may be wrong: ${h.reason || h.state}`); // rule: settings-health-shown
  const rows = FEATURES.map((f) => { const st = featureState(f, files, settings, settings.configs); return `<tr>${cells([f.name, st.installed, st.active])}</tr>`; }).join("\n");
  return `<h2>What you have</h2><p>Each DevGenie feature, whether its script is in this project, and whether the project's own settings wire it and no off switch its hook reads is set (a switch file, an environment variable as this command sees it, or "enforce": false in its project config). Hooks take effect from the next Claude Code session; your user settings are not read.</p>
${noteList(notes)}<table><thead><tr><th>Feature</th><th>Installed</th><th>Active</th></tr></thead><tbody>${rows}</tbody></table>`;
}
const CHECK_WORDS = {
  "no-source": "a claim had no [src=...] citation", "no-reason": "an UNPINNED line had no reason", "no-search": "an ABSENCE line had no search command",
  "bad-lines": "the cited lines were not a valid range", "outside-project": "the cited file is outside the project", "file-not-found": "the cited file does not exist",
  "lines-past-end": "the cited lines are past the end of the file", "not-read": "the cited file had not been read in that session",
};
function evidencePanel(events) {
  const refusals = events.rows.filter((r) => r.component === "evidence" && r.kind === "refusal"); // rule: evidence-refusals
  const h = events.health["evidence-refusals.jsonl"];
  const notes = !h || h.state === "missing" ? ["No evidence refusals report (.devgenie/evidence-refusals.jsonl): the evidence gate is not installed here, or it has refused nothing."]
    : healthy(h) ? [] : [`The evidence refusals report is ${h.state === "ok" ? "incomplete" : h.state}; refusals may be missing: ${h.reason || "malformed or unfinished rows"}`]; // rule: evidence-health-shown
  const byCheck = new Map();
  for (const r of refusals) byCheck.set(r.data.check, (byCheck.get(r.data.check) ?? 0) + 1);
  const word = (c) => CHECK_WORDS[c] ?? c;
  return `<h2>Evidence gate refusals (${refusals.length})</h2><p>Each write the evidence gate refused, and why. When a later write to the same file lands, only that file's newest refusal is marked; an older refusal left "no" does not mean its retry failed.</p>
${noteList(notes)}${refusals.length ? `<h3>By check</h3><table><thead><tr><th>Check</th><th>Refusals</th></tr></thead><tbody>${[...byCheck].map(([c, n]) => `<tr>${cells([word(c), n])}</tr>`).join("\n")}</tbody></table>
<h3>Refused writes</h3><table><thead><tr><th>Time</th><th>File</th><th>Why</th><th>A later write to the file landed</th></tr></thead><tbody>${refusals.map((r) => `<tr>${cells([r.ts, r.data.file, word(r.data.check), r.data.retry_passed ? "yes" : "no"])}</tr>`).join("\n")}</tbody></table>` : "<p>No refusals recorded.</p>"}`;
}

// ── Setup outcomes (CR-230) ──
// /devgenie:setup and /devgenie:new record each step as a step-ledger row: step "setup:<step>" or "new:<step>", outcome "passed",
// "failed: <why>" or "skipped: <why>". The older completion row of /devgenie:new (step "new", outcome "scaffolded") is kept as its
// completion. The latest row of each step is its outcome; every row stays listed.
const SETUP_STEPS = { setup: ["claude-version", "node", "jq", "openssl", "base64", "sign-in"], new: ["preflight", "confirm", "identity", "scaffold", "metering", "kits", "sessions", "remote", "completion"] };
function setupStep(r) {
  if (r.component !== "sessions" || r.kind !== "step") return null;
  const m = String(r.data.step).match(/^(setup|new):(.+)$/);
  const [command, step] = m ? [m[1], m[2]] : r.data.step === "new" ? ["new", "completion"] : [null, null]; // rule: setup-steps
  if (!command) return null;
  const o = String(r.data.outcome).match(/^(passed|failed|skipped)(?::\s*(.*))?$/);
  const outcome = o ? o[1] : command === "new" && step === "completion" && r.data.outcome === "scaffolded" ? "passed" : r.data.outcome;
  return { command, step, outcome, why: o ? o[2] ?? "" : "", ts: r.ts, at: Date.parse(r.ts) };
}
function setupPanel(events) {
  const steps = events.rows.map(setupStep).filter(Boolean);
  const unhealthy = ["step-ledger.jsonl", "events.jsonl"].filter((n) => events.health[n] && events.health[n].state !== "missing" && !healthy(events.health[n]));
  const notes = [...unhealthy.map((n) => `${n} is ${events.health[n].state === "ok" ? "incomplete" : events.health[n].state}; step outcomes may be missing.`)]; // rule: setup-health-shown
  if (!steps.length) notes.push("No setup steps recorded. Current versions of /devgenie:setup and /devgenie:new record each step here; recording needs git on the path.");
  const latest = (command) => SETUP_STEPS[command].map((step) => {
    const mine = steps.map((x, i) => ({ ...x, i })).filter((x) => x.command === command && x.step === step);
    mine.sort((a, b) => ((Number.isFinite(a.at) ? a.at : -Infinity) - (Number.isFinite(b.at) ? b.at : -Infinity)) || a.i - b.i);
    const last = mine.at(-1);
    return `<tr>${cells(last ? [step, last.outcome, last.why, last.ts] : [step, "not recorded", "", ""])}</tr>`;
  }).join("\n");
  const table = (rows, heads) => `<table><thead><tr>${heads.map((h) => `<th>${h}</th>`).join("")}</tr></thead><tbody>${rows}</tbody></table>`;
  const other = steps.filter((x) => !SETUP_STEPS[x.command].includes(x.step));
  return `<h2>Setup outcomes</h2><p>The outcome of each step of /devgenie:setup and /devgenie:new, from the project's step ledger: passed, failed or skipped, and why. The latest row of a step is its outcome.</p>
${noteList(notes)}<h3>/devgenie:setup, latest outcome of each step</h3>${table(latest("setup"), ["Step", "Outcome", "Why", "Time"])}
<h3>/devgenie:new, latest outcome of each step</h3>${table(latest("new"), ["Step", "Outcome", "Why", "Time"])}
${other.length ? `<h3>Other recorded steps (${other.length})</h3>${table(other.map((x) => `<tr>${cells([x.command, x.step, x.outcome, x.why, x.ts])}</tr>`).join("\n"), ["Command", "Step", "Outcome", "Why", "Time"])}` : ""}
<h3>Every recorded step (${steps.length})</h3>${steps.length ? table(steps.map((x) => `<tr>${cells([x.ts, x.command, x.step, x.outcome, x.why])}</tr>`).join("\n"), ["Time", "Command", "Step", "Outcome", "Why"]) : "<p>None recorded.</p>"}`;
}


// ── Intake readiness (CR-268) ──
// The readiness report intake returned, read from .devgenie/intake.json through the records library. Every value is escaped.
const plainWords = (v) => { const s = String(v).replace(/_/g, " "); return s.charAt(0).toUpperCase() + s.slice(1); };
const answerText = (v) => Array.isArray(v) ? v.join(", ") : v;
function readinessPanel(readiness) {
  const { report, health } = readiness;
  if (!report) return `<h2>Intake readiness</h2><p>${health.state === "missing" || health.state === "none" ? "" : `${warning}: `}${escape(health.reason)}</p>`;
  const table = (heads, rows) => `<table><thead><tr>${heads.map((h) => `<th>${h}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${cells(r)}</tr>`).join("\n")}</tbody></table>`;
  const later = report.hit_later.length
    ? table(["When", "What you would have been asked", "Your answer", "Settled by"], report.hit_later.map((h) => [plainWords(h.stage), h.problem, `${plainWords(h.key)}: ${answerText(h.value)}`, plainWords(h.decision)]))
    : "<p>Your answers raised none of the later-stage problems intake checks for.</p>";
  const admin = report.for_your_admin === null
    ? "<p>You said you can change your company's settings, so there is no checklist for an admin.</p>"
    : report.for_your_admin.length
      ? table(["Platform", "Decision", "What to do"], report.for_your_admin.map((a) => [plainWords(a.platform), plainWords(a.decision), a.do]))
      : "<p>Nothing needs an admin: every control is built into the agent.</p>";
  const controls = report.platform_controls.length
    ? `<p>DevGenie does not know which licences you hold: check that yours includes each control before you count on it. DevGenie switches nothing on in your company's systems.</p>${table(["Platform", "Decision", "Control", "What to switch on", "What the agent's own code adds"], report.platform_controls.map((c) => [plainWords(c.platform), plainWords(c.decision), c.control, c.switch_on, c.build_in ?? ""]))}`
    : "<p>Your platforms provide none of these controls as generally available features: the agent's own code builds each one in.</p>";
  const da = report.decisions_avoided;
  return `<h2>Intake readiness</h2><p>From the intake recorded ${escape(report.decided_at || "(time not recorded)")}, verdict ${escape(report.verdict || "(not recorded)")}.</p>
<p>Decisions avoided: ${escape(da.count)}</p><p>Each is a control decision intake settled up front (which control, on which platform, or what the agent's own code builds in), so it is not left for later: ${escape(da.decisions.map(plainWords).join(", ") || "none")}.</p>
<h3>What you would have hit later (${report.hit_later.length})</h3>${later}
<h3>For your admin</h3>${admin}
<h3>Controls your platform already provides (${report.platform_controls.length})</h3>${controls}`;
}

// ── The intake report (CR-230) ──
// Each question intake asked with its answer, the route (starting type and depth) and the verdict, from docs/inputs/intake-report.json.
const STATUS_WORDS = { answered: "answered", dont_know: "not decided yet", unanswered: "not asked yet" };
const words = (k) => String(k).replace(/_/g, " ");
function intakePanel(intake) {
  const h = intake.health, r = intake.report;
  const notes = h.state === "missing" ? ["No intake report (docs/inputs/intake-report.json): intake has not run in this project. Intake is in DevGenie Pro."]
    : h.state === "ok" ? [] : [`The intake report could not be read (${h.state}): ${h.reason || h.state}`]; // rule: intake-health-shown
  if (!r) return `<h2>Intake report</h2>${noteList(notes)}`;
  const route = [r.starting_type && `a ${words(r.starting_type)} project`, r.depth && `depth ${words(r.depth)}`].filter(Boolean).join(", ") || "not recorded";
  const card = r.card.map((c) => `<tr>${cells([words(c.key), STATUS_WORDS[c.status] ?? c.status, c.answer, c.other_used ? "yes" : ""])}</tr>`).join("\n"); // rule: intake-card
  const gaps = r.gaps.map((g) => `<tr>${cells([words(g.element), g.rating, g.load_bearing ? "yes" : "no", g.refused ? "yes" : "no"])}</tr>`).join("\n");
  return `<h2>Intake report</h2><p>Verdict: ${escape(r.verdict || "not recorded")}. Route: ${escape(route)}. Decided: ${escape(r.decided_at || "time not recorded")}.</p>${noteList(notes)}
<h3>Questions and answers (${r.card.length})</h3>${r.card.length ? `<table><thead><tr><th>Question</th><th>Status</th><th>Answer</th><th>Own words</th></tr></thead><tbody>${card}</tbody></table>` : "<p>No questions recorded.</p>"}
<h3>Open for foundation (${r.open_for_foundation.length})</h3>${r.open_for_foundation.length ? `<ul>${r.open_for_foundation.map((k) => `<li>${escape(words(k))}</li>`).join("")}</ul>` : "<p>Nothing left open.</p>"}
<h3>Gaps (${r.gaps.length})</h3>${r.gaps.length ? `<table><thead><tr><th>Element</th><th>Rating</th><th>Load-bearing</th><th>Refused</th></tr></thead><tbody>${gaps}</tbody></table>` : "<p>No gaps recorded.</p>"}`;
}

// ── Two-window briefs (CR-230) ──
// Each brief's latest status, from the two-window practice's report (.devgenie/briefs.jsonl: time, brief, status per change).
function briefsPanel(events) {
  const rows = events.rows.map((r, i) => ({ ...r, i })).filter((r) => r.component === "two_window" && r.kind === "brief_status"); // rule: brief-status-rows
  const h = events.health["briefs.jsonl"];
  const notes = !h || h.state === "missing" ? ["No brief report (.devgenie/briefs.jsonl): two-window working is not set up here, or no brief has changed status yet."]
    : healthy(h) ? [] : [`The brief report is ${h.state === "ok" ? "incomplete" : h.state}; statuses may be out of date: ${h.reason || "malformed or unfinished rows"}`]; // rule: briefs-health-shown
  const latest = new Map();
  const at = (r) => { const t = Date.parse(r.ts); return Number.isFinite(t) ? t : -Infinity; };
  for (const r of rows) { const seen = latest.get(r.data.brief); if (!seen || at(r) > at(seen) || (at(r) === at(seen) && r.i > seen.i)) latest.set(r.data.brief, r); } // rule: brief-latest-status
  const count = (b) => rows.filter((r) => r.data.brief === b).length;
  const table = [...latest.values()].sort((a, b) => String(a.data.brief).localeCompare(String(b.data.brief))).map((r) => `<tr>${cells([r.data.brief, r.data.status, r.ts, count(r.data.brief)])}</tr>`).join("\n");
  return `<h2>Two-window briefs (${latest.size})</h2><p>Each brief's latest status, from the two-window practice's local report.</p>
${noteList(notes)}${latest.size ? `<table><thead><tr><th>Brief</th><th>Latest status</th><th>Since</th><th>Status changes</th></tr></thead><tbody>${table}</tbody></table>` : "<p>No brief status recorded.</p>"}`;
}

function render(events, ownership, ledger, records, readiness, files, settings, intake) {
  const rows = events.rows; // rule: dashboard-all-rows
  const sources = Object.entries(events.health); // rule: dashboard-all-health
  const attention = sources.filter(([, h]) => fault(h));
  const practices = ownership.ok ? Object.entries(ownership.practices) : null;
  const ownershipFault = !["ok", "missing"].includes(ownership.health.state);
  const needingAttention = attention.length + (ownershipFault ? 1 : 0);
  const summary = `Recorded events: ${rows.length}; recorded practices: ${practices ? practices.length : "unavailable"}; sources needing attention: ${needingAttention}`;
  const healthRows = sources.map(([name, h]) => `<tr>${cells([name, h.state, h.malformed ?? "", h.unsupported ?? "", h.incompleteTail ?? "", h.reason ?? ""])}</tr>`).join("\n");
  const groups = new Map();
  for (const row of rows) {
    if (!groups.has(row.component)) groups.set(row.component, new Map());
    const kinds = groups.get(row.component);
    if (!kinds.has(row.kind)) kinds.set(row.kind, []);
    kinds.get(row.kind).push(row);
  }
  const history = [...groups].map(([component, kinds]) => `<section><h3>${escape(component)}</h3>${[...kinds].map(([kind, records]) => {
    const contributing = [...new Set(records.map((r) => r.source))];
    const incomplete = contributing.some((name) => !healthy(events.health[name]));
    return `<details><summary>${escape(component)} / ${escape(kind)}: ${records.length}</summary>
<p>Sources: ${contributing.map(escape).join(", ")}</p>${incomplete ? `<p>${warning}</p>` : ""}
${records.map((r) => `<article><dl><dt>Source</dt><dd>${escape(r.source)}</dd><dt>Time</dt><dd>${escape(r.ts)}</dd>
${r.id === undefined ? "" : `<dt>Id</dt><dd>${escape(r.id)}</dd>`}${r.v === undefined ? "" : `<dt>Version</dt><dd>${escape(r.v)}</dd>`}${r.event_version === undefined ? "" : `<dt>Event version</dt><dd>${escape(r.event_version)}</dd>`}
${Object.entries(r.data).map(([k, v]) => `<dt>${escape(k)}</dt><dd>${escape(v)}</dd>`).join("")}</dl></article>`).join("\n")}</details>`;
  }).join("\n")}</section>`).join("\n");
  const inventory = practices ? practices.map(([name, entry]) => {
    const count = fileCount(entry.files); // rule: dashboard-ownership-count
    return `<tr>${cells([name, count])}</tr>`;
  }).join("\n") : "";
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>DevGenie local dashboard</title><style>
body { font: 16px system-ui, sans-serif; max-width: 72rem; margin: 2rem auto; padding: 0 1rem; color: #202530; background: #fafafa; }
table { border-collapse: collapse; width: 100%; } th, td { border: 1px solid #bbb; padding: .5rem; text-align: left; overflow-wrap: anywhere; }
details { margin: 1rem 0; padding: .75rem; border: 1px solid #aaa; } summary { cursor: pointer; } article { border-top: 1px solid #ccc; } dd { white-space: pre-wrap; overflow-wrap: anywhere; }
</style></head><body><h1>DevGenie local dashboard</h1><p>Generated: ${escape(new Date().toISOString())}</p>
<p>Snapshot of recorded observations; not proof that every operation was recorded</p><p>${escape(summary)}</p>
<h2>Source health</h2><table><thead><tr><th>Source</th><th>State</th><th>Malformed</th><th>Unsupported</th><th>Incomplete tail</th><th>Reason</th></tr></thead><tbody>${healthRows}</tbody></table>
<h3>Ownership snapshot health</h3><table><thead><tr><th>Source</th><th>State</th><th>Reason</th></tr></thead><tbody><tr>${cells(["ownership.json", ownership.health.state, ownership.health.reason ?? ""])}</tr></tbody></table>
<h2>Event history (${rows.length})</h2>${attention.length ? `<p>${warning}</p><ul>${attention.map(([name, h]) => `<li>${escape(name)}: ${escape(h.reason || h.state)}</li>`).join("")}</ul>` : ""}
${history || "<p>No supported events recorded in this snapshot.</p>"}
<h2>Ownership inventory</h2><p>Recorded ownership only; legacy or unrecorded installations may exist</p>
${ownership.health.state === "ok" ? "" : `<p>${ownershipFault ? `${warning}: ` : ""}${escape(ownership.health.reason ?? ownership.health.state)}</p>`}
<p>Recorded practices: ${practices ? practices.length : "unavailable"}</p>
${practices?.length ? `<table><thead><tr><th>Practice</th><th>File count</th></tr></thead><tbody>${inventory}</tbody></table>` : `<p>${practices ? "No practices recorded in this snapshot" : "Recorded practices unavailable"}</p>`}
${setupPanel(events)}
${usagePanel(events, ledger)}
${intakePanel(intake)}
${recordsPanel(records)}
${admissionPanel(records, events, ownership)}
${featuresPanel(files, settings)}
${evidencePanel(events)}
${briefsPanel(events)}
${readinessPanel(readiness)}
</body></html>\n`;
  return { html, summary };
}

function statOrNull(file) {
  try { return fs.lstatSync(file); } catch (e) { if (e.code === "ENOENT") return null; throw e; }
}
function checkOutput(dir, output) {
  const dst = statOrNull(dir);
  if (dst && (dst.isSymbolicLink() || !dst.isDirectory())) throw new Error("The output folder is linked or is not a directory.");
  const st = dst ? statOrNull(output) : null;
  if (st && (st.isSymbolicLink() || !st.isFile() || st.nlink !== 1)) throw new Error("The output page is linked, hard-linked or is not a regular file.");
  if (!dst) fs.mkdirSync(dir);
}

if (process.argv.length !== 2) {
  console.error("Usage: node dashboard.mjs (no arguments)");
  process.exitCode = 2;
} else {
  try {
    let records;
    try {
      records = await import("../../../scripts/local-records.mjs");
    } catch { throw new Error("The local records library could not be loaded. Reinstall the plugin and try again."); }
    if (typeof records.readEvents !== "function" || typeof records.readOwnership !== "function" || typeof records.readTokenLedger !== "function" || typeof records.readRecordFiles !== "function" || typeof records.readReadiness !== "function" || typeof records.probeFiles !== "function" || typeof records.readProjectSettings !== "function" || typeof records.readIntakeReport !== "function" || typeof records.readSwitchConfigs !== "function") throw new Error("The local records library is incomplete. Reinstall the plugin and try again.");
    const project = path.resolve(process.env.CLAUDE_PROJECT_DIR || process.cwd());
    const events = records.readEvents(project), ownership = records.readOwnership(project), ledger = records.readTokenLedger(project), recordFiles = await records.readRecordFiles(project), readiness = records.readReadiness(project);
    const { html, summary } = render(events, ownership, ledger, recordFiles, readiness, records.probeFiles(project, FEATURE_FILES), { ...records.readProjectSettings(project), configs: records.readSwitchConfigs(project, SWITCH_CONFIGS) }, records.readIntakeReport(project));
    const dir = path.join(project, ".devgenie"), output = path.join(dir, "dashboard.html");
    checkOutput(dir, output);
    fs.writeFileSync(output, html, "utf8"); // rule: dashboard-page-write
    console.log(summary);
    console.log(output);
    console.log("Open this local file in your browser.");
  } catch (error) {
    console.error(`Dashboard could not be generated: ${String(error.message).replace(/[\r\n]+/g, " ")}`);
    process.exitCode = 1; // rule: dashboard-output-error
  }
}
