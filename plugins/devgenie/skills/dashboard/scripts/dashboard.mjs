#!/usr/bin/env node
// Local presentation of the shared readers' observations. No records are written.
import fs from "node:fs";
import path from "node:path";

// A colon before "//" is escaped too, so a recorded string that spells a URL renders the same but leaves no http/https reference in the page.
const escape = (value) => String(value).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]).replace(/:(?=\/\/)/g, "&#58;");
const fileCount = (files) => Array.isArray(files) ? files.length : files && typeof files === "object" ? Object.keys(files).length : "unavailable";
const healthy = (h) => h.state === "ok" && !h.malformed && !h.unsupported && !h.incompleteTail;
const warning = "Source incomplete/unavailable";
const cells = (values) => values.map((v) => `<td>${escape(v)}</td>`).join("");

function render(events, ownership) {
  const rows = events.rows; // rule: dashboard-all-rows
  const sources = Object.entries(events.health); // rule: dashboard-all-health
  const attention = sources.filter(([, h]) => !healthy(h));
  const practices = ownership.ok ? Object.entries(ownership.practices) : null;
  const needingAttention = attention.length + (ownership.health.state === "ok" ? 0 : 1);
  const summary = `Recorded events: ${rows.length}; recorded practices: ${practices ? practices.length : "unavailable"}; sources needing attention: ${needingAttention}`;
  const healthRows = sources.map(([name, h]) => `<tr>${cells([name, h.state, h.malformed, h.unsupported, h.incompleteTail, h.reason])}</tr>`).join("\n");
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
<h3>Ownership snapshot health</h3><table><thead><tr><th>Source</th><th>State</th><th>Reason</th></tr></thead><tbody><tr>${cells(["ownership.json", ownership.health.state, ownership.health.reason])}</tr></tbody></table>
<h2>Event history (${rows.length})</h2>${attention.length ? `<p>${warning}</p><ul>${attention.map(([name, h]) => `<li>${escape(name)}: ${escape(h.reason || h.state)}</li>`).join("")}</ul>` : ""}
${history || "<p>No supported events recorded in this snapshot.</p>"}
<h2>Ownership inventory</h2><p>Recorded ownership only; legacy or unrecorded installations may exist</p>
${ownership.health.state === "ok" ? "" : `<p>${warning}: ${escape(ownership.health.reason)}</p>`}
<p>Recorded practices: ${practices ? practices.length : "unavailable"}</p>
${practices?.length ? `<table><thead><tr><th>Practice</th><th>File count</th></tr></thead><tbody>${inventory}</tbody></table>` : `<p>${practices ? "No practices recorded in this snapshot" : "Recorded practices unavailable"}</p>`}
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
    if (typeof records.readEvents !== "function" || typeof records.readOwnership !== "function") throw new Error("The local records library is incomplete. Reinstall the plugin and try again.");
    const project = path.resolve(process.env.CLAUDE_PROJECT_DIR || process.cwd());
    const events = records.readEvents(project), ownership = records.readOwnership(project);
    const { html, summary } = render(events, ownership);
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
