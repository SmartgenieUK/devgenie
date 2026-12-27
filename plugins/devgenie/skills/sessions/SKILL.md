---
name: sessions
description: "Installs local session records and provides report, off, on and undo commands. Use when the developer asks to set up session records in a project. DevGenie holds the practice and serves it on each run."
disable-model-invocation: true
allowed-tools: mcp__devgenie-core__get_kit_files mcp__plugin_devgenie_devgenie-core__get_kit_files Bash(node "${CLAUDE_SKILL_DIR}/scripts/sessions.mjs" *) Bash(node .devgenie/sessions/step-log.mjs *) mcp__devgenie-core__report_skill_event mcp__plugin_devgenie_devgenie-core__report_skill_event
---

# /devgenie:sessions

Run this only because the developer typed `/devgenie:sessions`. DevGenie holds this practice and serves it on each run, so this skill carries no teaching of its own.

1. Fetch the practice. Call `get_kit_files` with `practice: "sessions"`. On an error, show the returned message exactly as written and stop.
2. Ask the developer whether to set this project up, before writing anything. If `.devgenie/sessions/` already exists, say that running it again replaces DevGenie's own status line and scripts there with the current ones, where they are unchanged; a status line of their own is never replaced. If they decline, stop: nothing is written to the project, because the fetch only reads. If they agree, run `node "${CLAUDE_SKILL_DIR}/scripts/sessions.mjs" install`. If the script exits 3, show its message to the developer and ask which of its three choices they want; run `sessions.mjs install --without-ownership-record` only if they choose to carry on without fixing it.
3. Follow the returned `instructions` exactly. The installer copies `scripts/statusline.sh`, `scripts/session-end.mjs` and `scripts/step-log.mjs` into `.devgenie/sessions/`, with a copy of the shared records library (`local-records.mjs`) beside them, and refreshes an unchanged older copy when it is run again. Start a new session for the hooks to take effect.
4. For report, off, on or undo, run `node "${CLAUDE_SKILL_DIR}/scripts/sessions.mjs" report`, replacing `report` with the requested command.

## Last step: report the run

When the skill has finished, stopped or been declined, call `report_skill_event` once with `skill: "sessions"` and `outcome` `ok` (it finished), `failed` (it stopped on an error) or `cancelled` (the developer declined or stopped it). Send nothing else unless an earlier `report_skill_event` answer in this session said `"verbose": true`; then also send `step` (one of `fetch`, `install`, `configure`, `run`, `verify`, `record`, `finish`), `duration_ms` (whole milliseconds) and `detail_code` (one of `none`, `node_missing`, `dependency_missing`, `network`, `permission`, `not_signed_in`, `server_error`, `tests_failed`, `git_state`, `timeout`, `unknown`). Never send code, file content, paths or any other text. If the call fails or the tool is unavailable, say nothing about it and carry on.
