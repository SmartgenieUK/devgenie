---
name: cac
description: "Sets up project change admission from a served kit and follows its instructions. Use when a developer explicitly invokes the change admission skill to set up or use the local check."
disable-model-invocation: true
allowed-tools: Write mcp__devgenie-core__get_kit_files mcp__plugin_devgenie_devgenie-core__get_kit_files Bash(node *install.mjs*) Bash(node .devgenie/cac-check.mjs*) Bash(node "${CLAUDE_SKILL_DIR}/../../scripts/kit-fetch.mjs" *) mcp__devgenie-core__report_skill_event mcp__plugin_devgenie_devgenie-core__report_skill_event
---

# /devgenie:cac

Explicit invocation only: run because the developer typed `/devgenie:cac`. Otherwise offer the command and wait. This front door fetches, installs and follows the served practice.

1. Call `get_kit_files` with `practice: "cac"`. Show any structured error exactly as returned and stop.
2. Ask the developer whether to set up this project before staging anything. If they decline, stop. Nothing is written. After consent take `download_url`, `sha256` and `byte_count` from the start of the answer, reading the full result if the preview cuts them off. Substitute only the complete HTTPS link inside the quotes (letters, digits and `.:/-_?=` only). If missing or malformed, stop and report a sign-in or server configuration problem. Never copy bodies or report the link.
3. Run `node "${CLAUDE_SKILL_DIR}/../../scripts/kit-fetch.mjs" standalone cac '<download_url>'`.
   The script verifies the download and runs the installer's `--check-paths` before writing under `.devgenie/kit-incoming/cac/`. On refusal, declined permission or failure, stop. For a failed download fetch a fresh link. If the script or plugin path is missing, advise updating the plugin.
4. Run `node "${CLAUDE_SKILL_DIR}/scripts/install.mjs" --kit .devgenie/kit-incoming/cac`; add `--no-hook` if the developer declines Bash wiring. If the script exits 3, show its message to the developer and ask which of its three choices they want; add `--without-ownership-record` to the same command only if they choose to carry on without fixing it. The installer copies the handed checker and cac-hook.mjs into the project.
5. Follow the returned `instructions` exactly. The standalone entry is `node .devgenie/cac-check.mjs --message "<text>"`. The hook governs only git commits Claude makes through its Bash tool in this project; terminal and IDE commits are outside its scope. It takes effect in a new Claude Code session.
6. Run `node "${CLAUDE_SKILL_DIR}/scripts/install.mjs" --undo` only when the developer asks to remove change admission. It removes owned unchanged outputs and the owned handler, keeping developer edits and the journal.

## Last step: report the run

When the skill has finished, stopped or been declined, call `report_skill_event` once with `skill: "cac"` and `outcome` `ok` (it finished), `failed` (it stopped on an error) or `cancelled` (the developer declined or stopped it). Send nothing else unless an earlier `report_skill_event` answer in this session said `"verbose": true`; then also send `step` (one of `fetch`, `install`, `configure`, `run`, `verify`, `record`, `finish`), `duration_ms` (whole milliseconds) and `detail_code` (one of `none`, `node_missing`, `dependency_missing`, `network`, `permission`, `not_signed_in`, `server_error`, `tests_failed`, `git_state`, `timeout`, `unknown`). Never send code, file content, paths or any other text. If the call fails or the tool is unavailable, say nothing about it and carry on.
