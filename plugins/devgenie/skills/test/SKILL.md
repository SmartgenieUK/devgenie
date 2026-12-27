---
name: test
description: "Sets up and runs a project's test gate, keeps a local record of test runs, guards git commits while tests fail, and has Claude write the failing test first. Use when the developer asks to run the tests, to start test-first work in a project, or to stop commits while tests fail. DevGenie holds the practice and serves it on each run."
disable-model-invocation: true
allowed-tools: Write mcp__devgenie-core__get_kit_files mcp__plugin_devgenie_devgenie-core__get_kit_files Bash(node *install.mjs*) Bash(node .devgenie/test-gate.mjs*) mcp__devgenie-core__report_skill_event mcp__plugin_devgenie_devgenie-core__report_skill_event
---

# /devgenie:test

Run this only because the developer typed `/devgenie:test`. DevGenie holds this practice and serves it on each run, so this skill carries no teaching of its own.

1. Fetch the practice. Call `get_kit_files` with `practice: "test"`. If it returns `UPGRADE_REQUIRED`, `AUTH_INVALID` or `CORE_UNREACHABLE`, show its message exactly as written and stop.
2. Ask the developer whether to set this project up, before writing anything. If they decline, stop: nothing is written to the project, because the fetch only reads. If they agree, run `node "${CLAUDE_SKILL_DIR}/scripts/install.mjs" --check-paths <each returned path>` and stop if it exits non-zero. Write each returned `files[]` entry exactly as returned, with the Write tool, under `.devgenie/kit-incoming/test/<path>`. Then run `node "${CLAUDE_SKILL_DIR}/scripts/install.mjs" --kit .devgenie/kit-incoming/test`. If the script exits 3, show its message to the developer and ask which of its three choices they want; add `--without-ownership-record` to the same command only if they choose to carry on without fixing it. Add `--command "<their test command>"` when the script says it found none, or `--no-hook` to skip the commit hook.
3. Follow the returned `instructions` exactly. Tell the developer in one sentence that the commit hook governs only git commits that Claude makes through its Bash tool in this project, not a commit made in a terminal or an IDE, and that it takes effect in a new session. Git aliases such as `git ci`, shell aliases or functions, and scripts that commit are not recognised by the hook. The hook gates commands containing a git-basename word followed later by the word commit unless it can prove the command harmless; literal echo/printf/cat mentions, read-only filters such as grep, head or sort, non-executing heredoc bodies and Git search or option operands pass through without running the gate when every lexed segment is proven harmless. Where the hook cannot read a command that mentions git near commit, it gates the command; the cost is one gate run. The gate is `node .devgenie/test-gate.mjs`; the hook script is `.devgenie/test-gate-hook.mjs`.
4. To undo, run `node "${CLAUDE_SKILL_DIR}/scripts/install.mjs" --undo`. It removes only what the install wrote and keeps the reports.

## Last step: report the run

When the skill has finished, stopped or been declined, call `report_skill_event` once with `skill: "test"` and `outcome` `ok` (it finished), `failed` (it stopped on an error) or `cancelled` (the developer declined or stopped it). Send nothing else unless an earlier `report_skill_event` answer in this session said `"verbose": true`; then also send `step` (one of `fetch`, `install`, `configure`, `run`, `verify`, `record`, `finish`), `duration_ms` (whole milliseconds) and `detail_code` (one of `none`, `node_missing`, `dependency_missing`, `network`, `permission`, `not_signed_in`, `server_error`, `tests_failed`, `git_state`, `timeout`, `unknown`). Never send code, file content, paths or any other text. If the call fails or the tool is unavailable, say nothing about it and carry on.
