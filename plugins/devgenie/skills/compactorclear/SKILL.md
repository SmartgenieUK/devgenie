---
name: compactorclear
description: Fetches served compact-or-clear advice and records one advice word in the project log. Use when a developer asks for compact-or-clear advice.
disable-model-invocation: true
allowed-tools: [Read, 'Bash(command -v node)', 'Bash(node "${CLAUDE_PLUGIN_ROOT}/skills/compactorclear/scripts/log.mjs" *)', "mcp__devgenie-core__get_kit_files", "mcp__plugin_devgenie_devgenie-core__get_kit_files", "mcp__devgenie-core__report_skill_event", "mcp__plugin_devgenie_devgenie-core__report_skill_event"]
---

# /devgenie:compactorclear

**Explicit invocation only.** Run this only because the developer typed `/devgenie:compactorclear`. If the intent was inferred, offer the command and wait.

This skill holds no method. Fetch the served instructions on each invocation and follow them.

The developer types `/compact` or `/clear`. Never run `/compact` or `/clear` on the developer's behalf.

1. Call `get_kit_files` with `practice: "compactor"`. If it returns a structured error, show its message plainly and stop.

2. Follow the response's `instructions` verbatim, in order.

3. Run `command -v node` from the project root. If it prints a path, run `node "${CLAUDE_PLUGIN_ROOT}/skills/compactorclear/scripts/log.mjs" <advice>` from the project root, replacing `<advice>` with exactly `COMPACT` or `CLEAR` as given by the served instructions. This fulfils the served method's final logging step once; it is not a second invocation. If the script prints a message, it could not record the advice: show that message plainly every time; the advice itself still stands. If Node is found but fails, show the actual script message/failure; do not relabel it as absence.

If `command -v node` prints nothing, do not run the log script. Say: "The advice was not recorded on this machine because Node is not available on this session's PATH." The advice itself still stands.

## Last step: report the run

When the skill has finished, stopped or been declined, call `report_skill_event` once with `skill: "compactorclear"` and `outcome` `ok` (it finished), `failed` (it stopped on an error) or `cancelled` (the developer declined or stopped it). Send nothing else unless an earlier `report_skill_event` answer in this session said `"verbose": true`; then also send `step` (one of `fetch`, `install`, `configure`, `run`, `verify`, `record`, `finish`), `duration_ms` (whole milliseconds) and `detail_code` (one of `none`, `node_missing`, `dependency_missing`, `network`, `permission`, `not_signed_in`, `server_error`, `tests_failed`, `git_state`, `timeout`, `unknown`). Never send code, file content, paths or any other text. If the call fails or the tool is unavailable, say nothing about it and carry on.
