#!/bin/sh
# step-ledger.sh <step> <outcome> — appends one row to .devgenie/step-ledger.jsonl: {ts, step, outcome, project, task,
# tokens:null}. The served prompt names the step and outcome; task comes from CLAUDE.md's ACTIVE TASK line (else
# "unattributed") and project from the git root's name (else the current directory's). Token cost is reconciled at
# SessionEnd, never written here. Refuses, appending nothing, when a tool is missing, CLAUDE.md exists but cannot be
# read, git cannot read the repository, or the clock cannot be read.
# Plain POSIX sh (CR-265): no Node, no jq. Each string is escaped as jq -c escapes it, so the row is the same bytes.
set -eu

LEDGER=".devgenie/step-ledger.jsonl"

usage() {
  echo "usage: step-ledger.sh <step> <outcome>" >&2
  exit 2
}
refuse() {
  echo "DEVGENIE: $1; $LEDGER was not appended." >&2
  exit 1
}

[ "$#" -eq 2 ] && [ -n "$1" ] && [ -n "$2" ] || usage
step="$1"
outcome="$2"

for tool in date mkdir grep head sed basename git awk; do
  command -v "$tool" >/dev/null 2>&1 || refuse "$tool is required but was not found"
done

# A JSON string as jq -c writes it: \" \\ \b \f \n \r \t, \u00XX for other control characters and U+007F; other bytes
# as they are. The value comes through the environment, so awk sees its exact bytes.
json() {
  JSON_VALUE="$1" LC_ALL=C awk 'BEGIN {
    for (i = 1; i < 32; i++) e[sprintf("%c", i)] = sprintf("\\u%04x", i)
    e[sprintf("%c", 127)] = "\\u007f"
    e["\b"] = "\\b"; e["\f"] = "\\f"; e["\n"] = "\\n"; e["\r"] = "\\r"; e["\t"] = "\\t"
    e["\""] = "\\\""; e["\\"] = "\\\\"
    s = ENVIRON["JSON_VALUE"]; out = ""
    for (i = 1; i <= length(s); i++) { c = substr(s, i, 1); out = out ((c in e) ? e[c] : c) }
    printf "\"%s\"", out
  }'
}

# The task: "no ACTIVE TASK line" and "could not read CLAUDE.md" are never confused.
task=""
if [ -e CLAUDE.md ] || [ -L CLAUDE.md ]; then
  { [ -f CLAUDE.md ] && [ -r CLAUDE.md ]; } || refuse "CLAUDE.md exists but cannot be read"
  rc=0
  line="$(grep -ioE 'ACTIVE TASK( POINTER)?:[[:space:]]*[A-Za-z0-9._-]+' CLAUDE.md)" || rc=$?
  [ "$rc" -le 1 ] || refuse "CLAUDE.md exists but cannot be read"
  if [ "$rc" -eq 0 ]; then
    task="$(printf '%s\n' "$line" | head -n 1 | sed -E 's/.*:[[:space:]]*//')"
  fi
fi
task="${task:-unattributed}"

# The project: the git root's name; outside a repository the current directory's; any other git failure refuses.
rc=0
gout="$(git rev-parse --show-toplevel 2>&1)" || rc=$?
if [ "$rc" -eq 0 ]; then
  proj="$(basename "$gout")"
else
  case "$gout" in
    *"not a git repository"*) proj="$(basename "$(pwd)")" ;;
    *) refuse "git could not read this repository ($(printf '%s\n' "$gout" | head -n 1))" ;;
  esac
fi

ts="$(date -u +%Y-%m-%dT%H:%M:%SZ)" || refuse "could not read the clock"
[ -n "$ts" ] || refuse "could not read the clock"

row="{\"ts\":$(json "$ts"),\"step\":$(json "$step"),\"outcome\":$(json "$outcome"),\"project\":$(json "$proj"),\"task\":$(json "$task"),\"tokens\":null}"
mkdir -p .devgenie
printf '%s\n' "$row" >> "$LEDGER"
