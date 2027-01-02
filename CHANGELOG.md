# Changelog — the DevGenie plugin

## 0.3.34

- **Changed: your approvals are kept in your decision trail, on Pro.** When you approve your design in `/devgenie:foundation`, or your build plan in `/devgenie:scaffold`, DevGenie adds that approval to the signed trail that already holds your gate decisions. It records that you approved and the names of your project, task and session, never the document itself (BUG-78).
- **Fixed: fewer permission prompts.** `/devgenie:foundation` and `/devgenie:scaffold` now pre-approve the two DevGenie tools this uses, so Claude Code doesn't stop to ask (BUG-78).
- **Fixed: `/devgenie:gate` fills in every field of the decision it records:** the project, task, session, outcome and grade (BUG-78).

## 0.3.33

- **Changed: sign in once more after this update.** DevGenie now has its own sign-in page, at `account.smartgenie.co.uk`. After you update, type `/reload-plugins`, run `/mcp`, choose `plugin:devgenie:devgenie-core` and select **Authenticate** (Reconnect is not enough). Then run `/devgenie:account` to check your account and plan.
- **Changed: the sign-in page asks for your email address.** A Gmail address goes on to Google; for any other address we email you a 6-digit code. If you already have a DevGenie account, use the same email address and you keep your account and plan. `/devgenie:setup`, `/devgenie:account` and `/devgenie:update` now describe this page.
- **Fixed: a plugin update no longer signs you out.** The plugin's version number was part of its connection settings, and Claude Code asks for a new sign-in whenever those settings change. A small script now sends the version each time the plugin connects, so the settings stay the same from one release to the next. This update still asks you to sign in once, because the sign-in page changes (see above); later updates keep your login (BUG-103).
- **Fixed: `/devgenie:agent-scaffold` runs only on an agent gate PASS that DevGenie signed for your two spec files as they are now.** A result written or edited by hand, copied from another agent, or left over from before a spec changed stops with one line that says what to run. Only an agent gate result rated before 27 December 2026 needs one more rating: run `/devgenie:agent-gate` once in a fresh session. Agents you have already scaffolded are not affected. `/devgenie:agent-gate` also stops before the rating if a spec holds something that cannot be compared exactly, such as a number with more than 17 digits, and says how to fix it: write long ids in quotes (BUG-77).
- **Fixed: `/devgenie:agent-slice` logs a long evaluation run.** When a run's per-case scores passed your system's command-line limit (about 128 KB on Linux, 32 KB on Windows), the log step stopped with "Argument list too long" and wrote no row, so the next run had nothing to compare with. The scores no longer travel on the command line; the logged row is unchanged (BUG-28).
- **Fixed: `/devgenie:evidence`, `/devgenie:coarch`, `/devgenie:test` and `/devgenie:task` download their kit instead of having Claude retype it.** They now use the same download as `/devgenie:raise` and `/devgenie:cac`: the plugin checks the size and SHA-256 fingerprint before saving anything, so a failed or altered download installs nothing. The download is already approved in each command, so Claude Code asks nothing new (BUG-67).
- **Fixed: a DevGenie check no longer tells you to install `jq` when you already have it.** Right after you install `jq`, the open Claude Code session cannot see it yet. `/devgenie:foundation`, `/devgenie:gate`, `/devgenie:scaffold`, `/devgenie:agent-foundation` and `/devgenie:agent-scaffold` now look in the usual install folders first and tell you to restart Claude Code, as they already did for `openssl` and `base64`. If `jq` really cannot be found, the message says how to install it, and so does the step that saves the verdict in `/devgenie:gate` and `/devgenie:agent-gate` (BUG-03).
- **Fixed: a stopped `/devgenie:test` update finishes when you run it again.** If an update was cut off part way, the next run took DevGenie's own older files for yours: it stopped with "A different file is in the way" or kept the old guide, and undo left them behind. The next run now finishes the update, or finishes removing the hook, and undo and `/devgenie:uninstall` remove what DevGenie wrote. A file you edited is never overwritten or removed, and a `.devgenie/test-gate.json` with a typo in it is now refused instead of replaced (BUG-59).
- **Changed: `/devgenie:setup` tells you to wait and try again when DevGenie fails to connect straight after you sign in.** Your sign-in went through; DevGenie could not check it just then. It used to ask you to sign in again, which does not help.
- **Fixed: undo and `/devgenie:uninstall` leave nothing of DevGenie's own behind.** The undo of `/devgenie:sessions`, `/devgenie:task`, `/devgenie:cac`, `/devgenie:coarch`, `/devgenie:evidence` and `/devgenie:test` now also removes the empty folders and settings files it made, and `/devgenie:uninstall` does the same for each of them. The evidence gate's read receipts stay, as your project's history (BUG-51).
- **Changed: `/devgenie:status` no longer offers a server-side spend report.** That report stayed empty, because projects do not send their spend to DevGenie. The local AI spend roll-up from your token ledger is unchanged (BUG-24).
- **Fixed: two DevGenie commands at the same moment no longer stop each other.** When two commands updated DevGenie's list of your projects together, or two `/devgenie:coarch` brief status changes ran together, one could stop with "The project list is linked or cannot be checked" or "refused path outside the project". Now the one that comes second looks again or waits, and both finish (BUG-104).

## 0.3.32

- **Fixed: `/devgenie:gate` and `/devgenie:agent-gate` commit the verdict they record.** The marker writer now commits `.devgenie/gate.json` (or `agent-gate.json`) and the saved server response, and only those two files; anything you had staged stays staged. So `/devgenie:slice`'s clean-tree check no longer refuses straight after the gate, and a fresh clone carries the verdict. If git refuses the commit, the verdict is still recorded and one line names the files to commit (BUG-97).
- **Fixed: `/devgenie:agent-foundation` no longer changes the project's phase.** `phase` in `.devgenie/state.json` is the build track's place, so running the agent track no longer hides where the build track stands in `/devgenie:status` (BUG-98).
- **Fixed: `/devgenie:slice` no longer refuses because of DevGenie's own records.** Its clean-tree check leaves out the token ledger (`metrics/token-ledger.jsonl`), whose end-of-session row is written after your last commit; that row goes into the slice's own commit. Any other uncommitted change still stops a slice. New projects also git-ignore DevGenie's local record files (`.devgenie/events.jsonl` and its lock folder, `tasks.jsonl`, `test-receipt.json`) (BUG-97).
- **Fixed: `/devgenie:cac` installs on a project made by `/devgenie:new`.** It used to stop, calling DevGenie's own records library "not installed by DevGenie". Files the new-project kits installed and you have not edited now stay as they are, under that install's record; a file of your own, or one you edited, still stops the install. The skill also runs its undo only when you ask for it.
- **Changed: DevGenie is ready for Claude Code's plugin directory.** The plugin now carries its own icon, a link to SmartGenie's privacy policy (https://www.smartgenie.co.uk/privacy-policy) and declares the one network host its DevGenie server connection uses, `devgenie.smartgenie.co.uk`.
- **Changed: a plainer description.** The plugin and marketplace listings now say what the gate does today: it checks your architecture against a fixed rule on DevGenie's server. Token metering runs on your machine, and gate decisions are kept as a signed record.
- **Changed: DevGenie's status line is yours only.** `/devgenie:sessions` now adds the status line to your project's `.claude/settings.local.json`, never the shared `.claude/settings.json`, so a teammate's own status line is never hidden; an older install's line moves there when you run it again. If git would otherwise commit that file, it is excluded in this clone only; a local settings file your team commits is left alone. `/devgenie:uninstall` removes the line from there.
- **Fixed: `/devgenie:uninstall` removes the process kits and the evidence gate.** It now reads the records `/devgenie:new`'s process kits and `/devgenie:evidence` keep, so it removes their hooks from `.claude/settings.json`, their unedited files and the unedited project process block in `CLAUDE.md` (an edited block is kept whole). It no longer deletes `.devgenie/step-ledger.jsonl`, which `/devgenie:new` commits, and it removes the kit envelopes `/devgenie:new` staged.
- **Fixed: `/devgenie:update` shows the release notes again.** It now reads them from the updated plugin's own folder, where this changelog ships, instead of the top of the marketplace, which had none (BUG-95).

- **Fixed: fewer permission prompts.** Each command now pre-approves the DevGenie tools and scripts it uses, so Claude Code no longer asks mid-run: `/devgenie:setup` and `/devgenie:account` when they check your account, `/devgenie:task` when it fetches and writes its kit, `/devgenie:cac` when it downloads its kit, and the closing run report of every command that sends one.
- **Changed: `/devgenie:setup`, `/devgenie:account`, `/devgenie:test` and `/devgenie:sessions` run only when you type them.** They already said so; Claude Code no longer starts them by itself. `/devgenie:task` and `/devgenie:evidence` can still start when your request matches them.
- **Fixed: `/devgenie:setup` no longer lists `/devgenie:hitl`**, which is not a command, among the commands that need Node.
- **Fixed: the local dashboard's Source health table.** It no longer prints "undefined" as a reason, and a record file that has not been written yet (for example, for a command you have not set up) no longer counts as a source needing attention.

## 0.3.31

- **Changed: a project can issue more than one brief at a time.** `briefs set NNN-short-name issued` no longer refuses while another brief is issued; it prints one line naming the others. Keep parallel briefs' owned paths apart. `briefs set` now takes a short lock so two status changes made at once are both kept. A builder started without a brief name while several are issued lists them and asks which. The architect is told to add every parallel brief's index line before issuing the first and not to edit the index by hand while a builder works (CR-270).

## 0.3.30

- **Fixed: one working token ledger hook.** When `/devgenie:new` has already put an unchanged copy of its own `record-tokens.sh` in your project, `/devgenie:task` now replaces it with the task kit's copy and brings the older settings entry up to date, instead of reporting a conflict and adding nothing. `/devgenie:sessions` no longer claims the task practice wired a ledger it did not. Any copy you edited is left alone (BUG-69, BUG-25).
- **Fixed: setting the task changes only the task name.** `/devgenie:task set` keeps the rest of your `ACTIVE TASK` line: a list bullet, bold and any words after the name stay. Every script that reads the task name ignores markup around it, so a bold line files your tokens and steps under the right name (BUG-70).
- **Fixed: undo and uninstall keep a task block you edited.** The task install now records a fingerprint of the CLAUDE.md block it adds. `/devgenie:task uninstall` and `/devgenie:uninstall` remove the block only when it is unchanged apart from the task name; an edited block is kept whole, and you are told why. Projects installed before this version are compared with the block DevGenie served (BUG-37).
- Run `/devgenie:task install` again in a project to pick up the new hook and readers.

## 0.3.29

- **Fixed: kit files are saved exactly as DevGenie sent them.** During `/devgenie:new`, `/devgenie:raise` and `/devgenie:cac`, the plugin's new `kit-fetch` helper downloads each kit through a short-lived signed link and checks its SHA-256 and byte count before anything is installed. Claude no longer retypes kit files, so a single mistyped character can no longer corrupt a kit, and installs use fewer tokens. Needs Node. If the helper is missing, `/devgenie:new` stops and asks you to update the plugin (BUG-67).
- **Fixed: the guard unlocks scaffolding only for the ARCH.md that passed the gate.** Editing or deleting the rated architecture after the gate now locks scaffolding again, until the new text is rated (BUG-17).
- **Fixed: undoing the test practice leaves no empty kit folders behind,** and keeps your own files and edits. A test install that is interrupted and retried keeps its ownership record, so undo still knows what it installed (BUG-51, BUG-59).
- **Changed: `/devgenie:update` tells you to run `/reload-plugins` after updating,** with no restart of Claude Code needed (BUG-73).

## 0.3.28

- **Changed: `/devgenie:dashboard` shows much more of your project.** Alongside events and source health it now shows token usage and session logs, the records board (change requests, bugs and HITLs) with the change-admission view, what you have installed and wired, the evidence gate's refusals, the intake report and its readiness section, the two-window briefs, and the outcome of each `/devgenie:setup` and `/devgenie:new` step. It is still a local HTML file: nothing leaves your machine. It honours every off switch, and it never reads through a linked docs or kit folder (CR-230, CR-268).
- **Changed: `/devgenie:setup` records how each step ended**, including the sign-in result, in `.devgenie/step-ledger.jsonl` for the dashboard. Nothing is sent anywhere (CR-230).
- **Changed: the `/devgenie:sessions` status line is DevGenie's standard line, and it never hides yours.** It shows the model, a bar of context left, the folder, the git branch and the session cost, and always prints even when Claude Code's input never closes. If your project's local settings or your own user settings already have a status line, the installer keeps yours, says where it is, and adds none; Claude offers to switch or to add DevGenie's phase and task to your script. Plain sh, no Node.
- **Fixed: on Windows, a file that differs only in line endings counts as unchanged.** Refresh, reconcile and undo no longer treat untouched kit and plugin files as edited, and fingerprints recorded with either line ending are accepted.
- **New: a HITL can be withdrawn.** When a decision request turns out not to be needed, the HITL kit records it as withdrawn, with the date and the owner's words, instead of forcing an answer.
- **Changed: the plugin tells the DevGenie service which version it is.** Each request to the DevGenie server carries one header, `X-DevGenie-Plugin-Version`, holding this plugin's version number, so DevGenie can see which versions are in use. It carries nothing else: no key, token or account detail. Signing in is unchanged and stays with Claude Code's own `/mcp` Authenticate (CR-261).
- **Unchanged: signing up.** Any email works; the company name and LinkedIn URL on your account page are optional.

## 0.3.27

- **New: `/devgenie:dashboard` generates a local HTML snapshot** of recorded events, source health and recorded ownership, with counts and expandable details. Requires Node; open the printed file path in your browser.

- **Changed: practice installs and removals record local history.** Undo keeps it; whole-project uninstall removes it, including history created during removal. A recording failure says why and leaves the operation successful.

- **Changed: `/devgenie:coarch` records its install for undo and uninstall.** The fetched input is consumed after success; undo removes unchanged starters through ownership and keeps edited starters and briefs. If ownership cannot be written, you choose to fix and retry, carry on without recording ownership, or quit.

- **New: `/devgenie:help` lists every DevGenie command.** It prints each command with a one-line description, in the groups the website uses, marks the commands that need Pro and, on Lite, says where to choose Pro. The list comes from the DevGenie service, so it stays current without a plugin update, and the command runs no script, so it works without Node (CR-264).
- CR-265 band 3: marker, intake, token and commit hooks and the eval log run in POSIX sh with jq; task installs migrate owned unchanged hooks safely.
- **Changed: `/devgenie:test` records which commit and which tests each run was on, and reminds Claude to work test first.** Each run's line in `.devgenie/events.jsonl` now carries the commit and the tests run (`all`, or the test files or names you give after `node .devgenie/test-gate.mjs`). When the tests pass but no failing run was recorded since the last commit, the commit hook lets the commit through and tells Claude to write the failing test first; it never blocks for this (CR-240). Run `/devgenie:test` again in a project to update its gate and hook.
- **Changed: more of DevGenie runs without Node or jq.** The step-ledger writer, the gate guard and the `/devgenie:sessions` status line are plain shell scripts (CR-265 band 2). Run `/devgenie:sessions` again in a project to replace an unchanged older status line; the guard's signed-receipt checks still need jq, openssl and base64.
- **New: DevGenie tells you an update is waiting even when Claude Code has not refreshed its plugin list.** `/devgenie:setup` and `/devgenie:account` now get the newest DevGenie release from the DevGenie service and add "update available: run /devgenie:update" when yours is older. The session logo still shows your installed version, and nothing is fetched at session start.
- **Changed: twelve DevGenie commands tell the DevGenie service how each run ended.** When `/devgenie:cac`, `close`, `coarch`, `compactorclear`, `evidence`, `executor`, `raise`, `sessions`, `task`, `test`, `uninstall` or `update` finishes, it sends the command's name and whether it finished, failed or was cancelled. Only when detailed reporting is switched on for your account does it also send the step it reached, how long it took and a short reason code. No code, file content or paths are sent (CR-261).
- **Unchanged: signing up.** Any email works; the company name and LinkedIn URL on your account page are optional.

## 0.3.26

- CR-265 band 1: update uses Claude CLI/Read without Node; setup explains dependencies per practice and still checks the account; close and compactorclear finish without Node and disclose skipped recording; retired agent scripts use the server route.
- **Changed: DevGenie starts without Node.** The session logo and the first step of `/devgenie:setup` now run as plain shell scripts, so a machine without Node shows the logo with no hook error, and setup says Node is missing and how to install it (the installer from https://nodejs.org, or `brew install node` on macOS). Other DevGenie commands still need Node for now.
- **Changed: `/devgenie:raise` records its install for uninstall.** The fetched kit input is removed after success; `/devgenie:uninstall` removes unchanged kit files and keeps your records. If ownership cannot be written, you choose to fix and retry, carry on without recording ownership, or quit.
- **Unchanged: signing up.** Any email works; the company name and LinkedIn URL on your account page are optional.

## 0.3.25

- **New: `/devgenie:account` shows your DevGenie account.** It prints the email you are signed in with, your organisation and your plan, and for a paid plan when it renews or ends, with links to manage it. The details come from the DevGenie server, not from anything stored on your machine.
- **Changed: the plugin no longer asks for email, organisation and stack at install.** Your sign-in already tells DevGenie who you are; your email, and the optional company name and LinkedIn URL, stay on your account page at the portal. Token-usage records on your machine label you from `~/.devgenie/config.json` if you set `user_email` there, otherwise from your git email, otherwise from your computer's user name.
- **Changed: undoing `/devgenie:raise` says what to do,** including switching its guard off first; your `docs/records/` folder is kept.

## 0.3.24

- **Changed: you sign in to DevGenie from inside Claude Code.** Run `/devgenie:setup`, then `/mcp`, choose `plugin:devgenie:devgenie-core` and select **Authenticate**; your browser opens and you sign in with Google or your email. Claude Code keeps and refreshes the sign-in, so there is no second terminal, no code to paste and no restart. Any email works; the company name and LinkedIn URL on your account page are optional.
- **Over SSH:** run `claude mcp login plugin:devgenie:devgenie-core --no-browser` in the SSH terminal, open the link it prints on any device, sign in, then paste back the address the browser ends on. Or connect with `ssh -L 33418:localhost:33418` and use `/mcp` as above.
- **To switch account:** run `claude mcp logout plugin:devgenie:devgenie-core`, sign out of Google or Microsoft in your browser, then Authenticate again. `/devgenie:setup` also explains the "port 33418 is already in use" message.
- **Removed: the `signin.mjs` sign-in command and the plugin's own saved sign-in.** Releases 0.3.9 to 0.3.23 kept a saved sign-in in `~/.devgenie/auth/`; nothing reads it any more, and you may delete that folder.
- **Changed: the DevGenie logo shows at every session start.**
- **New: the session logo shows which DevGenie version you have installed,** and adds "update available: run /devgenie:update" when Claude Code already knows of a newer release.
- **Fixed: one unreadable history file no longer empties the whole history.** The session and step records keep every source they can read and name the one they could not; when a session cannot be recorded, the session-end step says so in one line instead of failing quietly.

## 0.3.23

- **Fixed: `/devgenie:test --undo` only ever removes files inside your project.** It checks every path in its install record first and refuses, changing nothing, when a path points outside the project or through a link. Installing the test practice makes the same check.
- **Fixed: the test practice's commit guard checks every `git commit` Claude runs,** including forms it used to miss, such as `git -c name="value" commit`. A command it cannot read is checked too, instead of being let through.
- **Fixed: `/devgenie:close` and the test gate no longer fail when their history file cannot be read.** They say so in one line and carry on; your command's own result is unchanged.
- **Fixed: `/devgenie:coarch`, `/devgenie:raise`, `/devgenie:evidence` and `/devgenie:uninstall` put the kit's files where they belong in your project.**
- **Changed: the test, task, cac and sessions practices record what they installed** in `.devgenie/ownership.json`, so undo and `/devgenie:uninstall` remove only what DevGenie added and keep your own edits. If the record cannot be written, the practice asks you what to do.

## 0.3.22

- **Changed: `/devgenie:sessions` records each session and each step in the shared event log,** `.devgenie/events.jsonl`, through the same library as compact-or-clear. Existing `.devgenie/sessions.jsonl` and `.devgenie/step-ledger.jsonl` files are left as they are and still read, so the report counts each session once. Run `/devgenie:sessions` again in a project to pick up the new scripts.
- **Changed: when a step cannot be recorded, the step logger says so every time and carries on** instead of failing the step; a wrong command still fails.
- **Changed: `/devgenie:uninstall` also removes the event-log library copy that `/devgenie:sessions` now installs.**

## 0.3.21

- **New: `/devgenie:evidence`, the evidence gate (Lite v1 starter kit).** Switch it on in a project and Claude must cite the file and lines behind what it writes about your project; a write without that evidence is refused and noted in a local report. It is opt-in, one project at a time, and needs Node.js 18 or later and a DevGenie sign-in. Run the skill again to switch it off.
- **Changed: `/devgenie:compactorclear` records each compact or clear in one shared event log,** `.devgenie/events.jsonl` in the project, which other DevGenie commands will use too. An existing `.devgenie/compactor.jsonl` is left as it is.

## 0.3.20

- **Fixed: signing in on a Mac.** The sign-in could not be saved ("Could not reach the saved sign-in store"). It is now kept as a file only you can read, under `~/.devgenie/auth/`, as on Linux. Run the sign-in command again.
- **Fixed: "Continue with Google" from the sign-in link.** Google refused it with "redirect_uri_mismatch"; the link now uses the same sign-in page as the website.
- **Changed: the code prompt says the code will not show as you paste it,** and to press Enter.

## 0.3.19

- **New: `/devgenie:uninstall`, remove DevGenie's local setup (Lite v1 starter kit).** It cleans the current project by default, or every project DevGenie set up with `-all`. It first shows everything it will remove and everything it will keep, and changes nothing until you confirm. Starter files you have edited are kept and reported. Your account stays; with `-all` it reminds you to sign out first.
- **Changed: setting up a DevGenie kit in a project now notes that project in a local list on your machine,** so `/devgenie:uninstall -all` can find it later. The list stays on your machine.
- **Fixed: two test gates finishing at the same moment no longer fail** when the operating system briefly locks the receipt file; the gate retries the save instead.
- **Changed: `/devgenie:evidence` (being rolled out) now links to its documentation page,** https://www.smartgenie.co.uk/devgenie/docs/evidence, so you can read how it will work.

## 0.3.18

- **New: `/devgenie:update`, update DevGenie in one command (Lite v1 starter kit).** It updates the DevGenie plugin through Claude Code's own plugin commands, shows the release notes for each version it moved through, then asks you to restart Claude Code. If a step needs you to confirm something, it stops and shows you the command to run instead of confirming on your behalf.

## 0.3.17

- **New: `/devgenie:feedback`, send feedback to the DevGenie team (Lite v1 starter kit).** It shows exactly what it will send, which is your note plus six short facts such as the plugin version and your OS family, and asks for one confirmation first. Your account comes from your sign-in. Feedback has its own daily allowance: 20 a day on Lite and unlimited on paid plans.
- **New: `/devgenie:cac`, change admission (Lite v1 starter kit).** An optional guard that stops a commit Claude makes through its Bash tool if it changes code without citing an open or accepted change record from `/devgenie:raise`. Commits that change only documentation pass. It records refusals in a private file on your machine, and you can switch it off or undo it at any time. Commits from your terminal or IDE are outside its scope.
- **New: `/devgenie:evidence` (being rolled out).** Running it shows a short message saying it is being rolled out. It calls no service and writes nothing.

The instructions for feedback and cac are fetched from the DevGenie service when you run them.

## 0.3.16

- **New: `/devgenie:compactorclear`, compact-or-clear advice (Lite v1 starter kit).** Ask whether to `/compact` or `/clear` your session; you get one recommendation and, for compact, a focus line to paste. It offers to save lasting notes in your project first, never runs either command itself, and logs the advice word locally.
- **New: `/devgenie:close`, wind down a work session (Lite v1 starter kit).** Shows the active task and uncommitted work, asks whether the work is finished and what comes next, and writes one local close row only after you say yes. It never commits or pushes.
- **New: `/devgenie:sessions`, local session records (Lite v1 starter kit).** Installs a status line showing the model and how full the context is, and a local log of each session's steps and elapsed time, with `report`, `off`, `on` and `undo`. All records stay on your machine.

Each one's instructions are fetched from the DevGenie service when you run it.

## 0.3.15

- **New: `/devgenie:raise`, plain change and bug records (Lite v1 starter kit).** Raise a change request or log a bug as a record file in your project; the records kit is fetched from the DevGenie service when you run it.
- **New: `/devgenie:coarch` and `/devgenie:executor`, two-window working (Lite v1 starter kit).** Run one Claude Code window as the architect, which plans and writes briefs, and another as the builder, which builds one issued brief at a time. Each role's instructions are fetched from the DevGenie service when you run it.

## 0.3.14

- **New: `/devgenie:test`, the test-first practice (Lite v1 starter kit).** One command runs your project's tests as a gate and keeps a local report of test runs; an opt-in commit hook can run it before each commit. Its method is fetched from the DevGenie service when you run it (any signed-in account, Lite included); the plugin carries only the front door and its scripts.
- **`/devgenie:task` install tells you when git will not share it.** If your project ignores `.claude/` (or any file the install writes), install says so in one line and asks each developer to run it once in their own clone. It also recognises an existing token-ledger hook that names its script in `args`, so a second one is not added.

## 0.3.13

- **New: `/devgenie:task`, the task pointer practice (Lite v1 starter kit).** Keeps your project's active task in one place, warns at session start when the pointer looks stale, files each session's token usage under the right task, and gives a per-task report. The practice's method is fetched from the DevGenie service when you run it (any signed-in account, Lite included); the plugin carries only the front door and its scripts. Turn it off by removing the block it adds.

## 0.3.12

- **Lite, the free plan.** `/devgenie:setup` now names your plan as the server states it, including Lite, and gives the next step: run `/devgenie:new` in your project folder.
- **Clearer account messages.** When you are signed in but have no active account, or DevGenie could not check your account, `/devgenie:setup` shows the server's own plain message saying what to do.
- **The optional email setting is titled "Your email"** and explained in plain words: any address, used only to label your AI token-usage records.
- **README: the Lite path.** Get started now begins with a free Lite account (any email address, no card; the account page asks for an optional company name and LinkedIn URL), then install, `/devgenie:setup`, the sign-in command run in a terminal of your own, and `/devgenie:new`. Pro is named as the upgrade.
- **README: the preview-key section is removed.** The preview keys ended on 5 November 2026; customers sign in with the sign-in command. The README no longer documents the key route.

## 0.3.11

- **The DevGenie logo at session start.** When you start or resume a Claude Code session and are signed in to
  DevGenie, the DevGenie logo shows once. It never shows when you are not signed in, and never after `/clear`.
- **Clearer sign-in advice.** `/devgenie:setup` now says to run the sign-in command in a separate terminal or SSH
  session, never through Claude or with a `!` prefix: the command reads from a real keyboard and refuses anything else.

## 0.3.10

- **Fix: sign-in now saves after you answer y.** In 0.3.9 the "Sign in as ...? [y/N]" question read your answer too
  late and treated it as no, so a real terminal always printed "Not saved.". Update, then run the sign-in command again.

## 0.3.9

Pairs with the DevGenie server at contract v1.36. **Sign in again once after updating.**

- **Sign in from any device.** Run the sign-in command `/devgenie:setup` gives you, in a terminal of your own (a
  second SSH session works). It prints a link: open it on any device, a phone included, sign in, copy the code the
  page shows and paste it into that terminal. It works on a remote machine with no browser.
- **Run it once after updating.** This version stops using Claude Code's own browser sign-in for DevGenie, so
  DevGenie shows as failed to connect until you run the sign-in command once. `/devgenie:setup` gives you the
  command with its full path.
- **Signing out.** Run the same command with `--sign-out`. It removes the sign-in from this machine only; an open
  Claude Code session can keep working for up to an hour, so restart open sessions.
- **A damaged sign-in is reported, not trusted.** If the saved sign-in cannot be used, `/devgenie:setup` and
  `--status` say you are not signed in; run the sign-in command again.
- **Where the sign-in is kept.** macOS: your login keychain. Windows: encrypted for your Windows account. Linux: a
  file only you can read, under `~/.devgenie/auth/`.

## 0.3.8

Pairs with the DevGenie server at contract v1.31. **Update this plugin first; the server's change goes live after it.**
This version checks both the intake results today's server signs and the new ones. Plugin 0.3.7 cannot check the new
ones, so once the server is updated, a new intake result is refused on 0.3.7 at foundation, agent-foundation, the gate
and scaffold ("the intake result's receipt does not verify") until you update; after updating, run the command again,
with no intake re-run.

- **Intake asks about the UI.** The solution card asks three more questions: does the solution have a user interface
  and on which devices, is there a brand or design system to follow, and what accessibility level is wanted (for
  example WCAG 2.2 AA). "Not decided yet" is an answer: foundation proposes a default for you to confirm.
- **Salvage projects get their own rule and a triage.** For a salvage project, Claude Code also reads the existing
  code (security first, then what works today, then what can be kept) and records keep, fix or rebuild for each part,
  each citing the code by file and line. DevGenie refuses a keep call for any part the triage marks with a security
  finding, but it cannot check that the triage found every security problem. DevGenie checks the triage's shape and signs it with the verdict; the triage never changes the verdict, and DevGenie does not scan your
  code. Existing systems and replacements are still checked with the new-project rule for now.
- **Agent-scaffold checks the intake result.** `/devgenie:agent-scaffold` now verifies the signed intake result
  before it checks the agent gate, as `/devgenie:scaffold` does. A missing intake result, one recorded before
  plugin 0.3.7 (unsigned), or one that fails its signature check (something DevGenie signed was changed) blocks with
  a message to run `/devgenie:intake` once.
- **Your signed intake result still works.** A result signed while you used 0.3.7 still unlocks foundation,
  agent-foundation, the gate, scaffold and agent-scaffold; nothing needs re-running for it.

## 0.3.7

Pairs with the DevGenie server at contract v1.30. **The server is updated first, and this plugin is released straight
after.** Until you update, plugin 0.3.6 keeps working with an intake result that passed; a CONDITIONAL result, or a
fresh `/devgenie:intake`, needs this version: update the plugin, restart Claude Code and run `/devgenie:intake` once.

- **Intake is decided by DevGenie.** `/devgenie:intake` rates your inputs with file-and-line citations and asks every
  open question with a short explanation; the server tool `s_intake` decides PASS, CONDITIONAL, HOLD or FAIL and signs
  the result. On HOLD you answer one question at a time until the verdict is reached.
- **Every kind of project.** New, existing, replacing and salvage projects all get a signed intake result. In this
  release DevGenie decides each with the new-project rule and records the kind you confirmed; rules of their own for
  existing, replacing and salvage projects come in a later release.
- **Only a signed intake result unlocks.** `/devgenie:foundation` (before drafting), the rating gate's foundation
  check and `/devgenie:scaffold` each verify the intake result's signature with the key bundled in this plugin, and
  unlock only on PASS or CONDITIONAL. An edited result, or one without a signed receipt, blocks with a message to
  re-run `/devgenie:intake`.
- **Agent foundation too.** `/devgenie:agent-foundation` runs the same check before drafting: a signed PASS
  or CONDITIONAL proceeds; an intake result from before this release, an edited one, or none blocks with a message
  to re-run `/devgenie:intake`.
- **What this means for an existing project.** A project that returns to foundation, or is past its gate but not yet
  scaffolded, or moves up to a production scaffold, and holds an intake result from before this release (or none),
  runs `/devgenie:intake` once. Projects already scaffolded are not affected.
- **What the check is, and is not.** The check runs on your machine. It confirms the result was issued by DevGenie
  and that nothing DevGenie signed was changed; it does not prove your inputs are true, it does not tie the result to one project, and someone who
  edits the plugin can switch it off. It is a guard rail for your own build, not a certificate for a third party.
- **How intake works.** The README has a new section: what intake checks, the four verdicts, answering its
  questions, the signed result, and updating from 0.3.6.
