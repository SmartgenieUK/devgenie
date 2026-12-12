---
name: dashboard
description: Generates a local snapshot of recorded events, source health and recorded ownership. Use when the developer invokes the dashboard command.
disable-model-invocation: true
allowed-tools: ['Bash(node "${CLAUDE_SKILL_DIR}/scripts/dashboard.mjs")']
---

# /devgenie:dashboard

Run only when the developer invokes this command. From the project root, run:

```sh
node "${CLAUDE_SKILL_DIR}/scripts/dashboard.mjs"
```

Report the actual result. On success, show the printed summary and absolute page path and say:
"Open this local file in your browser." The page is a snapshot of recorded observations, not proof that every
operation was recorded. Recorded ownership alone does not establish everything installed in the project.

Node must be available on this session's PATH. If the command fails, show its actual diagnostic and stop;
do not claim a fresh page was generated. Do not fetch a kit, call a service or launch a browser.
