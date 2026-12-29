---
name: coarch
description: Starts this session as the architect window of two-window working, fetching the role's instructions and the brief starter files from DevGenie and installing the starters in the project. Use when a developer wants to plan a change, write or issue a brief, or review a returned brief.
disable-model-invocation: true
argument-hint: "[what you want to work on]"
allowed-tools: [Read, Write, 'Bash(node "${CLAUDE_PLUGIN_ROOT}/skills/coarch/scripts/briefs.mjs" *)', 'Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/kit-fetch.mjs" *)', "mcp__devgenie-core__get_kit_files", "mcp__plugin_devgenie_devgenie-core__get_kit_files", "mcp__devgenie-core__report_skill_event", "mcp__plugin_devgenie_devgenie-core__report_skill_event"]
---

# /devgenie:coarch

This skill holds no instructions of its own. It fetches them from DevGenie, installs the starter files they come
with, and hands the session over to them.

1. Call `get_kit_files` (the bundled `devgenie-core` MCP server) with `practice: "coarch"`. If it returns an error
   envelope (`AUTH_INVALID`, `UPGRADE_REQUIRED`, `CORE_UNREACHABLE` and the like), show its message as written and
   stop; run `/devgenie:setup` if the developer is not signed in.
2. Take `download_url`, `sha256` and `byte_count` from the start of the answer. Substitute only the complete HTTPS link
   inside the quotes (letters, digits and `.:/-_?=` only). If missing or malformed, stop and report a sign-in or
   server configuration problem. Never copy bodies or report the link.
3. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/kit-fetch.mjs" standalone coarch '<download_url>'` from the project root.
   The script verifies the download before saving `.devgenie/kit/coarch.json`. On refusal, declined permission or
   failure, stop. For a failed download fetch a fresh link. If the script or plugin path is missing, advise updating
   the plugin.
4. Run `node "${CLAUDE_PLUGIN_ROOT}/skills/coarch/scripts/briefs.mjs" install .devgenie/kit/coarch.json` from the project root. It writes each file the kit names that is not there yet, keeps existing files, records the whole result in `.devgenie/ownership.json` and removes the fetched input after success. Tell the developer if it created anything. If the script exits 3, show its message to the developer and ask which of its three choices they want; add `--without-ownership-record` to the same command only if they choose to carry on without fixing it.
5. Follow the result's `instructions` for the rest of this session; they define the role. If the developer gave a
   topic with the command (`$ARGUMENTS`), pass it on as the first thing to work on.
6. When the instructions say `briefs set <brief> <status>`, run
   `node "${CLAUDE_PLUGIN_ROOT}/skills/coarch/scripts/briefs.mjs" set <brief> <status>` from the project root.

To take the starter files out again, run
`node "${CLAUDE_PLUGIN_ROOT}/skills/coarch/scripts/briefs.mjs" remove .devgenie/kit/coarch.json`: it deletes only
the unchanged brief template and index, reading ownership first even after the fetched input is consumed, or the saved kit for older installs. It removes the coarch ownership entry and any project legacy kit input, and keeps edited starters, your briefs and `.devgenie/briefs.jsonl`.

## Last step: report the run

When the skill has finished, stopped or been declined, call `report_skill_event` once with `skill: "coarch"` and `outcome` `ok` (it finished), `failed` (it stopped on an error) or `cancelled` (the developer declined or stopped it). Send nothing else unless an earlier `report_skill_event` answer in this session said `"verbose": true`; then also send `step` (one of `fetch`, `install`, `configure`, `run`, `verify`, `record`, `finish`), `duration_ms` (whole milliseconds) and `detail_code` (one of `none`, `node_missing`, `dependency_missing`, `network`, `permission`, `not_signed_in`, `server_error`, `tests_failed`, `git_state`, `timeout`, `unknown`). Never send code, file content, paths or any other text. If the call fails or the tool is unavailable, say nothing about it and carry on.
