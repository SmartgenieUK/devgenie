#!/bin/sh
# Local environment preflight only; the host owns sign-in and connectivity.
MIN_CLAUDE_VERSION=2.1.154
DEPS='node jq openssl base64'
NODE_INSTALL_URL='https://nodejs.org'
SIGNIN_LINE='To sign in: in Claude Code run /mcp, choose plugin:devgenie:devgenie-core, then Authenticate (or accept the first-use prompt).'

# With --record <sign-in outcome> (the skill's last step), the same checks run silently and each step's outcome is appended
# to this folder's step ledger by the plugin's step-ledger script (its file, never a sign-in store): steps setup:claude-version,
# setup:node, setup:jq, setup:openssl, setup:base64 and setup:sign-in, each outcome "passed", "failed: <why>" or
# "skipped: <why>". Nothing else is written; without --record nothing is written at all.
RECORD=no
SIGNIN_OUTCOME=''
if [ "${1-}" = --record ]; then
    [ "$#" -eq 2 ] || { printf '%s\n' 'usage: setup.sh [--record "passed" | "failed: <why>" | "skipped: <why>"]' >&2; exit 2; }
    case "${2-}" in
        passed|'failed: '?*|'skipped: '?*) ;;
        *) printf '%s\n' 'usage: setup.sh [--record "passed" | "failed: <why>" | "skipped: <why>"]' >&2; exit 2;;
    esac
    RECORD=yes
    SIGNIN_OUTCOME=$2
    exec 3>&1 1>/dev/null
fi
dep_outcomes=''

normalize_paths() {
    tr -d '\r' | awk '
    {
        gsub(/\\/,"/")
        if ($0 ~ /^[A-Za-z]:\//) $0="/" tolower(substr($0,1,1)) substr($0,3)
        if ($0 ~ /^\// && $0 !~ /^\/\//) print
    }'
}
os=$(uname -s 2>/dev/null)
windows=no
case "$os" in MINGW*|MSYS*|CYGWIN*) windows=yes;; esac
roots='/usr/local/bin
/opt/homebrew/bin
/usr/bin
/bin'
uncertain=no
if [ "$windows" = yes ]; then
    roots='/c/ProgramData/chocolatey/bin
/c/Program Files/Git/usr/bin
/c/Program Files/Git/mingw64/bin
/c/Program Files/nodejs
/c/Program Files (x86)/nodejs'
    for appdir in "${LOCALAPPDATA-}" "${APPDATA-}"; do
        [ -n "$appdir" ] || continue
        roots="$roots
$(printf '%s\n' "$appdir/npm" | normalize_paths)"
    done
    if [ -n "${LOCALAPPDATA-}" ]; then
        roots="$roots
$(printf '%s\n' "$LOCALAPPDATA/Programs/nodejs" | normalize_paths)"
    fi
fi
# Test isolation replaces all fixed/environment-derived roots, even when empty.
if [ "${DEVGENIE_SETUP_TEST_PROBE_ROOTS+x}" = x ]; then
    roots=$DEVGENIE_SETUP_TEST_PROBE_ROOTS
fi
if [ "$windows" = yes ]; then
    if command -v powershell.exe >/dev/null 2>&1; then
        for scope in Machine User; do
            if paths=$(powershell.exe -NoProfile -Command "[Environment]::GetEnvironmentVariable('Path','$scope')" 2>/dev/null); then
                roots="$roots
$(printf '%s\n' "$paths" | tr ';' '\n' | normalize_paths)"
            else
                uncertain=yes
            fi
        done
    else
        uncertain=yes
    fi
fi

missing=''
stale=''
missing_details=''
stale_details=''
for dep in $DEPS; do
    found=$(command -v "$dep" 2>/dev/null)
    dep_state=missing
    if [ -n "$found" ] && [ -x "$found" ] && [ ! -d "$found" ]; then
        dep_state=ok
    else
        while IFS= read -r directory; do
            [ -n "$directory" ] || continue
            if { [ -f "$directory/$dep" ] && [ -x "$directory/$dep" ]; } ||
               { [ -f "$directory/$dep.exe" ] && [ -x "$directory/$dep.exe" ]; }; then
                dep_state=needs-restart
                break
            fi
        done <<EOF_ROOTS
$roots
EOF_ROOTS
    fi
    case "$dep" in
        node) practices='/devgenie:task; /devgenie:sessions; /devgenie:test; /devgenie:cac; /devgenie:evidence; /devgenie:raise; /devgenie:coarch; /devgenie:executor; /devgenie:uninstall; /devgenie:hitl; /devgenie:new; /devgenie:close recording and task-pointer changes; /devgenie:compactorclear recording; /devgenie:dashboard';;
        jq) practices='/devgenie:task token recording; /devgenie:new; /devgenie:intake; /devgenie:foundation; /devgenie:gate; /devgenie:scaffold; /devgenie:agent-foundation receipt checks; /devgenie:agent-gate; /devgenie:agent-scaffold; /devgenie:agent-slice';;
        openssl) practices='/devgenie:new; /devgenie:foundation; /devgenie:gate; /devgenie:scaffold; /devgenie:agent-foundation; /devgenie:agent-scaffold';;
        base64) practices='/devgenie:foundation; /devgenie:gate; /devgenie:scaffold; /devgenie:agent-foundation; /devgenie:agent-scaffold';;
    esac
    if [ "$dep_state" != ok ]; then
        detail=$(printf 'Dependency %s: %s; needed for: %s' "$dep" "$dep_state" "$practices")
        case "$dep_state" in
            missing) missing_details="${missing_details}${detail}
";;
            needs-restart) stale_details="${stale_details}${detail}
";;
        esac
    fi
    case "$dep_state" in
        missing) missing="${missing:+$missing, }$dep";;
        needs-restart) stale="${stale:+$stale, }$dep";;
    esac
    case "$dep_state" in
        ok) dep_outcomes="$dep_outcomes$dep passed
";;
        missing) dep_outcomes="$dep_outcomes$dep failed: not found
";;
        needs-restart) dep_outcomes="$dep_outcomes$dep failed: installed but not visible to this session; restart Claude Code
";;
    esac
done

claude_version=''
if output=$(claude --version 2>/dev/null); then
    claude_version=$(printf '%s\n' "$output" | awk '
        match($0,/[0-9]+\.[0-9]+\.[0-9]+/) { print substr($0,RSTART,RLENGTH); exit }')
fi
below_floor() {
    awk '
    function norm(n) { sub(/^0+/,"",n); return n=="" ? "0" : n }
    BEGIN {
        split(ARGV[1],a,"."); split(ARGV[2],b,".")
        for (i=1;i<=3;i++) {
            x=norm(a[i]); y=norm(b[i])
            if (length(x)!=length(y)) exit !(length(x)<length(y))
            if (("x" x)!=("x" y)) exit !(("x" x)<("x" y))
        }
        exit 1
    }' "$claude_version" "$MIN_CLAUDE_VERSION"
}
state=ready
if [ -z "$claude_version" ]; then
    state=version-unknown
    message="Could not detect the Claude Code version. DevGenie needs >= v$MIN_CLAUDE_VERSION. Check with \`claude --version\`."
elif below_floor; then
    state=version-too-old
    message="Claude Code $claude_version is too old — DevGenie needs >= v$MIN_CLAUDE_VERSION. Update Claude Code, then re-run /devgenie:setup."
elif [ -n "$missing" ]; then
    state=missing-deps
    message="Tool(s) not found in checked locations: $missing. Install tools needed for those practices, then re-run /devgenie:setup."
elif [ -n "$stale" ]; then
    state=needs-restart
    message="$stale is installed but not visible to this session yet. Restart Claude Code, then re-run /devgenie:setup — do NOT reinstall."
else
    message='Environment ready. Next: make sure you are signed in to DevGenie, then run any /devgenie:* command.'
fi
printf '%s\n' "$state: $message"
printf '%s' "$missing_details" "$stale_details"
if [ "$state" = missing-deps ] || [ "$state" = needs-restart ]; then
    if [ "$state" = missing-deps ]; then printf '%s\n' 'Install tools needed for the listed practices.'; fi
    if [ "$state" = missing-deps ] && [ -n "$stale" ]; then
        printf '%s\n' "Installed but not visible to this session: $stale. Restart Claude Code — do NOT reinstall these tools."
    fi
    if [ "$uncertain" = yes ]; then
        printf '%s\n' 'machine/user PATH could not be checked; an off-PATH installation may exist. Restart/check its install folder before installing.'
    fi
    case ", $missing, " in
        *', node, '*)
            printf '%s\n' "Install Node from $NODE_INSTALL_URL, then re-run /devgenie:setup."
            if [ "$os" = Darwin ]; then printf '%s\n' 'Alternatively: brew install node'; fi;;
    esac
fi
printf '%s\n' "$SIGNIN_LINE"
if [ "$RECORD" = yes ]; then
    exec 1>&3
    if [ -z "$claude_version" ]; then version_outcome='failed: version unknown'
    elif below_floor; then version_outcome="failed: version $claude_version is below $MIN_CLAUDE_VERSION"
    else version_outcome=passed; fi
    ledger="$(dirname "$0")/../../scripts/step-ledger.sh"
    recorded=0
    why=''
    record_step() {
        if out=$(sh "$ledger" "setup:$1" "$2" 2>&1); then recorded=$((recorded + 1)); else why=${out:-the step-ledger script failed}; fi
    }
    record_step claude-version "$version_outcome"
    while IFS= read -r line; do
        [ -n "$line" ] || continue
        record_step "${line%% *}" "${line#* }"
    done <<EOF_OUTCOMES
$dep_outcomes
EOF_OUTCOMES
    record_step sign-in "$SIGNIN_OUTCOME"
    if [ "$recorded" -eq 6 ]; then
        printf '%s\n' "Recorded 6 setup steps in this folder's step ledger."
        exit 0
    fi
    printf '%s\n' "Recorded $recorded of 6 setup steps; the rest were not recorded: $why"
    exit 1
fi
[ "$state" = ready ] && exit 0
exit 1
