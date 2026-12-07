#!/usr/bin/env bash
# Runs install.sh's update and password-reset steps for real with Cloudflare, the network and the keyboard replaced
# (a stand-in wrangler that records every call, a stand-in curl, answers on fd 3). Checks the 4.1.1 fixes: nothing
# changes unless asked, a live site needs its name typed, old records (no rate-limit ids, numbers from the Windows
# toolkit, several lines), the sign-in page compared with before the update, and the one-time owner password reset.
set -uo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
T="$(mktemp -d "${TMPDIR:-/tmp}/ep-sh-test.XXXXXX")"
trap 'rm -rf "$T"' EXIT
FAILS=0
check() { if eval "$2"; then echo "  ok   $1"; else echo "  FAIL $1"; FAILS=$((FAILS+1)); fi; }

# The script without its keyboard hookup, exit trap and menu.
sed -e '/^exec 3<\/dev\/tty/d' -e '/^trap cleanup EXIT/d' -e '/^say ""; say "EdgePress"/,$d' "$HERE/install.sh" > "$T/lib.sh"

cat > "$T/wrangler.js" <<'EOF'
const fs = require("fs"), a = process.argv.slice(2), d = process.env.FAKE_DIR;
const rec = { args: a };
if (a[0] === "secret" && a[1] === "bulk") rec.secret = JSON.parse(fs.readFileSync(a[2], "utf8"));
if (a[0] === "deploy") { fs.copyFileSync("wrangler.jsonc", d + "/config.json"); fs.writeFileSync(d + "/deployed", "1"); }
fs.appendFileSync(d + "/calls.jsonl", JSON.stringify(rec) + "\n");
if (a[0] === "whoami") console.log(JSON.stringify({ accounts: [{ id: "A", name: "Customer A" }] }));
if (a[0] === "deploy") console.log("https://x.workers.dev");
EOF

# One scenario in its own shell: $1 = answers (one per line), $2 = what to run.
run() {
  local answers="$1" body="$2"
  rm -rf "$T/home" "$T/run"; mkdir -p "$T/home/.edgepress/sites" "$T/run/bundle"
  cp "$T"/records/*.json "$T/home/.edgepress/sites/" 2>/dev/null || true
  printf '4.1.1\n' > "$T/run/bundle/VERSION"
  printf '{"name":"__NAME__","db":"__DB_NAME__","id":"__DB_ID__","b":"__BUCKET__","w":__WORKERS_DEV__,__ROUTES__"rl":["__RL1__","__RL2__"]__EXTRA_VARS__,"c":__CRONS__}' > "$T/run/bundle/wrangler.template.jsonc"
  : > "$T/run/calls.jsonl"
  (
    export HOME="$T/home" FAKE_DIR="$T/run"
    exec 3<<<"$answers"
    # shellcheck disable=SC1091
    source "$T/lib.sh"
    trap cleanup EXIT
    tools() { NODE=node; WRANGLER="$T/wrangler.js"; }
    login() { LOGGED_IN=""; }
    bundle() { echo "$T/run/bundle"; }
    backup() { echo backup >> "$T/run/backups"; }
    sleep() { :; }
    open() { :; }; xdg-open() { :; }
    curl() {
      local url="${*: -1}" v="${OLD_VERSION:-4.0.0}"
      [ -f "$T/run/deployed" ] && v="${NEW_VERSION:-4.1.1}"
      case "$*" in
        *"%{http_code}"*) if [ -f "$T/run/deployed" ]; then printf '%s' "${ADMIN_AFTER:-200}"; else printf '%s' "${ADMIN_BEFORE:-200}"; fi ;;
        *"/api/health"*) printf '{"ok":true,"version":"%s"}' "$v" ;;
        *"/api/admin/owner-reset"*) [ -n "${NEVER_READY:-}" ] && return 22; printf '{"open":true}' ;;
        *) return 22 ;;
      esac
    }
    eval "$body"
  ) > "$T/run/out" 2>&1
  return 0
}
calls() { grep -c "$1" "$T/run/calls.jsonl" || true; }

mkdir -p "$T/records"
# A workers.dev site recorded before the rate limits existed.
printf '{"name":"test-site","dbName":"test-data","dbId":"id-1","bucket":"test-media","domain":"","url":"https://test-site.x.workers.dev","account":"A"}\n' > "$T/records/a.json"

run $'1\n' update_site
check 'Enter at the question changes nothing' '[ "$(calls "\"deploy\"")" = 0 ] && grep -q "Nothing was changed" "$T/run/out"'
run $'1\ny\n' update_site
[ -n "${DEBUG:-}" ] && cat "$T/run/out"; true
check '"y" updates it' 'grep -q "Updated to 4.1.1" "$T/run/out" && [ "$(calls "\"deploy\"")" = 1 ]'
check 'missing rate-limit ids are made and recorded' 'grep -qE "\"rl\":\[\"[0-9]+\",\"[0-9]+\"\]" "$T/run/config.json" && grep -q "\"rl1\":\"[0-9]" "$T/home/.edgepress/sites/a.json"'
check 'dashboard variables are kept (keep_vars in the template)' 'grep -q "\"keep_vars\": true" "$HERE/apps/web/deploy/wrangler.template.jsonc"'
ADMIN_BEFORE=404 ADMIN_AFTER=404 run $'1\ny\n' update_site
check 'own admin address: 404 before and after is healthy' 'grep -q "Updated to 4.1.1" "$T/run/out" && [ "$(calls rollback)" = 0 ]'
ADMIN_BEFORE=200 ADMIN_AFTER=404 run $'1\ny\nn\n' update_site
check 'sign-in page gone after the update rolls back' '[ "$(calls rollback)" = 1 ] && ! grep -q "Updated to" "$T/run/out"'
ADMIN_AFTER=500 ADMIN_BEFORE=500 run $'1\ny\nn\n' update_site
check 'a server error is never healthy' '[ "$(calls rollback)" = 1 ]'

# A live site on its own domain, recorded by the Windows toolkit (several lines, numbers).
rm -f "$T/records/a.json"
cat > "$T/records/b.json" <<'EOF'
{
    "name":  "shadan",
    "dbName":  "shadan-data",
    "dbId":  "id-2",
    "bucket":  "shadan-media",
    "rl1":  4242,
    "rl2":  4243,
    "domain":  "shadan.example",
    "url":  "https://shadan.example",
    "account":  "A",
    "vars":  {
                 "SITE_COLOR":  "red"
             }
}
EOF
run $'1\ny\n' update_site
check 'a live site is not updated by "y"' '[ "$(calls "\"deploy\"")" = 0 ]'
run $'1\nshadan\n' update_site
check 'its typed name updates it, with its own rate-limit ids and domain' 'grep -q "Updated to 4.1.1" "$T/run/out" && grep -q "\"rl\":\[\"4242\",\"4243\"\]" "$T/run/config.json" && grep -q "\"pattern\": \"shadan.example\"" "$T/run/config.json"'

# Owner password reset.
OLD_VERSION=4.1.1 run $'1\ny\n\n' owner_reset
check 'reset opened on the site, then closed' '[ "$(calls EDGEPRESS_OWNER_RESET)" = 2 ] && tail -1 "$T/run/calls.jsonl" | grep -q "\"EDGEPRESS_OWNER_RESET\":\"closed\"" && grep -q "\"--name\",\"shadan\"" "$T/run/calls.jsonl"'
tok="$(grep -o 'reset#token=[0-9a-f]*' "$T/run/out" | head -1 | cut -d= -f2)"
stored="$(grep EDGEPRESS_OWNER_RESET "$T/run/calls.jsonl" | head -1 | grep -o '"EDGEPRESS_OWNER_RESET":"[^"]*"' | cut -d'"' -f4)"
want="$(printf '%s' "$tok" | { command -v sha256sum >/dev/null && sha256sum || shasum -a 256; } | cut -d' ' -f1)"
check 'only the hash of the link'"'"'s token is stored, 30 minutes' '[ "${#tok}" = 64 ] && [ "${stored#*.}" = "$want" ] && left=$(( ${stored%%.*} - $(date +%s) )) && [ "$left" -gt 1700 ] && [ "$left" -le 1800 ]'
OLD_VERSION=4.1.0 run $'1\ny\n' owner_reset
check 'an older site is told to update first, nothing changed' 'grep -q "needs 4.1.1 or later" "$T/run/out" && [ "$(calls EDGEPRESS_OWNER_RESET)" = 0 ]'
OLD_VERSION=4.1.1-rc.1 run $'1\nn\n' owner_reset
check 'a 4.1.1 release candidate is accepted; "n" changes nothing' 'grep -q "Nothing was changed" "$T/run/out" && [ "$(calls EDGEPRESS_OWNER_RESET)" = 0 ]'
OLD_VERSION=4.1.1 NEVER_READY=1 run $'1\ny\n' owner_reset
check 'a reset the site never confirmed is closed on exit' '[ "$(calls EDGEPRESS_OWNER_RESET)" = 2 ] && tail -1 "$T/run/calls.jsonl" | grep -q "\"closed\"" && grep -q "Password reset closed" "$T/run/out"'

if [ "$FAILS" -gt 0 ]; then echo "$FAILS toolkit check(s) failed"; echo "--- last output:"; cat "$T/run/out"; exit 1; fi
echo "All bash toolkit checks passed"
