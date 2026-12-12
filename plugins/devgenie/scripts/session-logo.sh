#!/bin/sh
# SessionStart decoration is local, read-only and always fail-open.
{
trap '' PIPE
# LOGO is already JSON-escaped, including its initial and final newline.
LOGO='\n  ⣿⣿⣿⣿⣿⣿⣿⣿                              ⣿⣿⣿⣿⣿⣿⣿⣿                              ⣿⣿                \n  ⣿⣿      ⣿⣿                          ⣿⣿                                                        \n  ⣿⣿      ⣿⣿    ⣿⣿⣿⣿⣿⣿    ⣿⣿      ⣿⣿  ⣿⣿            ⣿⣿⣿⣿⣿⣿    ⣿⣿  ⣿⣿⣿⣿      ⣿⣿⣿⣿        ⣿⣿⣿⣿⣿⣿  \n  ⣿⣿      ⣿⣿  ⣿⣿      ⣿⣿  ⣿⣿      ⣿⣿  ⣿⣿    ⣿⣿⣿⣿  ⣿⣿      ⣿⣿  ⣿⣿⣿⣿    ⣿⣿      ⣿⣿      ⣿⣿      ⣿⣿\n  ⣿⣿      ⣿⣿  ⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿  ⣿⣿      ⣿⣿  ⣿⣿      ⣿⣿  ⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿  ⣿⣿      ⣿⣿      ⣿⣿      ⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿\n  ⣿⣿      ⣿⣿  ⣿⣿            ⣿⣿  ⣿⣿    ⣿⣿      ⣿⣿  ⣿⣿          ⣿⣿      ⣿⣿      ⣿⣿      ⣿⣿        \n  ⣿⣿⣿⣿⣿⣿⣿⣿      ⣿⣿⣿⣿⣿⣿⣿⣿      ⣿⣿        ⣿⣿⣿⣿⣿⣿⣿⣿    ⣿⣿⣿⣿⣿⣿⣿⣿  ⣿⣿      ⣿⣿    ⣿⣿⣿⣿⣿⣿      ⣿⣿⣿⣿⣿⣿⣿⣿\n\n  Agentic Code Engineering\n'

# Stable major.minor.patch versions, each part at most 2^53-1, compared numerically (shared by both awk programs).
VERSIONS='
    function decimal(n) { sub(/^0+/,"",n); return n=="" ? "0" : n }
    function cmp(a,b) {
        a=decimal(a); b=decimal(b)
        if (length(a)!=length(b)) return length(a)>length(b) ? 1 : -1
        return ("x" a)==("x" b) ? 0 : (("x" a)>("x" b) ? 1 : -1)
    }
    function version(v,    a,i) {
        if (v !~ /^[0-9]+\.[0-9]+\.[0-9]+$/) return 0
        split(v,a,".")
        for (i=1;i<=3;i++) if (cmp(a[i],"9007199254740991")>0) return 0
        return 1
    }
    function newer(a,b,    x,y,i,c) {
        split(a,x,"."); split(b,y,".")
        for (i=1;i<=3;i++) { c=cmp(x[i],y[i]); if (c) return c>0 }
        return 0
    }
'

# Conservative JSON subset: validate the whole root object, including unknown
# members, with unique object keys and at most 64 nested containers. Strings
# accept ordinary non-control bytes and simple escapes, but never Unicode escapes.
# Relevant strings must also contain no decoded controls. Reads are byte-bounded;
# the status sentinel preserves final newlines and rejects failed/partial reads.
read_json() {
    [ -f "$1" ] || return
    { dd if="$1" bs=1 count=262145 2>/dev/null; printf '\001%s' "$?"; } |
    LC_ALL=C awk "$VERSIONS"'
    function ws() { while (substr(s,p,1) ~ /^[ \t\r\n]$/) p++ }
    function string(    c,r) {
        if (substr(s,p++,1) != "\"") { bad=1; return "" }
        r=""
        while (p<=length(s)) {
            c=substr(s,p++,1)
            if (c=="\"") return r
            if (c ~ /[[:cntrl:]]/) { bad=1; return "" }
            if (c=="\\") {
                c=substr(s,p++,1)
                if (c=="b") c="\b"
                else if (c=="f") c="\f"
                else if (c=="n") c="\n"
                else if (c=="r") c="\r"
                else if (c=="t") c="\t"
                else if (c!="\"" && c!="/" && c!="\\") { bad=1; return "" }
            }
            r=r c
        }
        bad=1
    }
    function value(depth,    id,c,k,child,n) {
        ws(); id=++ids; c=substr(s,p,1)
        if (c=="{" || c=="[") {
            if (depth>64) { bad=1; return id }
            type[id]=c; p++; ws()
            if (substr(s,p,1)==(c=="{" ? "}" : "]")) { p++; return id }
            while (!bad) {
                if (c=="{") {
                    ws(); k=string(); ws()
                    if (bad || (id SUBSEP k) in member || substr(s,p++,1)!=":") { bad=1; break }
                }
                child=value(depth+1)
                if (c=="{") member[id,k]=child
                else item[id,++count[id]]=child
                ws(); n=substr(s,p++,1)
                if (n==(c=="{" ? "}" : "]")) return id
                if (n!=",") bad=1
            }
        } else if (c=="\"") { type[id]="string"; val[id]=string() }
        else if (match(substr(s,p),/^-?(0|[1-9][0-9]*)(\.[0-9]+)?([eE][+-]?[0-9]+)?/)) {
            type[id]="number"; p+=RLENGTH
        } else if (match(substr(s,p),/^(true|false|null)/)) {
            type[id]="literal"; p+=RLENGTH
        } else bad=1
        return id
    }
    function text(id) { return type[id]=="string" && val[id] !~ /[[:cntrl:]]/ }
    function path(v) {
        gsub(/\\/,"/",v)
        if (v ~ /^[A-Za-z]:\//) v="/" tolower(substr(v,1,1)) substr(v,3)
        return v ~ /^\// && v !~ /^\/\// ? v : ""
    }
    BEGIN { mode=ARGV[1]; key=ARGV[2]; installed=ARGV[3]; delete ARGV[1]; delete ARGV[2]; delete ARGV[3] }
    { if (NR>1) s=s "\n"; s=s $0 }
    END {
        if (s !~ /\0010$/) exit
        s=substr(s,1,length(s)-2)
        if (length(s)>262144) exit
        p=1; root=value(1); ws()
        if (bad || type[root]!="{" || p<=length(s)) exit
        if (mode=="manifest") {
            v=member[root,"version"]; n=member[root,"name"]
            if (!text(v) || !version(val[v])) exit
            print val[v]
            if (text(n) && val[n]!="" && val[n]!="." && val[n]!=".." && val[n] !~ /[\\\/]/) print val[n]
        } else if (mode=="registry") {
            entry=member[root,key]; loc=member[entry,"installLocation"]
            if (type[entry]=="{" && text(loc)) { result=path(val[loc]); if (result!="") print result }
        } else if (mode=="marketplace") {
            plugins=member[root,"plugins"]
            if (type[plugins]!="[") exit
            for (i=1;i<=count[plugins];i++) {
                entry=item[plugins,i]; n=member[entry,"name"]
                if (type[entry]=="{" && text(n) && val[n]==key) { matches++; v=member[entry,"version"] }
            }
            if (matches==1 && text(v) && version(val[v]) && newer(val[v],installed)) print "newer"
        }
    }' "$2" "${3-}" "${4-}"
}

# Prints "newer" when version $1 is newer than version $2; both must be valid.
newer_than() {
    LC_ALL=C awk "$VERSIONS"'BEGIN { if (version(ARGV[1]) && version(ARGV[2]) && newer(ARGV[1],ARGV[2])) print "newer" }' "$1" "$2"
}

root=$(cd -P "$(dirname "$0")/.." && pwd)
manifest=''
if [ -n "$root" ]; then manifest=$(read_json "$root/.claude-plugin/plugin.json" manifest); fi
installed=${manifest%%'
'*}
name=${manifest#*'
'}
# CR-258 slice 2: `sh session-logo.sh <version>` is the command-time notice. A DevGenie command passes the newest
# version the DevGenie server reported (get_entitlements' latest_plugin_version); this prints the tagline with the
# update notice when that version is newer than this plugin's own manifest version, and nothing otherwise.
if [ "$#" -gt 0 ]; then
    if [ -n "$installed" ] && [ "$(newer_than "$1" "$installed")" = newer ]; then
        printf '%s\n' "Agentic Code Engineering v$installed · update available: run /devgenie:update"
    fi
else
notice=''
if [ -n "$root" ] && [ -n "$installed" ]; then
    plugin=$(dirname "$root")
    market=$(dirname "$plugin")
    cache=$(dirname "$market")
    plugins=$(dirname "$cache")
    if [ "$name" != "$manifest" ] && [ -n "$name" ] &&
       [ "$(basename "$root")" = "$installed" ] && [ "$(basename "$plugin")" = "$name" ] &&
       [ "$(basename "$cache")" = cache ] && [ "$(basename "$plugins")" = plugins ]; then
        location=$(read_json "$plugins/known_marketplaces.json" registry "$(basename "$market")")
        if [ -n "$location" ] && [ "$(read_json "$location/.claude-plugin/marketplace.json" marketplace "$name" "$installed")" = newer ]; then
            notice=' · update available: run /devgenie:update'
        fi
    fi
    LOGO=${LOGO%Agentic Code Engineering*}"Agentic Code Engineering v$installed$notice\\n"
fi
printf '%s\n' "{\"systemMessage\":\"$LOGO\"}"
fi
} 2>/dev/null
exit 0
