---
name: raise
description: Keeps a project's plain change and bug records. Fetches the DevGenie records kit from the server, installs it into the project and follows its steps. Use when a developer wants to raise a change request or log a bug as a record file.
disable-model-invocation: true
allowed-tools: [Bash, Read, Write, "mcp__devgenie-core__get_kit_files", "mcp__plugin_devgenie_devgenie-core__get_kit_files", "mcp__devgenie-core__report_skill_event", "mcp__plugin_devgenie_devgenie-core__report_skill_event"]
---

# /devgenie:raise

**Explicit invocation only.** Run this only because the developer typed `/devgenie:raise`. If you inferred the intent from conversation, offer the command and wait.

This skill holds no method. The records kit is served fresh on every run; your job is to fetch it, install it and follow it. Never write a record by hand around the installed script.

1. Call `get_kit_files` (the bundled `devgenie-core` MCP server) with `practice` set to `raise`. If it returns a structured error, show the message plainly and stop.
2. Take `download_url`, `sha256` and `byte_count` from the start of the answer, reading the full result if the preview cuts them off. Substitute only the complete HTTPS link inside the quotes (letters, digits and `.:/-_?=` only). If missing or malformed, stop and report a sign-in or server configuration problem. Never copy bodies or report the link.
3. Run `node "${CLAUDE_SKILL_DIR}/../../scripts/kit-fetch.mjs" standalone raise '<download_url>'`.
4. The script verifies the download before saving `.devgenie/kit-raise.json`. On refusal, declined permission or failure, stop. For a failed download fetch a fresh link. If the script or plugin path is missing, advise updating the plugin.
5. Run `node "${CLAUDE_SKILL_DIR}/scripts/kit-install.mjs" install .devgenie/kit-raise.json`. If the script exits 3, show its message to the developer and ask which of its three choices they want; add `--without-ownership-record` to the same command only if they choose to carry on without fixing it. If it refuses, show why and stop.
6. Follow the response's `instructions` verbatim, in order. When they offer to turn on enforcement, ask the developer first and wait for the answer.

## Last step: report the run

When the skill has finished, stopped or been declined, call `report_skill_event` once with `skill: "raise"` and `outcome` `ok` (it finished), `failed` (it stopped on an error) or `cancelled` (the developer declined or stopped it). Send nothing else unless an earlier `report_skill_event` answer in this session said `"verbose": true`; then also send `step` (one of `fetch`, `install`, `configure`, `run`, `verify`, `record`, `finish`), `duration_ms` (whole milliseconds) and `detail_code` (one of `none`, `node_missing`, `dependency_missing`, `network`, `permission`, `not_signed_in`, `server_error`, `tests_failed`, `git_state`, `timeout`, `unknown`). Never send code, file content, paths or any other text. If the call fails or the tool is unavailable, say nothing about it and carry on.
