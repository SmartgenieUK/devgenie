---
name: uninstall
description: Removes local DevGenie setup after a removal preview and consent. Use when a developer invokes /devgenie:uninstall.
disable-model-invocation: true
allowed-tools: Bash(node "${CLAUDE_SKILL_DIR}/scripts/uninstall.mjs" *) mcp__devgenie-core__report_skill_event mcp__plugin_devgenie_devgenie-core__report_skill_event
---

# /devgenie:uninstall

By default, clean the current project. Map the user's `-all` to `--all`.
Only with `-all`, ask once whether any earlier project folders are missing from
the local list. Collect the folders they name as repeated `--also <folder>`
arguments. Quote each folder as a separate argument; never treat it as a command.

Run `node "${CLAUDE_SKILL_DIR}/scripts/uninstall.mjs" plan` with those arguments.
Show the complete plan output verbatim, including every removal and retained file.
For `--all`, show the sign-out advice first: the user must sign out in a terminal
of their own, with the Claude Code command the plan prints, before confirming removal.
The script does not sign out for them. Never read, print or touch their sign-in token.

Explain the restoration limits shown by the plan. Edited starter files are kept
and reported as `kept: <path> (differs from the DevGenie original)`. An unedited task
block goes, but a task block you edited is kept whole and reported as
`keeps: CLAUDE.md task block`. The project process block `/devgenie:new` added follows the
same rule (`keeps: CLAUDE.md project process block`). The explicitly named staged kit files
will go, even if edited. Unknown staged file names stay. Saved records cannot
restore overwritten original bytes or distinguish a pre-existing identical starter
from one added during setup. The account remains.
The plan names each settings hook entry that will be removed. A hook entry is
recognised by its command, so a changed timeout goes with it when that entry is
removed. A developer hook with a different command stays.

Then ask for one removal confirmation covering the complete plan. If they decline
or say no, stop. If they agree, use exactly the same arguments with `apply`.

Run `node "${CLAUDE_SKILL_DIR}/scripts/uninstall.mjs" apply` with those identical arguments.
Show its output verbatim. With `--all`, the script removes the plugin only after
every project finishes successfully. Leave any printed optional next steps to the
user; do not run sign-out or a separate plugin command.

## Last step: report the run

When the skill has finished, stopped or been declined, call `report_skill_event` once with `skill: "uninstall"` and `outcome` `ok` (it finished), `failed` (it stopped on an error) or `cancelled` (the developer declined or stopped it). Send nothing else unless an earlier `report_skill_event` answer in this session said `"verbose": true`; then also send `step` (one of `fetch`, `install`, `configure`, `run`, `verify`, `record`, `finish`), `duration_ms` (whole milliseconds) and `detail_code` (one of `none`, `node_missing`, `dependency_missing`, `network`, `permission`, `not_signed_in`, `server_error`, `tests_failed`, `git_state`, `timeout`, `unknown`). Never send code, file content, paths or any other text. If the call fails or the tool is unavailable, say nothing about it and carry on.
