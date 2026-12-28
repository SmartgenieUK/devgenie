#!/bin/sh
# guard.sh — DevGenie gate primitive. "The refusal is the product."
# Source: devgenie-core client/scripts/guard.sh, published as the plugin's scripts/guard.sh (CR-265 band 2). It is the
# plugin 0.3.8 guard (test/fixtures/plugin-0.3.8/guard.sh) in plain POSIX sh, with the same arms, messages and exit
# codes: the presence arms (intake, slice, agent-foundation, agent-slice) need only sh, POSIX utilities and git; the
# receipt and signature arms still use jq, openssl and base64.
# Verifies REAL artifacts on disk, never a state.json flag, so a hand-edited state
# file can never be used to skip a gate. Prints a clear reason and exits non-zero on block.
set -eu

phase="${1:-}"
here="$(cd "$(dirname "$0")" && pwd)"   # the plugin's scripts/, resolved before we leave it (keys/ sits beside it)
root="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
cd "$root"

block() { printf 'GATE BLOCKED (%s): %s\n' "$phase" "$1" >&2; exit 1; }
ok()    { printf 'GATE OK: %s\n' "$phase"; }

# Honest dependency check (BUG-03, as client/guard.sh): a tool missing from this session's PATH may still be installed (just
# installed, or an old PATH), so probe the common locations first. Every miss blocks. DEVGENIE_DEP_DIRS overrides the probe list.
dep_check() {
  command -v "$1" >/dev/null 2>&1 && return 0
  local d OLDIFS="$IFS"; IFS=:
  for d in ${DEVGENIE_DEP_DIRS:-/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin:/mingw64/bin:/c/ProgramData/chocolatey/bin:/c/Program Files/Git/usr/bin}; do
    [ -n "$d" ] || continue
    if [ -x "$d/$1" ] || [ -x "$d/$1.exe" ]; then IFS="$OLDIFS"; block "$1 is installed but not visible to this session — restart Claude Code (do not reinstall)."; fi
  done
  IFS="$OLDIFS"
  [ "$1" != jq ] || block "jq is required but was not found — install it (macOS: brew install jq · Windows: winget install jqlang.jq · Linux: apt-get install jq) and retry. If you have just installed it, restart Claude Code."
  block "$1 is required but not installed — it ships with Git for Windows, macOS and most Linux distributions; install it and retry."
}

# Verifies a signature file over a payload file with the keys bundled with the plugin (current plus grace); never a key
# from the marker, the environment or the network. Any one verifying is enough. Blocks when the install has no key.
key_verifies() {
  local k have_key=""
  for k in "$here/../keys/"*.pem; do
    [ -f "$k" ] || continue
    have_key=1
    if openssl dgst -sha256 -verify "$k" -signature "$1" "$2" >/dev/null 2>&1; then return 0; fi
  done
  [ -n "$have_key" ] || block "this plugin install has no gate key — reinstall the plugin."
  return 1
}

# BUG-77: an agent spec is compared by its value, so its file may hold only what jq and DevGenie's server read the same
# way. This checks the raw text, before jq reads it and loses the difference: no NUL byte, only JSON words and numbers
# outside the strings, and no number written with more than 17 digits. The strings are skipped by splitting at each quote;
# a quote after an odd run of backslashes is inside the string. Leading zeros of a decimal are not counted.
plain_spec() {
  local again="then run /devgenie:agent-gate in a fresh session." odd
  [ -z "$(LC_ALL=C tr -dc '\000' < "$1" | LC_ALL=C tr '\000' x)" ] ||
    block "$1 holds a NUL byte, so it is damaged — restore it, or run /devgenie:agent-foundation, $again"
  odd="$(LC_ALL=C awk 'BEGIN { RS = "\"" }
    NR == 1 { sub(/^\357\273\277/, "") }
    inside { if (!(match($0, /\\+$/) && RLENGTH % 2)) inside = 0; next }
    { inside = 1; print }
    END { print "#end" }' < "$1" | LC_ALL=C tr '{}[],: \t\r' '\n\n\n\n\n\n\n\n\n' | LC_ALL=C awk '
    $0 == "" || $0 == "true" || $0 == "false" || $0 == "null" { next }
    $0 == "#end" && odd == "" { odd = "fine"; next }
    $0 !~ /^-?(0|[1-9][0-9]*)([.][0-9]+)?([eE][-+]?[0-9]+)?$/ { odd = "word"; exit }
    length($0) > 17 { d = $0; sub(/[eE].*/, "", d); gsub(/[-.]/, "", d); sub(/^0+/, "", d)
      if (length(d) > 17) { odd = substr($0, 1, 40); exit } }
    END { print odd }')"
  case "$odd" in
    fine) ;;
    "") block "could not read $1." ;;
    word) block "$1 is not JSON (something outside the quotes is not a JSON word or number) — correct it, $again" ;;
    *) block "$1 has a number with more than 17 digits ($odd) — write a long id in quotes, or shorten the decimal, $again" ;;
  esac
}
# What `jq -cjS` prints for a spec with every number an ordinary double is the text the server hashed (canonicalSpec).
agent_spec_jq='def plain: if type == "object" then . as $o | reduce keys_unsorted[] as $k ({}; .[$k] = ($o[$k] | plain))
  elif type == "array" then map(plain) elif type == "number" then . + 0 else . end; plain'

# CR-210 row 8, shared by the foundation and scaffold phases: the intake result must carry DevGenie's signed receipt,
# the receipt must verify against a key bundled with the plugin over the exact bytes the server signs
# (canonicalIntakeReceipt), and only then does PASS or CONDITIONAL unlock. A result without a verifying receipt blocks
# (owner ruling HITL-017 as superseded: the old intake is discontinued). Needs jq (the caller checks it). Leaves $tmp
# (removed on exit) for the caller to reuse.
intake_receipt() {
  [ -s .devgenie/intake.json ] || block "no intake result — run /devgenie:intake first ($phase refuses without a passed intake)."
  [ "$(jq -r '.gate // empty' .devgenie/intake.json 2>/dev/null || true)" = "intake" ] || block ".devgenie/intake.json is not an intake marker (missing gate==\"intake\") — re-run /devgenie:intake."
  dep_check openssl
  dep_check base64
  sig="$(jq -r '.receipt.signature? // empty' .devgenie/intake.json 2>/dev/null || true)"
  [ -n "$sig" ] || block "the intake result has no signed receipt — re-run /devgenie:intake (a result recorded before plugin 0.3.7 needs one re-run)."
  tmp="$(mktemp -d)"
  trap 'rm -rf "$tmp"' EXIT
  # The server's sort is JavaScript's (UTF-16 code units); jq's sort is by code point. u16 is the sort key that
  # makes them agree: a code point above U+FFFF becomes its surrogate pair.
  # js writes JSON.stringify's bytes: jq's own escaping is identical except that it escapes U+007F, which
  # JSON.stringify writes raw, so each string is escaped by jq between its U+007F characters.
  defs='def u16: [explode[] | if . > 65535 then ((. - 65536) / 1024 | floor) + 55296, ((. - 65536) % 1024) + 56320 else . end];
    def cites: [.[] | [.file, .line]] | sort_by((.[0] | u16), .[1]);
    def js: if type == "array" then "[" + (map(js) | join(",")) + "]"
      elif type == "string" then "\"" + (split("\u007f") | map(tojson | .[1:-1]) | join("\u007f")) + "\""
      else tojson end;'
  # The receipt's own signed rule_version picks the card's questions and the array version (CR-223): relabelling a
  # receipt changes signed bytes, so it cannot pick the other recipe and still verify. Version 4 (CR-276 slice 6, a decision
  # made from answers) is version 3's array plus each rating's reason at the end.
  local rv rver keys
  rv="$(jq -r '.rule_version // empty' .devgenie/intake.json 2>/dev/null || true)"
  case "$rv" in
    intake-rule/2) rver=2; keys='["solution_type","industry_vertical","users","data_handled","regulations","existing_estate","preferences","delivery_shape","ai_use"]' ;;
    intake-rule/3|intake-rule/4) rver="${rv#intake-rule/}"; keys='["solution_type","industry_vertical","users","data_handled","regulations","existing_estate","preferences","delivery_shape","ai_use","ui","design_system","accessibility"]' ;;
    *) block "the intake result's rule version '$rv' is not one this plugin knows — update the plugin and re-run /devgenie:intake." ;;
  esac
  # cardDigest: the card in question order, values, choices and citations sorted.
  jq -j --argjson keys "$keys" "$defs"' .card as $c | [$keys[] as $k | $c[$k] as $a |
    if $a.status != "answered" then [$k, $a.status, []]
    elif ($a.choices | type) == "array" then [$k, $a.status, ([$a.choices[] | [.force, .value, (.citations | cites)] | js] | sort_by(u16))]
    else [$k, $a.status, [($a.values | sort_by(u16)), ($a.citations | cites)]] end] | js' \
    .devgenie/intake.json > "$tmp/card.bin" 2>/dev/null || block "the intake result's card cannot be read — re-run /devgenie:intake."
  card="$(openssl dgst -sha256 < "$tmp/card.bin")"; card="$(printf '%s' "$card" | tr -d '\r')"; card="${card##* }"
  case "$card" in *[!0-9a-f]*) card="" ;; esac
  [ "${#card}" -eq 64 ] || block "could not hash the intake result's card with openssl."
  # canonicalIntakeReceipt: a fixed-order JSON array, rebuilt from the marker alone.
  jq -j --arg card "$card" --argjson rver "$rver" "$defs"' ["devgenie-intake-receipt", $rver, .rule_version, .bank_version, .verdict, .starting_type,
      .depth, .facts.personal_data, .facts.regulated_data, .facts.governed_industry, .facts.volume_stated,
      .facts.multi_customer, .facts.agent_track, .receipt.ratings_sha256, .receipt.card_sha256, $card,
      .open_for_foundation, .next_gap.element, .next_gap.rating, .receipt.receipt_id, .receipt.decided_at]
      + (if $rver >= 3 then [(if .triage == null then null else [.triage[] | [.part, .call, .security_finding, (.citations | cites)]] end)] else [] end)
      + (if $rver == 4 then [[.reasons[] | [.element, .settled_by, (.citations | cites),
          (if .lowered == null then null else [.lowered.from, (.lowered.citations | cites)] end)]]] else [] end) | js' \
    .devgenie/intake.json > "$tmp/intake-payload.bin" 2>/dev/null || block "the intake result cannot be read — re-run /devgenie:intake."
  printf '%s' "$sig" | base64 -d > "$tmp/intake-sig.bin" 2>/dev/null || block "the intake result's signature is malformed — re-run /devgenie:intake."
  key_verifies "$tmp/intake-sig.bin" "$tmp/intake-payload.bin" || block "the intake result's receipt does not verify — it was edited or not issued by DevGenie; re-run /devgenie:intake."
  local v
  v="$(jq -r '.verdict' .devgenie/intake.json)"
  [ "$v" = "PASS" ] || [ "$v" = "CONDITIONAL" ] || block "intake verdict is '$v' — supply what intake asks for and re-run /devgenie:intake."
}

case "$phase" in
  intake)
    # Front door: docs/inputs/ must hold REAL material, not just the seed README that
    # scaffold writes (the known false-green). Thin presence — semantic adequacy is the
    # served intake rubric's job, not this guard's.
    [ -d docs/inputs ] || block "docs/inputs/ missing — create it and add the raw brief / discovery notes."
    real=""
    for f in docs/inputs/*; do
      [ -f "$f" ] || continue                         # nullglob-safe: empty dir leaves the literal glob, skipped here
      [ "$(basename "$f")" = "README.md" ] && continue
      [ -s "$f" ] || continue
      real="$f"; break
    done
    [ -n "$real" ] || block "docs/inputs/ holds no real material (only the seed README / empty) — add your brief / discovery notes, then run /devgenie:intake."
    ok ;;
  intake-receipt)
    # The check before drafting (the foundation skill's step 1): a signed intake result, PASS or CONDITIONAL; no ARCH.md yet.
    dep_check jq
    intake_receipt
    ok ;;
  foundation)
    # Ready to rate: intake passed AND ARCH.md + ASSUMPTIONS exist. A foundation may only be
    # rated if built from inputs that cleared the intake gate — so a
    # thin-input build can never reach a PASS marker.
    dep_check jq
    intake_receipt
    [ -s ARCH.md ] || block "ARCH.md is missing or empty — run /devgenie:foundation first."
    [ -s docs/ASSUMPTIONS.md ] || block "docs/ASSUMPTIONS.md is missing or empty."
    ok ;;
  scaffold)
    dep_check jq
    # CR-210 row 8: a signed gate result does not prove a verified intake (the rating never reads the receipt), so
    # scaffold checks the intake receipt itself, before the gate. The gate's files go in the same $tmp.
    intake_receipt
    [ -s .devgenie/gate.json ] || block "no rating verdict — run /devgenie:gate first."
    # BUG-09 (contract §4.4): DevGenie signs every gate result; the guard holds the public key only, so it can
    # confirm a PASS but never forge one. A hand-written or hand-edited result does not verify and blocks.
    dep_check openssl
    dep_check base64
    v="$(jq -r '.verdict' .devgenie/gate.json)"
    ind="$(jq -r '.independent' .devgenie/gate.json)"
    [ "$v" = "PASS" ] || block "rating verdict is '$v', not PASS — address the scorecard in /devgenie:foundation."
    [ "$ind" = "true" ] || block "the gate was not independent — re-run /devgenie:gate in a fresh session."
    scope="$(jq -r '.scope // empty' .devgenie/gate.json)"
    [ "$scope" = "mvp" ] || [ "$scope" = "production" ] || block "the gate result has an unknown scope '$scope' — re-run /devgenie:gate."
    sig="$(jq -r '.signature // empty' .devgenie/gate.json)"
    [ -n "$sig" ] || block "the gate result is not signed — re-run /devgenie:gate with this plugin version (results recorded before 0.3.1 need one re-rate)."
    # The exact signed bytes (the server's canonicalGate, as client/guard.sh rebuilds them): nine elements on a
    # v1.9+ result, eight on an older one; jq -cj matches the server's JSON.stringify byte for byte.
    jq -cj 'if has("arch_sha256") then [.verdict,.independent,.scope,.grade,.receipt_id,.project,.rated_at,.methodology_version,.arch_sha256] else [.verdict,.independent,.scope,.grade,.receipt_id,.project,.rated_at,.methodology_version] end' \
      .devgenie/gate.json > "$tmp/payload.bin"
    printf '%s' "$sig" | base64 -d > "$tmp/sig.bin" 2>/dev/null || block "the gate result's signature is malformed — re-run /devgenie:gate."
    key_verifies "$tmp/sig.bin" "$tmp/payload.bin" || block "the gate result's signature does not verify — it was edited or not issued by DevGenie; re-run /devgenie:gate."
    # BUG-17: the signature covers the hash of the architecture that was rated, so the ARCH.md on disk must still be that
    # text. The server hashed the LF text it was sent; a Windows checkout may hold the same text with CRLF, so carriage
    # returns are removed before hashing. A result with no hash (recorded before contract v1.9) binds no architecture.
    want_sha="$(jq -r '.arch_sha256 // empty' .devgenie/gate.json)"
    [ -n "$want_sha" ] || block "the gate result has no architecture hash — re-run /devgenie:gate with this plugin version (it binds the rating to ARCH.md)."
    [ -s ARCH.md ] || block "ARCH.md is missing or empty — the gate rated an architecture that is no longer there; restore it or re-run /devgenie:gate."
    LC_ALL=C tr -d '\015' < ARCH.md > "$tmp/arch.bin" || block "could not read ARCH.md."
    have="$(openssl dgst -sha256 < "$tmp/arch.bin")" || block "could not hash ARCH.md with openssl."
    have="$(printf '%s' "$have" | tr -d '\r')"; have="${have##* }"
    case "$have" in *[!0-9a-f]*) have="" ;; esac
    [ "${#have}" -eq 64 ] || block "could not hash ARCH.md with openssl."
    [ "$have" = "$want_sha" ] || block "ARCH.md changed since the gate rated it — re-run /devgenie:gate on the current ARCH.md before scaffolding."
    # The scope the caller is about to request (optional second argument): an mvp result unlocks mvp only.
    want="${2:-}"
    case "$want" in
      ""|mvp) ;;
      production) [ "$scope" = "production" ] || block "the gate result covers mvp only — re-run /devgenie:gate at production scope before a production scaffold." ;;
      *) block "unknown scaffold scope '$want'" ;;
    esac
    echo "UNLOCK $scope" ;;
  slice)
    [ -d contracts ] || block "no contracts/ directory — run /devgenie:scaffold first."
    [ -s docs/TASK_INDEX.md ] || block "docs/TASK_INDEX.md is missing or empty."
    # The token ledger, that exact file only, is left out: its session-end row is written after the session's last
    # commit and rides in the slice's own commit (owner ruling HITL-204, BUG-97).
    [ -z "$(git status --porcelain | grep -v -x '.. metrics/token-ledger[.]jsonl')" ] || block "working tree is not clean — commit or stash before a slice (Definition of Ready)."
    ok ;;
  agent-foundation)
    # agent analogue of `foundation` (run by agent-gate): the eval spec AND agent spec must
    # exist & be non-empty before the agent gate can rate them. Filenames are
    # <agent>.eval-spec.json / <agent>.agent-spec.json (agent-id varies) — accept any.
    # Presence, and a file the guard and the server read alike; schema conformance is rate_agent_foundation's job, server-side.
    have_eval=""
    for f in *.eval-spec.json; do
      [ -s "$f" ] || continue
      have_eval="$f"; break
    done
    have_agent=""
    for f in *.agent-spec.json; do
      [ -s "$f" ] || continue
      have_agent="$f"; break
    done
    [ -n "$have_eval" ]  || block "no <agent>.eval-spec.json — run /devgenie:agent-foundation first (nothing to rate)."
    [ -n "$have_agent" ] || block "no <agent>.agent-spec.json — run /devgenie:agent-foundation first (nothing to rate)."
    # BUG-77: said here, before the rating, so that a PASS is never followed by this refusal.
    for f in *.eval-spec.json *.agent-spec.json; do
      if [ -s "$f" ]; then plain_spec "$f"; fi
    done
    ok ;;
  agent-scaffold)
    # Key agent rule: cannot scaffold an agent until an INDEPENDENT agent gate recorded
    # a PASS (analogue of `scaffold`). Reads .devgenie/agent-gate.json. BUG-77 (contract section 4.4a): the PASS must
    # carry DevGenie's signature and be for the two spec files now on disk. Optional second argument: the agent's name.
    dep_check jq
    # CR-223 item 2 (HITL-022): a passed agent gate does not prove a verified intake, so agent-scaffold checks the
    # intake receipt itself, before the agent gate, as the scaffold arm does.
    intake_receipt
    [ -s .devgenie/agent-gate.json ] || block "no agent rating-gate result — run /devgenie:agent-gate in a fresh session first."
    marker=.devgenie/agent-gate.json
    jq -es 'length == 1 and (.[0] | type == "object")' "$marker" >/dev/null 2>&1 || block "the agent gate result cannot be read — run /devgenie:agent-gate again in a fresh session."
    v="$(jq -r '.verdict // empty' .devgenie/agent-gate.json)"
    ind="$(jq -r '.independent // empty' .devgenie/agent-gate.json)"
    [ "$v" = "PASS" ] || block "agent gate verdict is '$v', not PASS — address the scorecard in /devgenie:agent-foundation."
    [ "$ind" = "true" ] || block "agent gate result is not marked independent — re-run /devgenie:agent-gate in a fresh session."
    sig="$(jq -r '.signature // empty' "$marker")"
    [ -n "$sig" ] || block "the agent gate result is not signed — run /devgenie:agent-gate once in a fresh session, then this command again (results recorded before DevGenie signed them need one new rating)."
    # The exact signed bytes (the server's canonicalAgentGate).
    jq -cj '["devgenie-agent-gate", 1, .verdict, .grade, .independent, .date, .receipt_id, .eval_spec_sha256, .agent_spec_sha256]' "$marker" > "$tmp/agent-payload.bin"
    { printf '%s' "$sig" | base64 -d > "$tmp/agent-sig.bin" 2>/dev/null && key_verifies "$tmp/agent-sig.bin" "$tmp/agent-payload.bin"; } ||
      block "the agent gate result's signature does not verify — it was edited or not issued by DevGenie; run /devgenie:agent-gate again in a fresh session."
    agent="${2:-}"
    if [ -z "$agent" ]; then
      for f in *.agent-spec.json; do
        [ -f "$f" ] || continue
        [ -z "$agent" ] || block "this project has more than one agent — name the one to scaffold: guard.sh agent-scaffold <agent>."
        agent="${f%.agent-spec.json}"
      done
      [ -n "$agent" ] || block "no <agent>.agent-spec.json — restore it, or run /devgenie:agent-foundation."
    fi
    case "$agent" in */*) block "'$agent' is not an agent name — give the <agent> of <agent>.agent-spec.json, with no folder." ;; esac
    for kind in eval agent; do
      f="$agent.$kind-spec.json"
      [ -s "./$f" ] || block "$f is missing or empty — restore it, or run /devgenie:agent-foundation."
      plain_spec "$f"
      one=0; jq -es 'length == 1' "./$f" >/dev/null 2>&1 || one=$?
      [ "$one" -le 1 ] || block "$f is not JSON that jq can read (a broken file, or an invalid character) — correct it, then run /devgenie:agent-gate for $agent in a fresh session."
      [ "$one" -eq 0 ] || block "$f holds no JSON value, or more than one — keep one spec in the file, then run /devgenie:agent-gate for $agent in a fresh session."
      jq -cjS "$agent_spec_jq" "./$f" > "$tmp/spec.bin" 2>/dev/null || block "$f could not be read by jq — run /devgenie:agent-foundation."
      if LC_ALL=C grep -q "$(printf '\357\277\275')" "$tmp/spec.bin"; then
        block "$f holds a broken character (U+FFFD, or half of an emoji) — retype that text, then run /devgenie:agent-gate for $agent in a fresh session."
      fi
      have="$(openssl dgst -sha256 < "$tmp/spec.bin")" || block "could not hash $f with openssl."
      have="$(printf '%s' "$have" | tr -d '\r')"; have="${have##* }"
      [ "$have" = "$(jq -r ".${kind}_spec_sha256" "$marker")" ] || block "$f is not the spec the agent gate rated — it changed since, or the result is for another agent; run /devgenie:agent-gate for $agent in a fresh session."
    done
    ok ;;
  agent-slice)
    # Ready to run the prompt->eval->revise loop: the agent scaffold must exist — an
    # eval harness runner AND a versioned prompt (prompt v1.0). The server's scaffold_agent writes the
    # runner at evals/run-evals.sh; evals/<agent>/run-evals.sh is the pre-0.3.0 layout.
    have_runner=""
    for f in evals/run-evals.sh evals/*/run-evals.sh; do
      [ -s "$f" ] || continue
      have_runner="$f"; break
    done
    have_prompt=""
    for f in prompts/*.v*.md; do
      [ -s "$f" ] || continue
      have_prompt="$f"; break
    done
    [ -n "$have_runner" ] || block "no eval harness (evals/run-evals.sh) — run /devgenie:agent-scaffold first."
    [ -n "$have_prompt" ] || block "no versioned prompt (prompts/<agent>.v*.md) — run /devgenie:agent-scaffold first."
    ok ;;
  *)
    echo "usage: guard.sh <intake|intake-receipt|foundation|scaffold|slice|agent-foundation|agent-scaffold|agent-slice>" >&2
    exit 2 ;;
esac
