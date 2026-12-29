#!/bin/sh
# DevGenie plugin: Claude Code runs this at each connection to the DevGenie server (the server entry's headersHelper)
# and adds the header it prints. It sends this plugin's version, read from the plugin's own manifest, so the version
# stays out of the server entry, where a value that changed with each release signed customers out at every update.
# It always prints one valid header and exits 0: with no readable version it sends the fixed word not-sent,
# the same word the server entry holds, which the server keeps as "version unknown". No network, no Node, no secret.
v=$(sed -n 's/^[[:space:]]*"version"[[:space:]]*:[[:space:]]*"\([0-9]\{1,4\}\.[0-9]\{1,4\}\.[0-9]\{1,4\}\)"[[:space:]]*,\{0,1\}[[:space:]]*$/\1/p' \
  "${CLAUDE_PLUGIN_ROOT:-.}/.claude-plugin/plugin.json" 2>/dev/null | head -n 1)
[ -n "$v" ] || v=not-sent
printf '{"X-DevGenie-Plugin-Version":"%s"}\n' "$v"
exit 0
