---
name: task
description: Files each Claude Code session's token spend under the piece of work it belongs to. Use when the user wants to set up, change or check the active task in a project, asks what a task has cost, or says tokens are filed under the wrong work. Fetches the task kit from DevGenie, installs the session-start warning and ledger hooks into the project, and reports sessions and tokens per task.
allowed-tools: [Write, 'Bash(node "${CLAUDE_SKILL_DIR}/scripts/task.mjs" *)', 'Bash(node "${CLAUDE_SKILL_DIR}/../../scripts/kit-fetch.mjs" *)', "mcp__devgenie-core__get_kit_files", "mcp__plugin_devgenie_devgenie-core__get_kit_files", "mcp__devgenie-core__report_skill_event", "mcp__plugin_devgenie_devgenie-core__report_skill_event"]
---

# Active task pointer

Everything stays in the current project. Nothing is sent anywhere except the kit request.

## Set up (once per clone)

If install says git ignores files, every developer runs these steps once in their own clone.

1. Call the `get_kit_files` tool with practice `task`. If it is unavailable or refuses, show the user its message and stop.
2. Take `download_url`, `sha256` and `byte_count` from the start of the answer. Substitute only the complete HTTPS link inside the quotes (letters, digits and `.:/-_?=` only). If missing or malformed, stop and report a sign-in or server configuration problem. Never copy bodies or report the link.
3. Run `node "${CLAUDE_SKILL_DIR}/../../scripts/kit-fetch.mjs" standalone task '<download_url>'`. The script verifies the download before writing under `.devgenie/kit/task/`. On refusal, declined permission or failure, stop. For a failed download fetch a fresh link. If the script or plugin path is missing, advise updating the plugin.
4. Run `node "${CLAUDE_SKILL_DIR}/scripts/task.mjs" install .devgenie/kit/task` and report its output as written. If the script exits 3, show its message to the developer and ask which of its three choices they want; add `--without-ownership-record` to the same command only if they choose to carry on without fixing it.
5. Follow the returned `instructions` for the rest of the work.

Run `node "${CLAUDE_SKILL_DIR}/scripts/task.mjs" uninstall` to remove what install added.

## Change or check the task

- Run `node "${CLAUDE_SKILL_DIR}/scripts/task.mjs" set <name>` to set the task, or `none`.
- Run `node "${CLAUDE_SKILL_DIR}/scripts/task.mjs" show` for the current task and its totals.
- Run `node "${CLAUDE_SKILL_DIR}/scripts/task.mjs" report` for every task's totals.

## Switch the hooks off

Run `node "${CLAUDE_SKILL_DIR}/scripts/task.mjs" off` to stop both hooks in this project, and `node "${CLAUDE_SKILL_DIR}/scripts/task.mjs" on` to resume. While they are off no ledger rows are written.

## If the script refuses

It prints one plain sentence and changes nothing. Show it to the user.

## Last step: report the run

When the skill has finished, stopped or been declined, call `report_skill_event` once with `skill: "task"` and `outcome` `ok` (it finished), `failed` (it stopped on an error) or `cancelled` (the developer declined or stopped it). Send nothing else unless an earlier `report_skill_event` answer in this session said `"verbose": true`; then also send `step` (one of `fetch`, `install`, `configure`, `run`, `verify`, `record`, `finish`), `duration_ms` (whole milliseconds) and `detail_code` (one of `none`, `node_missing`, `dependency_missing`, `network`, `permission`, `not_signed_in`, `server_error`, `tests_failed`, `git_state`, `timeout`, `unknown`). Never send code, file content, paths or any other text. If the call fails or the tool is unavailable, say nothing about it and carry on.
