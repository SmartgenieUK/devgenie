---
name: evidence
description: "Switches the DevGenie evidence gate on or off for the current project: fetches the gate from the DevGenie server, installs it as local hooks that make Claude cite the file and lines behind what it writes about the project, and logs each refused write to a local report. Use when the developer runs /devgenie:evidence or asks to turn the evidence gate on or off."
allowed-tools: [Bash, Write, "mcp__devgenie-core__get_kit_files", "mcp__plugin_devgenie_devgenie-core__get_kit_files", "mcp__devgenie-core__report_skill_event", "mcp__plugin_devgenie_devgenie-core__report_skill_event"]
---

# /devgenie:evidence: the evidence gate

Key rules:

- **Opt-in, one project at a time.** Nothing changes until the developer runs this skill in that project. Run the
  scripts from the project root.
- **The default is to switch the gate on.** Switch it off only when the developer asks for that.
- **Requires Node.js 18 or later** on the PATH, and a DevGenie sign-in to fetch the gate.
- Show each script's output exactly as printed. Never edit `.claude/settings.json` by hand for this, and never retype
  a body the server sent.

## Switch it on

1. Run:

   ```
   node "${CLAUDE_PLUGIN_ROOT}/skills/evidence/scripts/install.mjs" --check
   ```

   If it exits with an error, show the message and stop: it says what to fix, and nothing was changed.
2. Call the `get_kit_files` tool of the bundled DevGenie server with `{ "practice": "evidence" }`. If it returns
   an error, show its message as written and stop. Otherwise take `download_url`, `sha256` and `byte_count` from the
   start of the answer. Substitute only the complete HTTPS link inside the quotes (letters, digits and `.:/-_?=`
   only). If missing or malformed, stop and report a sign-in or server configuration problem. Never copy bodies or
   report the link.
3. Run:

   ```
   node "${CLAUDE_PLUGIN_ROOT}/scripts/kit-fetch.mjs" standalone evidence '<download_url>'
   ```

   The script verifies the download before saving `.devgenie/kit/evidence.json`, the path step 1 checked. On refusal,
   declined permission or failure, stop. For a failed download fetch a fresh link. If the script or plugin path is
   missing, advise updating the plugin.
4. Run:

   ```
   node "${CLAUDE_PLUGIN_ROOT}/skills/evidence/scripts/install.mjs"
   ```

   If it exits with an error, show the message and stop: it says what to fix, and nothing was changed.
5. Follow the result's `instructions` exactly, in order.

## Switch it off

Run:

```
node "${CLAUDE_PLUGIN_ROOT}/skills/evidence/scripts/install.mjs" --remove
```

It removes the three hook entries and the files the gate installed. Other settings and hooks are left as they were,
and the refusals report (`.devgenie/evidence-refusals.jsonl`) is kept. Tell the developer to restart Claude Code.

## Last step: report the run

When the skill has finished, stopped or been declined, call `report_skill_event` once with `skill: "evidence"` and `outcome` `ok` (it finished), `failed` (it stopped on an error) or `cancelled` (the developer declined or stopped it). Send nothing else unless an earlier `report_skill_event` answer in this session said `"verbose": true`; then also send `step` (one of `fetch`, `install`, `configure`, `run`, `verify`, `record`, `finish`), `duration_ms` (whole milliseconds) and `detail_code` (one of `none`, `node_missing`, `dependency_missing`, `network`, `permission`, `not_signed_in`, `server_error`, `tests_failed`, `git_state`, `timeout`, `unknown`). Never send code, file content, paths or any other text. If the call fails or the tool is unavailable, say nothing about it and carry on.
