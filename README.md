# DevGenie — Claude Code plugin

> This repository holds **DevGenie**, a governed, spec-first AI software-delivery plugin for Claude Code.
> Install it from SmartGenie's company marketplace, [SmartgenieUK/smartgenie](https://github.com/SmartgenieUK/smartgenie).
> Proprietary — see the license.

## Get started

1. Create a free Lite account at <https://devgenie.smartgenie.co.uk/portal>. Any email address works and no card is asked for. Your account page also asks, if you wish, for your company name and LinkedIn URL; both are optional.
2. Install the plugin:

   ```
   /plugin marketplace add SmartgenieUK/smartgenie
   /plugin install devgenie@smartgenie
   ```

3. In Claude Code, run `/mcp`, choose `plugin:devgenie:devgenie-core`, select **Authenticate** and, in the browser that opens, type the email address from step 1. A Gmail address goes on to Google; for any other address we email you a 6-digit code. Claude Code keeps and refreshes the sign-in for you. Over SSH, run `claude mcp login plugin:devgenie:devgenie-core --no-browser` in the SSH terminal instead (Claude Code 2.1.186 or later), open the link it prints on any device, and paste back the address the browser ends on.
4. Run `/devgenie:setup`. It checks your machine and your sign-in, and tells you which plan you are on.
5. Run `/devgenie:new` to start a project.

Requires **Claude Code ≥ v2.1.154** and network access — DevGenie runs against the hosted `devgenie-core` backend.

Lite is free and covers `/devgenie:setup`, `/devgenie:account`, `/devgenie:help`, `/devgenie:new`, `/devgenie:status` and the starter kit commands; `/devgenie:help` lists them all. Pro is the upgrade: it adds intake, foundation, the rating gate, scaffolding and slices, and the audit trail. Choose Pro at <https://devgenie.smartgenie.co.uk/portal> when you want it.

### Already added SmartgenieUK/devgenie before?

`/plugin marketplace add SmartgenieUK/smartgenie` then fails with "Cannot add marketplace "smartgenie": its source doesn't match its extraKnownMarketplaces entry". Remove the old one and reinstall:

```
/plugin marketplace remove smartgenie
/plugin marketplace add SmartgenieUK/smartgenie
/plugin install devgenie@smartgenie
```

Then sign in again: run `/mcp`, choose `plugin:devgenie:devgenie-core` and select **Authenticate**. Use the same email address as before to keep your account and plan.

If `remove` says the marketplace is not found and `add` still fails with "its source doesn't match its extraKnownMarketplaces entry", open `~/.claude/settings.json` (Windows: `%USERPROFILE%\.claude\settings.json`), delete the `smartgenie` entry under `extraKnownMarketplaces`, save, and run the add again.

## How intake works

`/devgenie:intake` runs before `/devgenie:foundation`. It checks that what you have put in `docs/inputs/` (your
brief, discovery notes and so on) carries the facts each part of the design needs, so foundation designs from your
facts rather than guesses. Intake designs nothing itself.

**What happens when you run it.** Claude Code reads `docs/inputs/` and rates each thing intake checks as present,
partial or absent, citing the file and line it relies on. It asks you the solution questions your inputs leave open,
each with a short explanation. Its questions include whether the solution has a user interface and on which devices,
which brand or design system it follows, and what accessibility level it needs; "Not decided yet" is an answer, and
foundation then proposes a default for you to confirm. DevGenie then decides the verdict and signs the result.

**The four verdicts.**

| Verdict | What it means | What you do next |
|---|---|---|
| PASS | Everything intake rated is present, and the key solution questions are answered. | Run `/devgenie:foundation`. |
| CONDITIONAL | Something the build does not depend on is still open; it is recorded for foundation. | Run `/devgenie:foundation`. |
| HOLD | Something the build depends on is only partly covered, or a key solution question is unanswered. | Answer the one question intake asks; it checks again. |
| FAIL | Something the build depends on is missing, or you declined to decide it. | Make the decision intake asks for, or add what is missing to `docs/inputs/`, and run `/devgenie:intake` again. |

**Answering questions.** Intake asks one question at a time, in terms taken from your own inputs, saying what it
means, why it matters and what a good answer contains. Each answer is saved as a file in
`docs/inputs/intake-answers/`, so it becomes part of your inputs, and intake checks again. There is no limit on the
number of rounds.

**The signed result.** The result is saved as `.devgenie/intake.json`, signed by DevGenie. `/devgenie:foundation`,
`/devgenie:agent-foundation`, `/devgenie:gate`, `/devgenie:scaffold` and `/devgenie:agent-scaffold` each check that
signature, and go ahead only on PASS or CONDITIONAL. If the verdict, or anything else DevGenie signed, is edited, the
check fails and the command blocks: run `/devgenie:intake` again rather than editing the file. The check runs on your
machine, against the keys in the plugin's own folder, so it is a guard rail for an honest user: someone who changes
the plugin's own files, for example by adding a key of their own, can get past it. It does not make your inputs true.

**Every kind of project.** Intake asks whether your project is new, an existing system, a replacement or a salvage,
and the kind you confirm is recorded in the result. A salvage project is checked with a rule of its own, and Claude
Code also reads your existing code and gives each part a call: keep, fix or rebuild. It looks for security problems
first and cites the file and line behind each call. DevGenie checks the triage's shape and refuses a keep call for any
part the triage marks with a security finding, but it cannot check that the triage found every security problem. It
signs the triage with the verdict and lists the parts with a security finding first; the triage never changes the
verdict. DevGenie does not scan your code: the triage is Claude Code's reading of it. Existing systems and
replacements are still checked with the new-project rule for now.

**What stays on your machine.** Intake never sends file contents or quotes from your files. It sends the kind of
project, the build depth, a few yes-or-no facts about the project, each rating with the file name and line it cites,
and short answers to the solution questions. For a salvage project it also sends a triage of the existing code: for
each part, a short name, a keep, fix or rebuild call, whether it has a security finding, and the file names and lines
it cites.

**Updating from plugin 0.3.6.** Update the plugin (`claude plugin marketplace update smartgenie`, then
`claude plugin update devgenie@smartgenie`, in a terminal), restart Claude Code and run `/devgenie:intake` once. An intake result recorded
before 0.3.7 is not signed, so foundation, agent-foundation, the gate, scaffold and agent-scaffold ask for that one
re-run the next time a project reaches them. A project that does not run any of these again is not affected.

**Updating from plugin 0.3.7.** Update the plugin (`claude plugin marketplace update smartgenie`, then
`claude plugin update devgenie@smartgenie`, in a terminal) and restart Claude Code. Plugin 0.3.7 cannot check the intake results DevGenie
signs after its intake update: foundation, agent-foundation, the gate and scaffold refuse them with "the intake
result's receipt does not verify", although they are genuine. After updating, run the command again; you do not need
to run intake again. Plugin 0.3.8 also accepts intake results signed while you used 0.3.7. It also checks the intake
result at `/devgenie:agent-scaffold`: an agent project whose result is missing, unsigned or fails the signature check
runs `/devgenie:intake` once.

## What's in here

A thin client. It holds no rating IP, and the AgentDev build methodology is served, not bundled: the
prompts, templates, the rating gate, entitlements, the audit trail and chargeback run **server-side** in
the `devgenie-core` backend and are served per call, gated by your plan.

```
devgenie/
├─ .claude-plugin/marketplace.json     # lists the devgenie plugin (marketplace id: smartgenie)
└─ plugins/devgenie/
   ├─ .claude-plugin/plugin.json        # plugin manifest
   ├─ .mcp.json                         # the hosted backend and its sign-in
   ├─ skills/                           # thin /devgenie:* commands that fetch the served prompts
   ├─ scripts/guard.sh                  # gate checks on your own project files
   └─ templates/                        # bare schemas and project-metrics hooks
```

---
*DevGenie by SmartGenie Ltd. Proprietary — `LicenseRef-SmartGenie-Proprietary`. © 2026 SmartGenie UK.*
