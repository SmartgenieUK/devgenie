// test/guard-scaffold.mjs — BUG-09: the public scaffold guard verifies DevGenie's gate signature; CR-210 row 8: it
// also verifies the signed intake receipt, first.
//
// Runs the packaged entrypoint, `bash scripts/guard.sh scaffold [scope]`, from a temporary project holding
// .devgenie/gate.json and .devgenie/intake.json. Gate markers are signed here exactly as the server signs them
// (canonicalGate: a fixed-order JSON array, nine elements with arch_sha256, eight on a pre-v1.9 marker; ES256 DER
// signature, base64) with throwaway P-256 key pairs. Intake markers are the fixtures in test/fixtures/intake-receipt/
// (signed by DevGenie's own s_intake with a throwaway key; devgenie-core scripts/cr-210-intake-receipt-fixtures.mjs);
// unless a case says otherwise a project holds the served writer's PASS marker. The guard is copied into a temporary
// plugin root whose keys/ holds the throwaway public keys; two cases run the real plugins/devgenie/scripts/guard.sh
// against the real bundled key. No network, no node_modules, no real private key. Needs bash, jq, openssl and base64.
//   node test/guard-scaffold.mjs
import { spawnSync } from "node:child_process";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { mkdtempSync, mkdirSync, writeFileSync, copyFileSync, readFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..");
const GUARD = join(REPO, "plugins", "devgenie", "scripts", "guard.sh");
const KEY = join(REPO, "plugins", "devgenie", "keys", "gate-pub-9bed85f9.pem");
const PINNED = [
  "-----BEGIN PUBLIC KEY-----",
  "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE/+RCEFrutHd36JbBxZZClaMGas/I",
  "SV77/uM5f6gJrnPlpQUaL6wOCa1qw4d6jXL8mdeeX7Ke4WAPw1eikGAV8A==",
  "-----END PUBLIC KEY-----",
].join("\n");

// The tools come first, loud: a missing tool fails the run, it never skips.
const missing = ["bash", "jq", "openssl", "base64"].filter((t) => spawnSync("bash", ["-c", `command -v ${t}`]).status !== 0);
if (missing.length) {
  console.error(`GUARD-SCAFFOLD: FAIL — missing on PATH: ${missing.join(", ")}` +
    (missing.includes("jq") ? " (jq: winget install jqlang.jq · brew install jq · apt-get install jq)" : ""));
  process.exit(1);
}

let failures = 0, passed = 0;
function check(name, cond, detail = "") {
  if (cond) { passed++; console.log(`  ok   ${name}`); }
  else { failures++; console.error(`  FAIL ${name}${detail ? "\n         " + detail : ""}`); }
}

const work = mkdtempSync(join(tmpdir(), "bug09-"));
const pem = (k) => k.export({ type: "spki", format: "pem" });
const main = generateKeyPairSync("ec", { namedCurve: "P-256" });
const other = generateKeyPairSync("ec", { namedCurve: "P-256" });

// canonicalGate — the exact bytes the server signs.
function canonical(m) {
  const base = [m.verdict, m.independent, m.scope, m.grade, m.receipt_id, m.project, m.rated_at, m.methodology_version];
  return JSON.stringify("arch_sha256" in m ? [...base, m.arch_sha256] : base);
}
const signed = (m, key = main.privateKey) => ({ ...m, signature: sign("sha256", Buffer.from(canonical(m)), key).toString("base64") });
// BUG-17 (0.3.29): the signature covers the hash of the rated ARCH.md, and the guard checks it against the file on disk.
const ARCH_TEXT = "# ARCH\n\nThe rated fixture architecture.\n";
const ARCH_SHA = createHash("sha256").update(ARCH_TEXT).digest("hex");
function marker(scope, { legacy = false } = {}) {
  const m = {
    verdict: "PASS", independent: true, scope, grade: "B", receipt_id: "rcpt_0123456789abcdef", project: "demo",
    rated_at: "2026-10-23T10:00:00.000Z", methodology_version: "1.0", date: "2026-10-23",
  };
  if (!legacy) m.arch_sha256 = ARCH_SHA;
  return m;
}

// The intake fixtures (CR-210 row 8): signed s_intake decisions and served-writer markers, and their public key.
const FIX = join(REPO, "test", "fixtures", "intake-receipt");
const FIXTURE_KEY = readFileSync(join(FIX, "fixture-key.pem"), "utf8");
const fx = (name) => ({ ...JSON.parse(readFileSync(join(FIX, `${name}.json`), "utf8")), gate: "intake" });
const writer = (name) => readFileSync(join(FIX, `writer-${name}.marker.json`), "utf8");
const GOOD_INTAKE = writer("pass");
// CR-223 (0.3.8): the version-3 set (intake-rule/3), signed with its own throwaway key.
const FIX3 = join(REPO, "test", "fixtures", "intake-receipt-v3");
const FIXTURE_KEY_V3 = readFileSync(join(FIX3, "fixture-key.pem"), "utf8");
const fx3 = (name) => ({ ...JSON.parse(readFileSync(join(FIX3, `${name}.json`), "utf8")), gate: "intake" });
const writer3 = (name) => readFileSync(join(FIX3, `writer-${name}.marker.json`), "utf8");

// A temporary plugin root: scripts/guard.sh copied from the package, keys/ holding the given public keys (KeyObjects
// or PEM text). Every root also holds the intake fixture key unless asked not to.
let n = 0;
function pluginRoot(keys, { intakeKey = true } = {}) {
  const root = join(work, `plugin${n++}`);
  mkdirSync(join(root, "scripts"), { recursive: true });
  mkdirSync(join(root, "keys"), { recursive: true });
  copyFileSync(GUARD, join(root, "scripts", "guard.sh"));
  keys.forEach((k, i) => writeFileSync(join(root, "keys", `k${i}.pem`), typeof k === "string" ? k : pem(k)));
  if (intakeKey && keys.length) writeFileSync(join(root, "keys", "intake-fixture.pem"), FIXTURE_KEY);
  if (intakeKey && keys.length) writeFileSync(join(root, "keys", "intake-fixture-v3.pem"), FIXTURE_KEY_V3);
  return root;
}
const root = pluginRoot([main.publicKey]);

// m: the gate marker (null for none); intake: the intake marker, an object or text written verbatim, or null for none.
function guard(m, { args = [], guardPath = join(root, "scripts", "guard.sh"), intake = GOOD_INTAKE, arch = ARCH_TEXT } = {}) {
  const proj = join(work, `proj${n++}`);
  mkdirSync(join(proj, ".devgenie"), { recursive: true });
  if (m !== null) writeFileSync(join(proj, ".devgenie", "gate.json"), JSON.stringify(m, null, 2));
  if (arch !== null) writeFileSync(join(proj, "ARCH.md"), arch);
  if (intake !== null) writeFileSync(join(proj, ".devgenie", "intake.json"), typeof intake === "string" ? intake : JSON.stringify(intake, null, 2));
  const r = spawnSync("bash", [guardPath.replace(/\\/g, "/"), "scaffold", ...args], { cwd: proj, encoding: "utf8" });
  return { code: r.status, out: (r.stdout || "").trim(), err: (r.stderr || "").trim() };
}
const unlocks = (r, scope) => r.code === 0 && r.out === `UNLOCK ${scope}`;
const blocks = (r, text) => r.code === 1 && r.err.includes(text);
const show = (r) => `exit ${r.code}: ${r.out} | ${r.err}`;
let r;

console.log("\n[BUG-09] signed markers unlock\n");
r = guard(signed(marker("mvp")));
check("valid nine-element marker unlocks (mvp)", unlocks(r, "mvp"), show(r));
r = guard(signed(marker("production")));
check("valid nine-element marker unlocks (production)", unlocks(r, "production"), show(r));
r = guard(signed(marker("mvp", { legacy: true })));
check("eight-element (pre-v1.9) marker blocks: it binds no architecture (BUG-17)", blocks(r, "no architecture hash"), show(r));
r = guard(signed(marker("mvp")), { arch: ARCH_TEXT + "An edit after the rating.\n" });
check("ARCH.md edited after the rating blocks (BUG-17)", blocks(r, "ARCH.md changed since the gate rated it"), show(r));
r = guard(signed(marker("mvp")), { arch: null });
check("ARCH.md deleted after the rating blocks (BUG-17)", blocks(r, "ARCH.md is missing or empty"), show(r));
r = guard(signed(marker("mvp")), { arch: ARCH_TEXT.replace(/\n/g, "\r\n") });
check("the same ARCH.md with CRLF line endings still unlocks (BUG-17)", unlocks(r, "mvp"), show(r));

console.log("\n[BUG-09] unsigned, edited and foreign markers block\n");
r = guard(marker("mvp"));
check("unsigned PASS blocks", blocks(r, "the gate result is not signed"), show(r));
r = guard({ ...marker("mvp"), signature: null });
check("signature: null PASS blocks", blocks(r, "the gate result is not signed"), show(r));
r = guard({ ...signed(marker("mvp")), grade: "A" });
check("tampered grade blocks", blocks(r, "does not verify"), show(r));
r = guard({ ...signed({ ...marker("mvp"), verdict: "FAIL" }), verdict: "PASS" });
check("verdict edited from FAIL to PASS blocks", blocks(r, "does not verify"), show(r));
{
  const { arch_sha256: _dropped, ...stripped } = signed(marker("mvp"));
  r = guard(stripped);
  check("nine-element marker with arch_sha256 removed blocks", blocks(r, "does not verify"), show(r));
}
r = guard(signed(marker("mvp"), other.privateKey));
check("foreign key blocks", blocks(r, "does not verify"), show(r));
r = guard({ ...signed(marker("mvp")), project: "other" });
check("project differs from the signed one blocks", blocks(r, "does not verify"), show(r));
r = guard(signed(marker("enterprise")));
check("scope enterprise blocks", blocks(r, "unknown scope 'enterprise'"), show(r));
r = guard({ ...signed(marker("mvp")), signature: "!!!not-base64!!!" });
check("malformed signature blocks", blocks(r, "signature is malformed"), show(r));

console.log("\n[BUG-09] the requested scaffold scope\n");
r = guard(signed(marker("mvp")), { args: ["production"] });
check("signed mvp, requested production blocks", blocks(r, "covers mvp only"), show(r));
r = guard(signed(marker("mvp")), { args: ["mvp"] });
check("signed mvp, requested mvp unlocks", unlocks(r, "mvp"), show(r));
r = guard(signed(marker("production")), { args: ["production"] });
check("signed production, requested production unlocks", unlocks(r, "production"), show(r));
r = guard(signed(marker("mvp")), { args: ["enterprise"] });
check("requested scope enterprise blocks", blocks(r, "unknown scaffold scope 'enterprise'"), show(r));

console.log("\n[BUG-09] the key set\n");
r = guard(signed(marker("mvp")), { guardPath: join(pluginRoot([]), "scripts", "guard.sh") });
check("empty keys/ blocks", blocks(r, "has no gate key"), show(r));
r = guard(signed(marker("mvp")), { guardPath: join(pluginRoot([other.publicKey, main.publicKey]), "scripts", "guard.sh") });
check("an unrelated key beside the right one still unlocks (grace set)", unlocks(r, "mvp"), show(r));

console.log("\n[BUG-09] the shipped guard and key\n");
check("the bundled key is the pinned live gate public key",
  existsSync(KEY) && readFileSync(KEY, "utf8").replace(/\r\n/g, "\n").trim() === PINNED);
// The shipped guard trusts only the real key, so a fixture-signed intake result blocks before the gate is read.
r = guard(marker("mvp"), { guardPath: GUARD });
check("shipped guard: a fixture-signed intake blocks before the unsigned gate is read",
  blocks(r, "intake result's receipt does not verify") && !r.err.includes("gate result"), show(r));
r = guard(signed(marker("mvp")), { guardPath: GUARD });
check("shipped guard and key: a fixture-signed intake blocks before the throwaway-signed gate is read",
  blocks(r, "intake result's receipt does not verify"), show(r));

console.log("\n[CR-210] I: scaffold verifies the signed intake receipt first\n");
const rerun = (r, text) => blocks(r, text) && r.err.includes("/devgenie:intake");
const GOOD_GATE = signed(marker("mvp"));
r = guard(GOOD_GATE, { intake: fx("pass") });
check("signed intake PASS and a good gate unlock", unlocks(r, "mvp"), show(r));
r = guard(GOOD_GATE, { intake: fx("conditional") });
check("signed intake CONDITIONAL and a good gate unlock", unlocks(r, "mvp"), show(r));
r = guard(GOOD_GATE, { intake: writer("conditional") });
check("served-writer CONDITIONAL marker and a good gate unlock", unlocks(r, "mvp"), show(r));
const badIntake = [
  ["signed HOLD", fx("hold"), "intake verdict is 'HOLD'"],
  ["signed FAIL", fx("fail"), "intake verdict is 'FAIL'"],
  ["an old PASS with no receipt", { gate: "intake", verdict: "PASS" }, "has no signed receipt"],
  ["a signed PASS with the receipt deleted", (() => { const m = fx("pass"); delete m.receipt; return m; })(), "has no signed receipt"],
  ["HOLD edited to PASS", { ...fx("hold"), verdict: "PASS" }, "receipt does not verify"],
  ["a receipt signed by another key", fx("pass-other-key"), "receipt does not verify"],
  ["no intake result", null, "no intake result"],
];
for (const [label, intake, text] of badIntake) {
  r = guard(GOOD_GATE, { intake });
  check(`${label} blocks scaffold even with a good gate`, rerun(r, text), show(r));
}
// CR-223 (0.3.8): a version-3 intake result.
r = guard(GOOD_GATE, { intake: fx3("pass") });
check("v3 signed intake PASS and a good gate unlock", unlocks(r, "mvp"), show(r));
r = guard(GOOD_GATE, { intake: writer3("conditional") });
check("v3 served-writer CONDITIONAL marker and a good gate unlock", unlocks(r, "mvp"), show(r));
r = guard(GOOD_GATE, { intake: (() => { const m = fx3("pass"); m.card.ui.values.push("mobile"); return m; })() });
check("v3 intake with its ui answer edited blocks scaffold", rerun(r, "receipt does not verify"), show(r));
r = guard(marker("mvp"), { intake: fx("pass") });
check("a good intake receipt, then an unsigned gate, blocks on the gate", blocks(r, "the gate result is not signed"), show(r));
r = guard({ ...GOOD_GATE, grade: "A" }, { intake: fx("pass") });
check("a good intake receipt, then a tampered gate, blocks on the gate", blocks(r, "gate result's signature does not verify"), show(r));
r = guard(null, { intake: fx("pass") });
check("a good intake receipt and no gate result blocks on the gate", blocks(r, "no rating verdict"), show(r));

// CR-276 (0.3.33): a version-4 intake result (intake-rule/4) is version 3's signed array plus each rating's reason at the
// end. No fixture holds one: it is built here from only the fields the guard reads, with made-up words wherever the
// guard does not check the word, and signed with the throwaway `main` key over the bytes the server signs
// (canonicalIntakeReceipt), rebuilt below in JavaScript.
const CARD_ORDER = ["solution_type", "industry_vertical", "users", "data_handled", "regulations", "existing_estate",
  "preferences", "delivery_shape", "ai_use", "ui", "design_system", "accessibility"];
const citeKey = (cs) => cs.map((c) => [c.file, c.line]).sort((x, y) => (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : x[1] - y[1]));
function cardDigest(card) {
  const norm = CARD_ORDER.map((k) => {
    const a = card[k];
    if (a.status !== "answered") return [k, a.status, []];
    if (Array.isArray(a.choices)) return [k, a.status, a.choices.map((ch) => JSON.stringify([ch.force, ch.value, citeKey(ch.citations)])).sort()];
    return [k, a.status, [a.values.slice().sort(), citeKey(a.citations)]];
  });
  return createHash("sha256").update(JSON.stringify(norm), "utf8").digest("hex");
}
function canonicalReceipt(d) {
  const f = d.facts;
  return JSON.stringify(["devgenie-intake-receipt", d.rule_version === "intake-rule/4" ? 4 : 3, d.rule_version, d.bank_version,
    d.verdict, d.starting_type, d.depth, f.personal_data, f.regulated_data, f.governed_industry, f.volume_stated,
    f.multi_customer, f.agent_track, d.receipt.ratings_sha256, d.receipt.card_sha256, cardDigest(d.card),
    d.open_for_foundation, d.next_gap?.element ?? null, d.next_gap?.rating ?? null, d.receipt.receipt_id, d.receipt.decided_at,
    d.triage === null ? null : d.triage.map((x) => [x.part, x.call, x.security_finding, citeKey(x.citations)]),
    ...(d.rule_version === "intake-rule/4"
      ? [d.reasons.map((x) => [x.element, x.settled_by, citeKey(x.citations), x.lowered && [x.lowered.from, citeKey(x.lowered.citations)]])]
      : [])]);
}
const signReceipt = (d, key = main.privateKey) =>
  ({ ...d, receipt: { ...d.receipt, signature: sign("sha256", Buffer.from(canonicalReceipt(d)), key).toString("base64") } });
const c = (file, line) => ({ file, line });
function v4(edit = (d) => d, key) {
  // The card's twelve keys and "answered" are the guard's own; every other card entry is left unanswered.
  const card = Object.fromEntries(CARD_ORDER.map((k) => [k, { status: "open" }]));
  card[CARD_ORDER[0]] = { status: "answered", values: ["word_b", "word_a"], citations: [c("docs/inputs/b.md", 2), c("docs/inputs/x\ud83d\ude00.md", 1)] };
  card[CARD_ORDER[6]] = { status: "answered", choices: [{ force: "f2", value: "v1", citations: [c("docs/inputs/b.md", 5)] },
    { force: "f1", value: "v2", citations: [c("docs/inputs/x\ue000.md", 3), c("docs/inputs/a.md", 9)] }] };
  const d = {
    gate: "intake", verdict: "PASS", rule_version: "intake-rule/4", bank_version: "bank_x", starting_type: "start_x", depth: "depth_x",
    facts: { personal_data: false, regulated_data: false, governed_industry: false, volume_stated: false, multi_customer: false, agent_track: false },
    card, open_for_foundation: [], next_gap: null, triage: null,
    receipt: { receipt_id: "rcpt_sample", decided_at: "2026-12-28T00:00:00.000Z", ratings_sha256: "sum_x", card_sha256: "sum_y" },
    reasons: [
      { element: "part_a", settled_by: null, citations: [c("docs/inputs/b.md", 12), c("docs/inputs/b.md", 2)], lowered: null },
      { element: "part_b", settled_by: "sample.one", citations: [c("docs/inputs/x\ud83d\ude00.md", 2), c("docs/inputs/x\ue000.md", 3)], lowered: null },
      { element: "part_c", settled_by: "sample.two", citations: [c("docs/inputs/b.md", 7)],
        lowered: { from: "level_x", citations: [c("docs/inputs/c.md", 4), c("docs/inputs/b.md", 9)] } },
    ],
  };
  return edit(signReceipt(d, key));
}
const V4_GOOD = v4();
r = guard(GOOD_GATE, { intake: V4_GOOD });
check("v4 signed intake PASS and a good gate unlock", unlocks(r, "mvp"), show(r));
const badV4 = [
  ["a v4 reason's element edited", (d) => { d.reasons[0].element = "part_b"; return d; }],
  ["a v4 reason's settled_by edited", (d) => { d.reasons[1].settled_by = "sample.three"; return d; }],
  ["a v4 reason's citation line edited", (d) => { d.reasons[1].citations[0].line = 3; return d; }],
  ["a v4 reason's lowered removed", (d) => { d.reasons[2].lowered = null; return d; }],
  ["a v4 reason removed", (d) => { d.reasons.pop(); return d; }],
  ["the v4 reasons reordered", (d) => { d.reasons.reverse(); return d; }],
  ["a v4 receipt relabelled intake-rule/3", (d) => { d.rule_version = "intake-rule/3"; return d; }],
  ["a v4 receipt relabelled intake-rule/3 with its reasons removed", (d) => { d.rule_version = "intake-rule/3"; delete d.reasons; return d; }],
  ["a v3 receipt relabelled intake-rule/4", () => ({ ...fx3("pass"), rule_version: "intake-rule/4", reasons: [] })],
];
for (const [label, edit] of badV4) {
  r = guard(GOOD_GATE, { intake: edit(structuredClone(V4_GOOD)) });
  check(`${label} blocks scaffold`, rerun(r, "receipt does not verify"), show(r));
}
r = guard(GOOD_GATE, { intake: v4(undefined, other.privateKey) });
check("a v4 receipt signed by another key blocks scaffold", rerun(r, "receipt does not verify"), show(r));
r = guard(GOOD_GATE, { intake: { ...v4(), rule_version: "intake-rule/5" } });
check("an unknown rule version blocks scaffold and names the update", blocks(r, "rule version 'intake-rule/5'") && r.err.includes("update the plugin"), show(r));


console.log("\n[CR-223] G: agent-scaffold checks the signed intake receipt first (HITL-022, plugin 0.3.8)\n");
// BUG-77 (0.3.33): the agent gate result is signed (the server's canonicalAgentGate) and names the sha256 of each spec file as
// `jq -cjS` prints it; the guard checks both. The specs here are made-up and minimal.
const EVAL_SPEC = '{"name": "sample", "items": [1, 2.5, "x"]}\n';
const AGENT_SPEC = '{"name": "sample", "steps": ["a", "b"], "on": true}\n';
const sorted = (v) => Array.isArray(v) ? v.map(sorted) : v && typeof v === "object"
  ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])])) : v;
const specSha = (text) => createHash("sha256").update(JSON.stringify(sorted(JSON.parse(text))), "utf8").digest("hex");
const canonicalAgentGate = (m) => JSON.stringify(["devgenie-agent-gate", 1, m.verdict, m.grade, m.independent, m.date,
  m.receipt_id, m.eval_spec_sha256, m.agent_spec_sha256]);
function agentMarker({ evalSpec = EVAL_SPEC, agentSpec = AGENT_SPEC, key = main.privateKey, ...over } = {}) {
  const m = { verdict: "PASS", grade: "g1", date: "2026-11-01", independent: true, receipt_id: "rcpt_sample",
    eval_spec_sha256: specSha(evalSpec), agent_spec_sha256: specSha(agentSpec), ...over };
  return { ...m, signature: sign("sha256", Buffer.from(canonicalAgentGate(m)), key).toString("base64") };
}
const AGENT_PASS = agentMarker();
const SPECS = { "sample.eval-spec.json": EVAL_SPEC, "sample.agent-spec.json": AGENT_SPEC };
// agentGate: the .devgenie/agent-gate.json object or text, or null for none; intake as in guard(); files: the project's
// files by name (the two sample specs unless given); args: after agent-scaffold.
function agentGuard(agentGate, intake = GOOD_INTAKE, { files = SPECS, args = [], env } = {}) {
  const proj = join(work, `proj${n++}`);
  mkdirSync(join(proj, ".devgenie"), { recursive: true });
  if (agentGate !== null) writeFileSync(join(proj, ".devgenie", "agent-gate.json"), typeof agentGate === "string" ? agentGate : JSON.stringify(agentGate, null, 2));
  if (intake !== null) writeFileSync(join(proj, ".devgenie", "intake.json"), typeof intake === "string" ? intake : JSON.stringify(intake, null, 2));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(proj, name), text);
  const res = spawnSync("bash", [join(root, "scripts", "guard.sh").replace(/\\/g, "/"), "agent-scaffold", ...args], { cwd: proj, encoding: "utf8", env });
  return { code: res.status, out: (res.stdout || "").trim(), err: (res.stderr || "").trim() };
}
const passes = (r) => r.code === 0 && r.out === "GATE OK: agent-scaffold";
{
  r = agentGuard(AGENT_PASS, writer("pass"));
  check("agent-scaffold: v2 served-writer PASS and a passed agent gate pass", passes(r), show(r));
  r = agentGuard(AGENT_PASS, writer3("pass"));
  check("agent-scaffold: v3 served-writer PASS and a passed agent gate pass", passes(r), show(r));
  r = agentGuard(AGENT_PASS, fx3("conditional"));
  check("agent-scaffold: v3 signed CONDITIONAL and a passed agent gate pass", passes(r), show(r));
  r = agentGuard(AGENT_PASS, V4_GOOD);
  check("agent-scaffold: v4 signed PASS and a passed agent gate pass", passes(r), show(r));
  const refused = [
    ["no intake result", null, "no intake result"],
    ["an old PASS with no receipt", { gate: "intake", verdict: "PASS" }, "has no signed receipt"],
    ["a v3 HOLD edited to PASS", { ...fx3("hold"), verdict: "PASS" }, "receipt does not verify"],
    ["a v3 signed HOLD", fx3("hold"), "intake verdict is 'HOLD'"],
    ["a v3 receipt signed by another key", fx3("pass-other-key"), "receipt does not verify"],
    ["a v4 receipt with a reason edited", (() => { const d = structuredClone(V4_GOOD); d.reasons[0].settled_by = "sample.one"; return d; })(), "receipt does not verify"],
  ];
  for (const [label, intake, text] of refused) {
    r = agentGuard(AGENT_PASS, intake);
    check(`agent-scaffold: ${label} blocks even with a passed agent gate`, rerun(r, text), show(r));
  }
  r = agentGuard(null, null);
  check("agent-scaffold: no intake and no agent gate blocks on the intake first",
    rerun(r, "no intake result") && !r.err.includes("Tier-2"), show(r));
  r = agentGuard(null);
  check("agent-scaffold: a good intake and no agent gate blocks on the agent gate", blocks(r, "no agent rating-gate result"), show(r));
  r = agentGuard(agentMarker({ verdict: "FAIL" }));
  check("agent-scaffold: a good intake and a failed agent gate blocks", blocks(r, "agent gate verdict is 'FAIL'"), show(r));
  r = agentGuard(agentMarker({ independent: false }));
  check("agent-scaffold: a good intake and a non-independent agent gate blocks", blocks(r, "not marked independent"), show(r));
}

console.log("\n[BUG-77] agent-scaffold unlocks only on a PASS DevGenie signed for the specs on disk\n");
{
  const again = "/devgenie:agent-gate";
  const { signature: _s, ...handWritten } = AGENT_PASS;
  r = agentGuard({ verdict: "PASS", grade: "g1", date: "2026-11-01", independent: true });
  check("a hand-written PASS (the old marker, no signature) blocks", blocks(r, "the agent gate result is not signed") && r.err.includes(again), show(r));
  r = agentGuard(handWritten);
  check("a PASS with every field but the signature blocks", blocks(r, "the agent gate result is not signed"), show(r));
  r = agentGuard({ ...AGENT_PASS, grade: "g2" });
  check("a signed PASS with its grade edited blocks", blocks(r, "signature does not verify") && r.err.includes(again), show(r));
  r = agentGuard({ ...agentMarker({ verdict: "FAIL" }), verdict: "PASS" });
  check("a signed FAIL edited to PASS blocks", blocks(r, "signature does not verify"), show(r));
  r = agentGuard({ ...AGENT_PASS, eval_spec_sha256: specSha('{"name": "other"}') });
  check("a signed PASS with a spec hash swapped blocks", blocks(r, "signature does not verify"), show(r));
  r = agentGuard(agentMarker({ key: other.privateKey }));
  check("a PASS signed by another key blocks", blocks(r, "signature does not verify"), show(r));
  r = agentGuard({ ...AGENT_PASS, signature: "!!!not-base64!!!" });
  check("a malformed signature blocks", blocks(r, "signature does not verify"), show(r));
  r = agentGuard("[1, 2]");
  check("an agent gate result that is not one object blocks", blocks(r, "the agent gate result cannot be read"), show(r));
  r = agentGuard(AGENT_PASS, GOOD_INTAKE, { files: { ...SPECS, "sample.eval-spec.json": '{"name": "sample", "items": [1, 2.5, "y"]}\n' } });
  check("an eval spec edited after the rating blocks", blocks(r, "sample.eval-spec.json is not the spec the agent gate rated"), show(r));
  r = agentGuard(AGENT_PASS, GOOD_INTAKE, { files: { ...SPECS, "sample.agent-spec.json": '{"name": "sample", "steps": ["b", "a"], "on": true}\n' } });
  check("an agent spec edited after the rating blocks", blocks(r, "sample.agent-spec.json is not the spec the agent gate rated"), show(r));
  r = agentGuard(AGENT_PASS, GOOD_INTAKE, { files: { "sample.eval-spec.json": '{ "items" : [1, 2.50, "x"],\r\n "name":"sample" }', "sample.agent-spec.json": AGENT_SPEC } });
  check("the same eval spec respaced, reordered and with CRLF still passes", passes(r), show(r));
  r = agentGuard(AGENT_PASS, GOOD_INTAKE, { files: { "sample.agent-spec.json": AGENT_SPEC } });
  check("the eval spec deleted blocks", blocks(r, "sample.eval-spec.json is missing or empty"), show(r));
  r = agentGuard(AGENT_PASS, GOOD_INTAKE, { files: { "sample.eval-spec.json": EVAL_SPEC } });
  check("no agent spec blocks", blocks(r, "no <agent>.agent-spec.json"), show(r));

  const two = { ...SPECS, "other.eval-spec.json": '{"name": "other"}', "other.agent-spec.json": '{"name": "other"}' };
  r = agentGuard(AGENT_PASS, GOOD_INTAKE, { files: two });
  check("two agents and no name blocks and gives the command", blocks(r, "more than one agent") && r.err.includes("guard.sh agent-scaffold <agent>"), show(r));
  r = agentGuard(AGENT_PASS, GOOD_INTAKE, { files: two, args: ["sample"] });
  check("two agents, the rated one named, passes", passes(r), show(r));
  r = agentGuard(AGENT_PASS, GOOD_INTAKE, { files: two, args: ["other"] });
  check("two agents, the other one named, blocks", blocks(r, "other.eval-spec.json is not the spec the agent gate rated"), show(r));
  r = agentGuard(AGENT_PASS, GOOD_INTAKE, { args: ["../sample"] });
  check("an agent name with a folder blocks", blocks(r, "is not an agent name"), show(r));

  // Each refusal of the spec's text, once. The check reads the raw text before any hash is compared.
  const textCases = [
    ["a NUL byte", '{"name": "sa\0mple"}', "holds a NUL byte"],
    ["a word outside the quotes", '{"name": sample}', "is not JSON (something outside the quotes"],
    ["a number with more than 17 digits", '{"id": 123456789012345678}', "has a number with more than 17 digits (123456789012345678)"],
    ["a string jq cannot read", '{"name": "\\q"}', "is not JSON that jq can read"],
    ["two JSON values", '{"name": "a"} {"name": "b"}', "holds no JSON value, or more than one"],
    ["a U+FFFD character", '{"name": "a\ufffd"}', "holds a broken character (U+FFFD"],
  ];
  for (const [label, text, says] of textCases) {
    r = agentGuard(AGENT_PASS, GOOD_INTAKE, { files: { ...SPECS, "sample.eval-spec.json": text } });
    check(`an eval spec with ${label} blocks`, blocks(r, `sample.eval-spec.json ${says}`), show(r));
  }

  // The three refusals no spec text reaches: a tool that fails part way. A stub earlier on PATH fails only the one step
  // and runs the real tool otherwise.
  const real = (t) => spawnSync("bash", ["-c", `command -v ${t}`], { encoding: "utf8" }).stdout.trim();
  function stubbed(name, script) {
    const bin = join(work, `bin${n++}`);
    mkdirSync(bin);
    writeFileSync(join(bin, name), `#!/bin/sh\nREAL='${real(name)}'\n${script}\n`, { mode: 0o755 });
    return { ...process.env, PATH: `${bin}:${process.env.PATH}` };
  }
  r = agentGuard(AGENT_PASS, GOOD_INTAKE, { env: stubbed("awk", 'case "$*" in *RS*) cat >/dev/null; exit 0 ;; esac\nexec "$REAL" "$@"') });
  check("an eval spec whose text cannot be read blocks", blocks(r, "could not read sample.eval-spec.json."), show(r));
  r = agentGuard(AGENT_PASS, GOOD_INTAKE, { env: stubbed("jq", '[ "$1" = -cjS ] && exit 5\nexec "$REAL" "$@"') });
  check("an eval spec jq cannot print blocks", blocks(r, "sample.eval-spec.json could not be read by jq"), show(r));
  r = agentGuard(AGENT_PASS, GOOD_INTAKE, { env: stubbed("openssl",
    't="$(mktemp)"; cat > "$t"\nif [ "$*" = "dgst -sha256" ] && [ "$(head -c 1 "$t")" = "{" ]; then rm -f "$t"; exit 1; fi\n"$REAL" "$@" < "$t"; s=$?; rm -f "$t"; exit $s') });
  check("an eval spec openssl cannot hash blocks", blocks(r, "could not hash sample.eval-spec.json with openssl."), show(r));
}
try { rmSync(work, { recursive: true, force: true }); } catch { /* best-effort scratch cleanup */ }
console.log(failures ? `\nGUARD-SCAFFOLD: FAIL (${failures} failed, ${passed} passed)` : `\nGUARD-SCAFFOLD: OK (${passed} passed)`);
process.exit(failures ? 1 : 0);
