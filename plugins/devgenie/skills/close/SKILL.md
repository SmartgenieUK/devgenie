---
name: close
description: Closes a work session using fetched instructions and a local script. Use when a developer invokes the close command to wind down work.
disable-model-invocation: true
argument-hint: "[task]"
allowed-tools: [Read, 'Bash(command -v node)', 'Bash(GIT_OPTIONAL_LOCKS=0 git status --porcelain -z --untracked-files=all)', 'Bash(node "${CLAUDE_PLUGIN_ROOT}/skills/close/scripts/close.mjs" *)', "mcp__devgenie-core__get_kit_files", "mcp__plugin_devgenie_devgenie-core__get_kit_files", "mcp__devgenie-core__report_skill_event", "mcp__plugin_devgenie_devgenie-core__report_skill_event"]
---

# /devgenie:close

1. Call `get_kit_files` with `practice: "close"`. If it returns an error envelope, show its message as written and
   stop; run `/devgenie:setup` if the developer is not signed in.
2. From the project root, run `command -v node`. If it prints a path, Node is on this session's PATH: run
   `node "${CLAUDE_PLUGIN_ROOT}/skills/close/scripts/close.mjs" check` from the project root. If Node was found and check
   fails, show its actual failure and stop. Do not relabel this as absence.

If it prints nothing, Node is absent. Say these two sentences as written:

> The close is not recorded on this machine because Node is not available on this session's PATH.
> The task pointer operation is not available; the task pointer is unchanged.

When Node is absent, use Read on the project's `CLAUDE.md`. Accept `ACTIVE TASK:` or `ACTIVE TASK POINTER:` case-insensitively, horizontal whitespace then the task name: the first run of letters, digits, `.`, `_` and `-`, which ends at the first other character, so markup such as `**` after it is not part of the name. Explain no pointer, a missing file or an actual read failure honestly. Run this separate read-only command:

```sh
GIT_OPTIONAL_LOCKS=0 git status --porcelain -z --untracked-files=all
```

Interpret NUL porcelain entries: destination first, consume a rename/copy's following source record, count entries rather than physical lines, and show at most five destination paths. Explain missing Git, a non-repository or any other failure.

3. Follow the result's `instructions`. Pass on `$ARGUMENTS` if supplied.
4. With Node on PATH, when the instructions say `close check`, run
   `node "${CLAUDE_PLUGIN_ROOT}/skills/close/scripts/close.mjs" check` from the project root.
5. With Node on PATH, when the instructions say `close log <task|none> <finished|unfinished> [next-task]`, run
   `node "${CLAUDE_PLUGIN_ROOT}/skills/close/scripts/close.mjs" log <task|none> <finished|unfinished> [next-task]`
   from the project root.

With no Node, never invoke close log or the task setter, and never change CLAUDE.md. The task pointer is unchanged, including when a next task was supplied. Retain the two sentences above and follow the fetched instructions.

## Last step: report the run

When the skill has finished, stopped or been declined, call `report_skill_event` once with `skill: "close"` and `outcome` `ok` (it finished), `failed` (it stopped on an error) or `cancelled` (the developer declined or stopped it). Send nothing else unless an earlier `report_skill_event` answer in this session said `"verbose": true`; then also send `step` (one of `fetch`, `install`, `configure`, `run`, `verify`, `record`, `finish`), `duration_ms` (whole milliseconds) and `detail_code` (one of `none`, `node_missing`, `dependency_missing`, `network`, `permission`, `not_signed_in`, `server_error`, `tests_failed`, `git_state`, `timeout`, `unknown`). Never send code, file content, paths or any other text. If the call fails or the tool is unavailable, say nothing about it and carry on.
