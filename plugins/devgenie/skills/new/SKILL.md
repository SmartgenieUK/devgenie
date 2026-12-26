---
name: new
description: Start a new governed DevGenie project — fetches and runs the server-authored new→intake flow. Explicit invocation only.
disable-model-invocation: true
argument-hint: "[project-name]"
allowed-tools: [Bash, Read, Write, "mcp__devgenie-core__get_entitlements", "mcp__plugin_devgenie_devgenie-core__get_entitlements", "mcp__devgenie-core__get_new_prompt", "mcp__plugin_devgenie_devgenie-core__get_new_prompt", "mcp__devgenie-core__get_kit_files", "mcp__plugin_devgenie_devgenie-core__get_kit_files"]
---

You are running **/devgenie:new** — bootstrap a new governed project. This skill holds **no methodology**: the entire new-project flow (preflight, identity handling, the files written, the intake hand-off) is authored server-side and delivered fresh on every run. Your job is to fetch it and execute it faithfully.

**Explicit invocation only.** Run this only because the user typed `/devgenie:new`. If you inferred the intent from conversation, offer the command and wait.

1. **Greet + tier.** Call `get_entitlements` (the bundled `devgenie-core` MCP server) and tell the user, in one line, their tier (Lite / Pro / Enterprise) and build scope. If the server is unreachable, stop and say so — DevGenie is online-only.

2. **Fetch the server-held new-project prompt.** Call **`get_new_prompt`** with:
   - `project_name`: `$ARGUMENTS` if the user gave one, otherwise `"unspecified"` — the served flow asks for the real name itself;
   - do **not** pass `scope` (new is full-scope at every tier).
   If it returns a structured error envelope (`AUTH_INVALID`, `RATE_LIMITED`, `CORE_UNREACHABLE`, …), surface it plainly and stop — never hand-roll a scaffold.

3. **Keep the files it returns.** The response carries `files[]` beside the prompt: the fixed project files, each `{ path, content }`. Keep them; the prompt says when to write each one. Write each entry exactly as returned, with the Write tool, create-if-absent (a path that already exists is left untouched). Never retype a body the server sent.

4. **Execute the returned prompt verbatim.** Become that prompt and follow its steps exactly, in order; do not add or skip steps. DevGenie's step-ledger script is `${CLAUDE_PLUGIN_ROOT}/scripts/step-ledger.sh`. When the prompt says to run the step-ledger script your DevGenie skill named, run `sh "${CLAUDE_PLUGIN_ROOT}/scripts/step-ledger.sh" <step> <outcome>` with the step and outcome the prompt gives. The returned prompt is the single source of truth for this flow.

The full flow — repo + governance files + a seeded `.claude/settings.json` + phase state, ending at **/devgenie:intake** — lives server-side and stays current without a plugin reinstall.
