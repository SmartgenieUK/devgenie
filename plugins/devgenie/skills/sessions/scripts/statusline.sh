#!/bin/sh
# DevGenie status line: model | context-left bar | dir | git branch | cost
# Same output as the Node version (statusline.js). Plain POSIX sh, awk, sed, dd and tr: no Node, no jq.
# Reads the Claude Code status-line JSON on stdin; prints one line. Never fabricates a value.
# Always prints: if stdin never closes (a Windows spawn quirk), what arrived within 400 ms is used.
# dd copies byte by byte so nothing waits in a buffer; the timer stops it if the end never comes.
exec 3<&0
input="$( { dd bs=1 <&3 2>/dev/null & p=$!
  ( sleep 0.4 2>/dev/null || sleep 1; kill "$p" 2>/dev/null ) >/dev/null 2>&1 & k=$!
  wait "$p"; kill "$k" 2>/dev/null; } 2>/dev/null | tr '\n\r' '  ')"

# get TEXT KEY: the raw value of KEY in the outermost JSON object of TEXT (the last one, as JSON.parse keeps), or empty.
# TEXT that is not one balanced object (brackets, strings and their escapes) counts as unreadable, so every field is empty, as when
# the Node version's JSON.parse fails. This is a structural check, not a full JSON parser.
get() {
  printf '%s' "$1" | LC_ALL=C awk -v want="$2" '{ s = s $0 } END {
    n = length(s); depth = 0; ins = 0; esc = 0; key = ""; tok = ""; val = ""; start = 0; found = ""
    for (i = 1; i <= n; i++) {
      c = substr(s, i, 1)
      if (ins) { if (esc) { esc = 0; if (index("\"\\/bfnrtu", c) == 0 || (c == "u" && substr(s, i + 1, 4) !~ /^[0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F]$/)) exit }
        else if (c == "\t") exit; else if (c == "\\") esc = 1; else if (c == "\"") { ins = 0; if (depth == 1 && !start) tok = substr(s, ts + 1, i - ts - 1) } ; continue }
      if (c == " " || c == "\t") continue
      if (depth == 0 && (seen || c != "{")) exit
      if (c == "\"") { ins = 1; ts = i; if (depth == 1 && !start) tok = ""; continue }
      if (depth == 1 && c == ":" && !start) { key = tok; start = i + 1; continue }
      if (c == "{" || c == "[") { stack[++depth] = c; seen = 1; continue }
      if (c == "}" || c == "]") {
        if (depth == 0 || (c == "}") != (stack[depth] == "{")) exit
        if (depth == 1 && start) { if (key == want) found = substr(s, start, i - start); start = 0 }
        depth--; continue
      }
      if (depth == 1 && c == ",") { if (start && key == want) found = substr(s, start, i - start); start = 0 }
    }
    if (!seen || depth || ins) exit
    sub(/^[ \t]+/, "", found); sub(/[ \t]+$/, "", found); printf "%s", found }'
}
# text RAW: a JSON string value decoded, \uXXXX escapes as UTF-8; empty for a non-string.
text() {
  printf '%s' "$1" | LC_ALL=C awk '{ s = s $0 } END {
    if (substr(s, 1, 1) != "\"") exit
    n = length(s) - 1; o = ""
    for (i = 2; i < n + 1; i++) {
      c = substr(s, i, 1)
      if (c == "\\") { i++; c = substr(s, i, 1)
        if (c == "n") c = "\n"; else if (c == "t") c = "\t"; else if (c == "r") c = "\r"; else if (c == "b") c = "\b"; else if (c == "f") c = "\f"
        else if (c == "u") { h = tolower(substr(s, i + 1, 4)); v = 0
          for (j = 1; j <= 4; j++) v = v * 16 + index("0123456789abcdef", substr(h, j, 1)) - 1
          if (h !~ /^[0-9a-f][0-9a-f][0-9a-f][0-9a-f]$/) c = "\\u"
          else { i += 4
            # A surrogate pair joins into one code point; a lone surrogate prints as U+FFFD, as Node writes it.
            if (v >= 55296 && v < 56320 && substr(s, i + 1, 2) == "\\u") { h = tolower(substr(s, i + 3, 4)); w = 0
              for (j = 1; j <= 4; j++) w = w * 16 + index("0123456789abcdef", substr(h, j, 1)) - 1
              if (h ~ /^[0-9a-f][0-9a-f][0-9a-f][0-9a-f]$/ && w >= 56320 && w < 57344) { v = 65536 + (v - 55296) * 1024 + (w - 56320); i += 6 } }
            if (v >= 55296 && v < 57344) v = 65533
            # UTF-8, one byte at a time.
            if (v < 128) c = sprintf("%c", v)
            else if (v < 2048) c = sprintf("%c%c", 192 + int(v / 64), 128 + v % 64)
            else if (v < 65536) c = sprintf("%c%c%c", 224 + int(v / 4096), 128 + int(v / 64) % 64, 128 + v % 64)
            else c = sprintf("%c%c%c%c", 240 + int(v / 262144), 128 + int(v / 4096) % 64, 128 + int(v / 64) % 64, 128 + v % 64) } }
      }
      o = o c
    }
    printf "%s", o }'
}

cw="$(get "$input" context_window)"
model="$(text "$(get "$(get "$input" model)" display_name)")"; [ -n "$model" ] || model="Claude"

# Context left and cost, with JavaScript's Number(), Math.round and toFixed(2): null is 0, absent is NaN.
set -- $(LC_ALL=C awk -v u="$(get "$cw" used_percentage)" -v r="$(get "$cw" remaining_percentage)" \
  -v t="$(get "$cw" total_input_tokens)" -v z="$(get "$cw" context_window_size)" -v c="$(get "$(get "$input" cost)" total_cost_usd)" '
  BEGIN {
    split("u r t z c", key, " "); w["u"] = u; w["r"] = r; w["t"] = t; w["z"] = z; w["c"] = c
    for (i = 1; i <= 5; i++) { x = w[key[i]]; y = "NaN"
      if (x == "null" || x == "false") y = 0; else if (x == "true") y = 1
      else { if (x ~ /^"/) { x = substr(x, 2, length(x) - 2); gsub(/^[ \t]+|[ \t]+$/, "", x); if (x == "") x = 0 }
        if (x ~ /^-?([0-9]+\.?[0-9]*|\.[0-9]+)([eE][-+]?[0-9]+)?$/ && x + 0 == x + 0 && x - x == 0) y = x + 0 }
      n[key[i]] = y }
    p = n["u"]
    if (p == "NaN") { a = n["t"]; b = n["z"]; p = (b != "NaN" && b > 0) ? (a == "NaN" ? "NaN" : a / b * 100) : 0 }
    if (p != "NaN") { q = int(p + 0.5); if (q > p + 0.5) q--; p = q < 0 ? 0 : (q > 100 ? 100 : q) }
    x = n["r"]; if (x == "NaN") x = (p == "NaN") ? "NaN" : 100 - p
    if (x != "NaN") { q = int(x + 0.5); if (q > x + 0.5) q--; x = q < 0 ? 0 : (q > 100 ? 100 : q) }
    f = 0; e = 0
    if (x != "NaN") { y = x / 100 * 10; f = int(y + 0.5); if (f > y + 0.5) f--; e = 10 - f }
    k = n["c"]; m = "-"
    # toFixed(2) rounds the exact value, an exact tie upwards; printf rounds the exact value, a tie to even.
    if (k != "NaN") { g = (k < 0) ? "-" : ""; if (k < 0) k = -k; m = g sprintf("%.2f", sprintf("%.40f", k) ~ /\.[0-9][0-9]50*$/ ? k + 0.001 : k) }
    printf "%s %d %d %s\n", x, f, e, m }')
remaining="$1"; filled="$2"; empty="$3"; cost="$4"

E="$(printf '\033')"
reset="${E}[0m"; dim="${E}[2m"; cyan="${E}[36m"; green="${E}[32m"; yellow="${E}[33m"; red="${E}[31m"; magenta="${E}[35m"
bc="$green"
if [ "$remaining" != NaN ]; then if [ "$remaining" -le 15 ]; then bc="$red"; elif [ "$remaining" -le 40 ]; then bc="$yellow"; fi; fi
bar="${bc}$(awk -v f="$filled" -v e="$empty" -v d="$dim" 'BEGIN { for (i = 0; i < f; i++) printf "█"; printf "%s", d; for (i = 0; i < e; i++) printf "░" }')${reset}"

dir="$(text "$(get "$(get "$input" workspace)" current_dir)")"; [ -n "$dir" ] || dir="$(text "$(get "$input" cwd)")"; [ -n "$dir" ] || dir="$(pwd)"
dirname="$(printf '%s' "$dir" | sed -e 's#[\\/]*$##' -e 's#.*[\\/]##')"; [ -n "$dirname" ] || dirname="$dir"

branch="$(git -C "$dir" rev-parse --abbrev-ref HEAD 2>/dev/null)" || branch="" # a failed git shows no branch

sep="${dim} | ${reset}"
out="${magenta}${model}${reset}${sep}${bar} ${bc}${remaining}%${reset}${dim} ctx left${reset}${sep}${cyan}${dirname}${reset}"
[ -n "$branch" ] && out="$out${sep}${dim}⎇ ${reset}${green}${branch}${reset}"
[ "$cost" != - ] && out="$out${sep}${yellow}\$${cost}${reset}"
printf '%s' "$out"
