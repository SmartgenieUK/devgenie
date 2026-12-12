#!/bin/sh
# Status input becomes one safe display line. Plain POSIX sh: no Node, no jq.
input="$(tr '\n\r' '  ')"

# The first string value of a key in a JSON text, empty when absent. Escapes are decoded in one left-to-right pass:
# \" \\ \/ become the character, \n \r \t a space; any other escape is shown as written.
str() {
  JSON_TEXT="$(printf '%s' "$2" | sed -n -E "s/.*\"$1\"[[:space:]]*:[[:space:]]*\"(([^\"\\\\]|\\\\.)*)\".*/\\1/p" | head -n 1)" \
    LC_ALL=C awk 'BEGIN { s = ENVIRON["JSON_TEXT"]; o = ""
      for (i = 1; i <= length(s); i++) {
        c = substr(s, i, 1)
        if (c == "\\" && i < length(s)) {
          i++; c = substr(s, i, 1)
          if (c == "n" || c == "r" || c == "t") c = " "
          else if (c != "\"" && c != "\\" && c != "/") c = "\\" c
        }
        o = o c
      }
      printf "%s", o }'
}
object() { printf '%s' "$input" | sed -n -E "s/.*\"$1\"[[:space:]]*:[[:space:]]*(\\{[^}]*\\}).*/\\1/p" | head -n 1; }
blank() { case "$1" in *[![:space:]]*) return 1 ;; esac; return 0; }

model_obj="$(object model)"
name="$(str display_name "$model_obj")"
blank "$name" && name="$(str id "$model_obj")"
blank "$name" && name="model?"
model="$(printf '%s' "$name" | tr '\t' ' ')"

pct="$(printf '%s' "$input" | sed -n -E 's/.*"used_percentage"[[:space:]]*:[[:space:]]*(-?[0-9]+(\.[0-9]+)?([eE][-+]?[0-9]+)?).*/\1/p' | head -n 1)"

off=""
[ "${DEVGENIE_SESSIONS:-}" = "off" ] && off=1
project="${CLAUDE_PROJECT_DIR:-}"
[ -n "$project" ] || project="$(str project_dir "$(object workspace)")"
[ -n "$project" ] || project="$(str cwd "$input")"
[ -n "$project" ] || project="$(pwd)"
[ -e "$project/.devgenie/sessions.off" ] && off=1

if [ -n "$off" ]; then
  printf '%s\n' "$model"
elif [ -n "$pct" ]; then
  printf '%s · ctx %s%%\n' "$model" "$(awk -v p="$pct" 'BEGIN { x = p + 0.5; f = int(x); if (f > x) f--; printf "%d", f }')"
else
  printf '%s · ctx —\n' "$model"
fi
