#!/bin/sh
# write-marker.sh — writes a DevGenie gate marker from the tool response the skill saved exactly as returned.
# Source: devgenie-core client/scripts/write-marker.sh, published as the plugin's scripts/write-marker.sh.
# The public 0.3.26 bytes are pinned in test/fixtures/plugin-0.3.26/write-marker.sh (CR-265 band 3).
# It copies the fields the server returned and checks they are present; it holds no rating rule, and it never
# invents a value. The guards trust these files, so the model never types them.
#   write-marker.sh gate <response.json> <project>   -> .devgenie/gate.json (the server-signed fields, plus project and date)
#   write-marker.sh agent-gate <response.json>       -> .devgenie/agent-gate.json (the response's marker, unchanged)
set -eu

usage() {
  printf '%s\n' "usage: write-marker.sh gate <response.json> <project> | write-marker.sh agent-gate <response.json>" >&2
  exit 2
}

kind="${1:-}"
case "$kind" in
  gate) [ "$#" -eq 3 ] || usage; out=".devgenie/gate.json" ;;
  agent-gate) [ "$#" -eq 2 ] || usage; out=".devgenie/agent-gate.json" ;;
  *) usage ;;
esac
resp="$2"

refuse() {
  printf '%s\n' "DEVGENIE: $1 — $out was not written." >&2
  exit 1
}

command -v jq >/dev/null 2>&1 || refuse "jq is required but was not found. Install it (macOS: brew install jq · Windows: winget install jqlang.jq · Linux: apt-get install jq), or, if you have just installed it, restart Claude Code"
[ -f "$resp" ] || refuse "there is no saved response at $resp"
jq -e 'type == "object"' "$resp" >/dev/null 2>&1 || refuse "$resp is not a JSON object (save the tool's response exactly as returned)"

mkdir -p .devgenie
tmp="$(mktemp .devgenie/.marker.XXXXXX)"
raw="$tmp.jq"
trap 'rm -f "$tmp" "$raw"' 0

if [ "$kind" = gate ]; then
  project="$3"
  [ -n "$project" ] || refuse "the project name is empty (give the exact project you sent)"
  jq -e '(.verdict | IN("PASS", "CONDITIONAL", "FAIL")) and (.independent | type == "boolean")
    and (.scope | IN("mvp", "production"))
    and all(.grade, .receipt_id, .rated_at, .methodology_version, .arch_sha256, .signature; type == "string" and length > 0)' \
    "$resp" >/dev/null 2>&1 || refuse "the response is not a signed rating verdict (an error, or fields missing)"
  jq --arg project "$project" '{verdict, independent, scope, grade, receipt_id, project: $project, rated_at,
    methodology_version, arch_sha256, signature, date: .rated_at[0:10]}' "$resp" >"$raw" ||
    refuse "the marker could not be built"
else
  jq -e '.marker | type == "object" and (.verdict | IN("PASS", "CONDITIONAL", "FAIL")) and (.grade | type == "string")
    and (.independent | type == "boolean") and (.date | type == "string")' "$resp" >/dev/null 2>&1 ||
    refuse "the response carries no agent gate marker (an error, or fields missing)"
  # BUG-77: an unsigned result can never unlock the agent scaffold, so it is never saved.
  jq -e '.marker | all(.receipt_id, .eval_spec_sha256, .agent_spec_sha256, .signature; type == "string" and length > 0)' \
    "$resp" >/dev/null 2>&1 ||
    refuse "the server's answer is not signed; wait an hour and run /devgenie:agent-gate again, and if it happens twice email support@smartgenie.co.uk"
  jq '.marker' "$resp" >"$raw" || refuse "the marker could not be built"
fi
tr -d '\r' <"$raw" >"$tmp" || refuse "the marker could not be built"
mv -f "$tmp" "$out"
printf '%s\n' "DEVGENIE: wrote $out."

# BUG-97: the marker is a git-tracked record (methodology ARCH section 7), so it is committed here with the response it
# was copied from, and nothing else: a path-limited commit leaves whatever the developer staged staged. Outside a git
# work tree nothing more happens. A commit that cannot be made leaves the marker written and says so; it never fails.
# --literal-pathspecs: the two names are files, never patterns, so a name such as response[1].json selects only itself.
git rev-parse --is-inside-work-tree >/dev/null 2>&1 || exit 0
not_committed() {
  printf '%s\n' "DEVGENIE: $out was written but not committed ($1) — commit $out and $resp before /devgenie:slice." >&2
  exit 0
}
git --literal-pathspecs add -- "$out" "$resp" >/dev/null 2>&1 || not_committed "git could not stage them"
if git --literal-pathspecs diff --cached --quiet -- "$out" "$resp" 2>/dev/null; then
  printf '%s\n' "DEVGENIE: $out was already committed."
  exit 0
fi
verdict="$(jq -r '.verdict' "$out" 2>/dev/null || true)"
git --literal-pathspecs commit -q -m "docs: $kind marker ($verdict)" -- "$out" "$resp" >/dev/null 2>&1 || not_committed "git refused the commit"
printf '%s\n' "DEVGENIE: committed $out and $resp."
