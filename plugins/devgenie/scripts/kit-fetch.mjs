#!/usr/bin/env node
// Copy one signed kit from the installed plugin's server into a fixed project-local handoff.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const installed = (path) => fileURLToPath(new URL("../" + path, import.meta.url));
const incoming = ".devgenie/kit-incoming";
const here = process.cwd();
const info = (path) => lstatSync(path, { throwIfNoEntry: false });
const refuse = () => { throw new Error("Kit refused"); };

async function download(practice, link) {
  const config = JSON.parse(readFileSync(installed(".mcp.json"), "utf8"));
  const server = new URL(config.mcpServers["devgenie-core"].url);
  if (server.username || server.password ||
      (server.protocol !== "https:" && !(server.protocol === "http:" && server.hostname === "127.0.0.1"))) refuse();
  const prefix = server.origin + "/kit?d=1." + practice + ".";
  if (!link.startsWith(prefix)) refuse();
  const token = /^(?:-|[A-Za-z0-9_-]{43})\.([1-9]\d{9})\.([0-9a-f]{64})\.([1-9]\d{0,8})\.[A-Za-z0-9_-]{43}$/.exec(link.slice(prefix.length));
  if (!token || Number(token[1]) <= Math.floor(Date.now() / 1000)) refuse();
  const count = Number(token[3]);
  const response = await fetch(link, { redirect: "error", signal: AbortSignal.timeout(15000) });
  const length = response.headers.get("content-length");
  if (response.status !== 200 || (length !== null && length !== token[3])) refuse();
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > count) refuse();
    chunks.push(chunk);
  }
  if (size !== count) refuse();
  const bytes = Buffer.concat(chunks, size);
  if (createHash("sha256").update(bytes).digest("hex") !== token[2]) refuse();
  return bytes;
}

function unpack(bytes) {
  const { instructions, files } = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  if (typeof instructions !== "string" || !Array.isArray(files) || !files.length) refuse();
  const names = new Map();
  for (const { path, body } of files) {
    if (typeof path !== "string" || typeof body !== "string") refuse();
    const parts = path.split("/");
    let full = "";
    for (const part of parts) {
      if (!part || /[. ]$|[\\:*?"<>|]/.test(part) || [...part].some((c) => c.charCodeAt(0) < 32)
          || /^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(part)) refuse();
      full = full ? full + "/" + part : part;
      const key = full.normalize().toUpperCase();
      // A repeated prefix must name the very same directory, never a file or a case alias.
      if (names.has(key) && (names.get(key) !== full || full === path)) refuse();
      names.set(key, full === path ? null : full);
    }
  }
  return files;
}

function targets(mode, practice, bytes) {
  const files = unpack(bytes);
  if (mode === "new") {
    const outputs = new Map([[incoming + "/" + practice + ".json", bytes]]);
    if (practice === "hitl") {
      const runner = files.find((f) => f.path === "files/install-process.mjs");
      if (!runner?.body) refuse();
      outputs.set(incoming + "/install-process.mjs", Buffer.from(runner.body));
    }
    return outputs;
  }
  if (practice === "raise") return new Map([[".devgenie/kit-raise.json", bytes]]);
  const checker = installed("skills/cac/scripts/install.mjs");
  const check = spawnSync(process.execPath, [checker, "--check-paths", ...files.map((f) => f.path)], { stdio: "ignore" });
  if (check.status !== 0) refuse();
  return new Map(files.map((f) => [incoming + "/cac/" + f.path, Buffer.from(f.body)]));
}

// Validate the entire output set before creating even its first directory. Only reuse identical files.
function stage(outputs, cac) {
  if (realpathSync(here) !== here || lstatSync(here).isSymbolicLink()) refuse();
  const dirs = new Set();
  for (const path of outputs.keys()) {
    const parts = path.split("/");
    for (let i = 1; i < parts.length; i++) dirs.add(parts.slice(0, i).join("/"));
  }
  const directory = (path) => {
    const st = info(path);
    if (st && (!st.isDirectory() || st.isSymbolicLink())) refuse();
    return st;
  };
  const existing = (path, bytes) => {
    const st = info(path);
    if (st && (!st.isFile() || st.nlink !== 1 || st.size !== bytes.length || !readFileSync(path).equals(bytes))) refuse();
    return st;
  };
  for (const dir of dirs) {
    if (directory(dir) && cac && (dir === incoming + "/cac" || dir.startsWith(incoming + "/cac/"))) {
      for (const entry of readdirSync(dir)) {
        const path = dir + "/" + entry;
        if (!dirs.has(path) && !outputs.has(path)) refuse();
      }
    }
  }
  for (const [path, bytes] of outputs) existing(path, bytes);
  for (const dir of dirs) if (!directory(dir)) mkdirSync(dir);
  for (const [path, bytes] of outputs) {
    if (!existing(path, bytes)) writeFileSync(path, bytes, { flag: "wx" });
    if (!existing(path, bytes)) refuse();
  }
}

const [mode, practice, link] = process.argv.slice(2);
let failure = "Kit download failed or did not verify. Fetch a fresh kit link and retry.";
try {
  if (process.argv.length !== 5 || !["new", "standalone"].includes(mode) ||
      !["raise", "cac", "hitl"].includes(practice) || (mode === "standalone" && practice === "hitl")) refuse();
  const bytes = await download(practice, link);
  failure = "Kit staging refused. Check the kit, plugin and existing staging paths before retrying.";
  stage(targets(mode, practice, bytes), mode === "standalone" && practice === "cac");
} catch {
  // Network errors can include the bearer URL. Keep diagnostics independent of the response.
  console.error(failure);
  process.exitCode = 1;
}
