---
name: setup
description: "Idempotent first-run preflight for DevGenie (/devgenie:setup). Checks the Claude Code version, reports each dependency honestly (never 'missing' for something installed-but-stale), detects a stale session that needs a restart, tells you how to sign in with Claude Code's own /mcp Authenticate, then confirms your account resolves against the server. Safe to re-run; holds no methodology and never handles a credential itself."
disable-model-invocation: true
allowed-tools: [Bash, "mcp__devgenie-core__get_entitlements", "mcp__plugin_devgenie_devgenie-core__get_entitlements"]
---

# /devgenie:setup — get a new machine ready for DevGenie

**Explicit invocation only.** Run this when the user typed `/devgenie:setup`. It is **idempotent** — safe to re-run any number of times; every check re-runs and the environment converges. It is **platform-detecting** (Windows / macOS / Linux) with **no OS, provider, or device switches**: DevGenie runs wherever Claude Code runs, and only there.

This command holds **no methodology**. Its whole job is to turn "it didn't work" into a named, actionable state before you hit a wall four commands deep.

## Step 1 — Run the environment preflight

```
sh "${CLAUDE_PLUGIN_ROOT}/skills/setup/setup.sh"
```

Show its output verbatim, then act on the named state — do **not** paper over it. The output ends with how to sign in: Claude Code signs you in to DevGenie itself, through `/mcp`.

- **`version-too-old` / `version-unknown`** — stop. Tell the user to update Claude Code to **≥ v2.1.154** and re-run `/devgenie:setup`. Never assume the version is fine.
- **`missing-deps`** — show the practice limitations and install guidance, then continue to Step 2. The named tool(s) were not found in checked locations; the output prints Node’s install route when needed. Keep those limitations visible; do not call the environment ready.
- **`needs-restart`** — show the practice limitations and restart guidance, then continue to Step 2. The tool is installed but not visible to **this** session (a stale PATH). Tell the user to **restart Claude Code** and re-run — **do not** tell them to reinstall. Keep those limitations visible; do not call the environment ready.
- **`ready`** — the environment is good; continue to Step 2.

## Step 2 — Confirm you are signed in

Only on `ready`, `missing-deps` or `needs-restart`. Call the **`get_entitlements`** MCP tool once (it takes no credential argument — identity is resolved server-side from the sign-in).

- **On success** — on `ready`, if the result's `deferred_notice` is not empty, show it to the user exactly as written (the server names the plan and what it includes); otherwise say "DevGenie is ready — you're on the **<tier>** plan." Never name a plan the server did not name. Then give the next step: run `/devgenie:new` in the folder for your project. Onboarding is done. On `missing-deps` or `needs-restart`, show the server's notice/tier without claiming environment readiness, retain the practice limitations, and say `/devgenie:new` is the next step after its node/jq/openssl requirements are met. Never invoke it. **Update notice (every success):** If the result's `latest_plugin_version` is three numbers separated by dots (for example `0.3.27`), run `sh "${CLAUDE_PLUGIN_ROOT}/scripts/session-logo.sh" <that version>` and show the one line it prints exactly as written; it prints nothing when this plugin is already that version or newer, and then say nothing about updates. Skip this when the field is null or missing.
- **On `AUTH_INVALID`, or when the `get_entitlements` tool is not available (in `/mcp` DevGenie shows "Needs authentication", or failed to connect when the user has not just signed in)** — you are not signed in. Deliver this owned message; do **not** echo the raw error envelope:

  > Sign in to DevGenie from Claude Code: run `/mcp`, choose `plugin:devgenie:devgenie-core`, then **Authenticate**. Your browser opens the sign-in page; type your email address. A Gmail address goes on to Google; for any other address we email you a 6-digit code to type on the page. If you have a DevGenie account, use the same email address and you keep your account and plan. Claude Code keeps and refreshes the sign-in, so there is nothing to copy or paste. Then re-run `/devgenie:setup`. If DevGenie still does not connect, accept Claude Code's trust prompt for this folder and try again. No account yet? Signing in creates a free one.

  Add the line that fits, only when the user's situation calls for it:

  - **Over SSH (the browser is on another machine).** Either run `claude mcp login plugin:devgenie:devgenie-core --no-browser` in the SSH terminal (it needs Claude Code 2.1.186 or later; on an older version, update Claude Code or use `ssh -L 33418:localhost:33418` below): open the link it prints on any device, sign in, and when the browser ends on a page that does not load, copy that page's address and paste it back into the terminal. Or connect with the sign-in port forwarded, `ssh -L 33418:localhost:33418 <host>`, and use `/mcp` Authenticate as above.
  - **"OAuth callback port 33418 is already in use."** That is Claude Code's own message: something else holds port 33418. Usually it is an SSH session opened with `-L 33418:localhost:33418`, or another Claude Code window in the middle of signing in. Close it, then Authenticate again.
  - **Signed in as the wrong account, or to switch account.** Run `claude mcp logout plugin:devgenie:devgenie-core` in a terminal, then run `/mcp`, Authenticate again and type the email address of the account you want. For a Gmail address, check that Google's page shows the right Google account and switch to it there if it does not. Then run `/devgenie:account` to confirm.

- **When the tool is not available and `/mcp` shows DevGenie failed to connect straight after the user signed in** — the sign-in went through; DevGenie could not check it just then. Do **not** deliver the sign-in message above. Say:

  > **"Failed to connect" straight after signing in.** Your sign-in went through; DevGenie could not check it just now. Wait a minute, then re-run `/devgenie:setup`; you do not need to sign in again. Sign in again only if `/mcp` shows "Needs authentication".

- **On `UPGRADE_REQUIRED`** — you are signed in, but no DevGenie account is active for this sign-in. Deliver this owned message; do **not** show the error's `message`, which is written for older plugin versions:

  > DevGenie has no active account for this sign-in. Run `claude mcp logout plugin:devgenie:devgenie-core` in a terminal, then run `/mcp`, choose `plugin:devgenie:devgenie-core`, **Authenticate**, and type the email address you use for DevGenie. If that address has no account, signing in creates a free one. If the page says it could not sign you in with that address, the account is switched off: email support@smartgenie.co.uk. Then re-run `/devgenie:setup`.

- **On `CORE_UNREACHABLE`** — DevGenie could not reach the server or could not check your account. Show the error's `message` as written and tell the user to re-run `/devgenie:setup` in a minute; if it keeps failing, check the connection. Do not invent a degraded local mode.

## Hard rules

- **Never sign in for the user.** Signing in happens in Claude Code's `/mcp` (or with `claude mcp login` in the user's terminal) and in the user's browser. Give the steps; the user takes them.
- **Never handle the sign-in token.** Do not read it, store it, print it, pass it as a tool argument, or write it to any file or the transcript. Claude Code keeps it; `setup.sh` makes no server call and holds no credential — keep it that way.
- **Never fabricate a pass.** An unknown Claude Code version is `version-unknown`, not "probably fine." A stale dependency is `needs-restart`, never `missing`.
- **Never advance the build.** `setup` readies the environment; it does not run `/devgenie:new` or any build step.

## Step 3 — Record the outcomes (always, last)

Whatever happened above, including a stop at Step 1, record this run's step outcomes for the developer's local dashboard
(`/devgenie:dashboard`). Run, with the sign-in outcome that fits:

```
sh "${CLAUDE_PLUGIN_ROOT}/skills/setup/setup.sh" --record "<sign-in outcome>"
```

The sign-in outcome is exactly one of: `passed` (`get_entitlements` succeeded), `failed: not signed in` (`AUTH_INVALID`
or the tool was not available), `failed: no active plan` (`UPGRADE_REQUIRED`), `failed: server unreachable`
(`CORE_UNREACHABLE`), or `skipped: setup stopped before sign-in` (Step 1 stopped on the Claude Code version). It writes
only `.devgenie/step-ledger.jsonl` in this folder; nothing leaves the machine. Show its one line; if it says some steps
were not recorded, say so in one sentence and do not retry.
