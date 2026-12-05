#!/usr/bin/env bash
# EdgePress installer and updater for macOS and Linux. Nothing is installed: a portable Node.js, Wrangler and the
# EdgePress release are kept in ~/.cache/edgepress (a few hundred MB) so later runs do not download them again;
# delete that folder at any time. The Cloudflare sign-in stays in a temporary folder. Needs bash, curl, tar, unzip.
#   bash install.sh
#   or: curl -fsSL https://github.com/Mo-mac67/edgepress/releases/latest/download/install.sh | bash
#   A given version (e.g. a release candidate): EDGEPRESS_VERSION=v4.0.0-rc.1 bash install.sh
# Menu: 1 Install  2 Update  3 Back up  4 Remove. Site settings (no secrets) live in ~/.edgepress/sites.
set -euo pipefail
REPO="Mo-mac67/edgepress"
STATE="$HOME/.edgepress"; SITES="$STATE/sites"; BACKUPS="$STATE/backups"
WORK="$(mktemp -d "${TMPDIR:-/tmp}/edgepress.XXXXXX")"
CACHE="${XDG_CACHE_HOME:-$HOME/.cache}/edgepress"
LOGGED_IN=""
# Least privilege; the sign-in lives in $WORK and is revoked on Cloudflare when the script exits.
SCOPES=(account:read user:read workers:write workers_scripts:write d1:write)
cleanup() { [ -n "$LOGGED_IN" ] && wr logout >/dev/null 2>&1 && say "Cloudflare access revoked."; rm -rf "$WORK"; }
trap cleanup EXIT
exec 3</dev/tty   # read answers from the keyboard even when piped from curl
ask() { local a; printf '%s ' "$1" >&2; read -r a <&3; printf '%s' "$a"; }
say() { printf '%s\n' "$*" >&2; }
die() { say "Stopped: $*"; exit 1; }
secret() { od -An -tx1 -N32 /dev/urandom | tr -d ' \n'; }
NODE=""; WRANGLER=""

sha256() { (command -v sha256sum >/dev/null && sha256sum "$1" || shasum -a 256 "$1") | cut -d' ' -f1; }
# Kept in $CACHE: Node.js and Wrangler are checked for updates at most once a week (only changes are downloaded).
fresh() { [ -f "$1" ] && [ -z "$(find "$1" -mtime +6 2>/dev/null)" ]; }
tools() {
  [ -n "$WRANGLER" ] && return
  local os arch ver dir
  case "$(uname -s)" in Darwin) os=darwin ;; Linux) os=linux ;; *) die "Unsupported system" ;; esac
  case "$(uname -m)" in x86_64|amd64) arch=x64 ;; arm64|aarch64) arch=arm64 ;; *) die "Unsupported CPU" ;; esac
  mkdir -p "$CACHE"
  ver=""; fresh "$CACHE/node-version.txt" && ver="$(cat "$CACHE/node-version.txt")"
  if [ -z "$ver" ] || [ ! -x "$CACHE/node-$ver-$os-$arch/bin/node" ]; then
    ver="$(curl -fsSL https://nodejs.org/dist/index.json | grep -o '"version":"v22\.[0-9.]*"' | head -1 | cut -d'"' -f4)"
    [ -n "$ver" ] || die "Could not find a Node.js 22 release"
    if [ ! -x "$CACHE/node-$ver-$os-$arch/bin/node" ]; then
      say "Downloading a portable Node.js $ver (kept for next time)..."
      curl -fsSL "https://nodejs.org/dist/$ver/node-$ver-$os-$arch.tar.gz" -o "$WORK/node.tgz"
      [ "$(curl -fsSL "https://nodejs.org/dist/$ver/SHASUMS256.txt" | grep " node-$ver-$os-$arch.tar.gz\$" | cut -d' ' -f1)" = "$(sha256 "$WORK/node.tgz")" ] \
        || die "The Node.js download does not match its published checksum"
      rm -rf "$CACHE/incoming"; mkdir -p "$CACHE/incoming"; tar xzf "$WORK/node.tgz" -C "$CACHE/incoming"
      rm -rf "$CACHE/node-$ver-$os-$arch"; mv "$CACHE/incoming/node-$ver-$os-$arch" "$CACHE/"; rm -rf "$CACHE/incoming"
      for dir in "$CACHE"/node-v*; do [ "$dir" = "$CACHE/node-$ver-$os-$arch" ] || rm -rf "$dir"; done
    fi
    echo "$ver" > "$CACHE/node-version.txt"
  else say "Node.js $ver (from the cache)"; fi
  NODE="$CACHE/node-$ver-$os-$arch/bin/node"; export PATH="$CACHE/node-$ver-$os-$arch/bin:$PATH"
  export npm_config_cache="$CACHE/npm-cache" npm_config_update_notifier=false WRANGLER_SEND_METRICS=false OPEN_NEXT_DEPLOY=1 XDG_CONFIG_HOME="$WORK/cfg"
  WRANGLER="$CACHE/wrangler/node_modules/wrangler/bin/wrangler.js"
  if [ ! -f "$WRANGLER" ] || ! fresh "$CACHE/wrangler-checked.txt"; then
    say "Getting Wrangler (Cloudflare CLI; kept for next time, only changes are downloaded)..."
    npm install wrangler@4 --prefix "$CACHE/wrangler" --no-audit --no-fund --loglevel=error >/dev/null
    [ -f "$WRANGLER" ] || die "Wrangler could not be installed"
    date > "$CACHE/wrangler-checked.txt"
  else say "Wrangler (from the cache)"; fi
}
wr() { (cd "${DIR:-$WORK}" && "$NODE" "$WRANGLER" "$@"); }
authed() { local o; o="$(wr whoami 2>&1)" && ! grep -q "not authenticated" <<<"$o"; }
login() {
  say "Cloudflare will ask you to allow Wrangler (Cloudflare's official CLI) to manage Workers, D1 and R2 only."
  say "No billing, DNS or email access. The sign-in is temporary and revoked when this script ends."
  wr login --scopes "${SCOPES[@]}"; authed || die "Cloudflare sign-in did not complete"; LOGGED_IN=1
}
# 4.1: every command runs in one chosen Cloudflare account (CLOUDFLARE_ACCOUNT_ID), never "the first one".
# With a site's recorded account ($1), that account must be reachable or nothing is changed.
ACCOUNT=""
choose_account() {
  local json rows=() r i n
  json="$(wr whoami --json 2>/dev/null)" || die "Could not read your Cloudflare accounts: nothing was changed"
  while IFS= read -r r; do [ -n "$r" ] && rows+=("$r"); done < <(printf '%s' "$json" | "$NODE" -e 'let s="";process.stdin.on("data",(d)=>s+=d).on("end",()=>{for(const a of (JSON.parse(s.slice(s.indexOf("{"),s.lastIndexOf("}")+1)).accounts||[]))console.log(a.id+"\t"+String(a.name||a.id).replace(/\s+/g," "))})')
  [ "${#rows[@]}" -gt 0 ] || die "This Cloudflare sign-in has no account"
  if [ -n "${1:-}" ]; then
    for r in "${rows[@]}"; do [ "${r%%$'\t'*}" = "$1" ] && { ACCOUNT="$1"; export CLOUDFLARE_ACCOUNT_ID="$1"; say "  Account: ${r#*$'\t'}"; return; }; done
    die "The Cloudflare account this site was installed in is not available with this sign-in: nothing was changed"
  fi
  if [ "${#rows[@]}" -eq 1 ]; then n=1; else
    say "Your Cloudflare accounts:"; i=1; for r in "${rows[@]}"; do say "  $i) ${r#*$'\t'}"; i=$((i+1)); done
    n="$(ask "Which account? (1-${#rows[@]})")"
    { [[ "$n" =~ ^[0-9]+$ ]] && [ "$n" -ge 1 ] && [ "$n" -le "${#rows[@]}" ]; } || die "No account chosen: nothing was changed"
  fi
  ACCOUNT="${rows[$((n-1))]%%$'\t'*}"; export CLOUDFLARE_ACCOUNT_ID="$ACCOUNT"; say "  Account: ${rows[$((n-1))]#*$'\t'}"
}
# The account of a recorded site (asked once for sites recorded before 4.1, then remembered).
site_account() {
  local f="$1" acc; acc="$(field "$f" account || true)"
  choose_account "$acc"
  [ -n "$acc" ] || { sed -i.bak "s/}$/,\"account\":\"$ACCOUNT\"}/" "$f" && rm -f "$f.bak"; }
}
bundle() {
  # The latest release, or the one in EDGEPRESS_VERSION (e.g. v4.0.0-rc.1, a release candidate to try first).
  local base="https://github.com/$REPO/releases/latest/download" v="${EDGEPRESS_VERSION:-}"
  if [ -n "$v" ]; then
    v="v${v#v}"; [[ "$v" =~ ^v[0-9]+\.[0-9]+\.[0-9]+(-rc\.[0-9]+)?$ ]] || die "EDGEPRESS_VERSION must look like v4.0.0 or v4.0.0-rc.1"
    base="https://github.com/$REPO/releases/download/$v"; say "Getting EdgePress $v..."
  else say "Getting the latest EdgePress release..."; fi
  local want have zip; want="$(curl -fsSL "$base/edgepress-worker.zip.sha256" | cut -d' ' -f1)" || die "That release could not be found on GitHub"
  [[ "$want" =~ ^[0-9a-f]{64}$ ]] || die "That release has no valid checksum"
  # A release is downloaded once: the cache keeps it under its checksum (the three most recent are kept).
  mkdir -p "$CACHE/releases"; zip="$CACHE/releases/$want.zip"
  if [ -f "$zip" ] && [ "$(sha256 "$zip")" = "$want" ]; then touch "$zip"; say "  (from the cache)"
  else
    curl -fsSL "$base/edgepress-worker.zip" -o "$zip.part" || { rm -f "$zip.part"; die "That release could not be downloaded from GitHub"; }
    mv -f "$zip.part" "$zip"
    ls -1t "$CACHE/releases"/*.zip 2>/dev/null | tail -n +4 | while read -r old; do rm -f "$old"; done
  fi
  have="$(sha256 "$zip")"
  [ "$want" = "$have" ] || { rm -f "$zip"; die "Download checksum mismatch"; }
  # Provenance (strict): the signed statement must name this exact file and this repository's release.yml.
  # Any error stops the install. Full Sigstore verification also runs when the GitHub CLI is installed.
  curl -fsS -H 'Accept: application/vnd.github+json' "https://api.github.com/repos/$REPO/attestations/sha256:$have" -o "$WORK/att.json" \
    || die "Build provenance could not be checked (GitHub did not answer). Nothing was changed; try again in a minute"
  "$NODE" -e '
    const [file, digest, repo] = process.argv.slice(1);
    const att = JSON.parse(require("fs").readFileSync(file, "utf8")).attestations || [];
    const ok = att.some((a) => { try {
      const st = JSON.parse(Buffer.from(a.bundle.dsseEnvelope.payload, "base64").toString("utf8"));
      const wf = st.predicate.buildDefinition.externalParameters.workflow;
      return st.subject.some((s) => s.digest.sha256 === digest) && wf.repository.toLowerCase() === ("https://github.com/" + repo).toLowerCase() && wf.path === ".github/workflows/release.yml";
    } catch { return false; } });
    process.exit(ok ? 0 : 1);' "$WORK/att.json" "$have" "$REPO" || die "This file has no valid build attestation from the official EdgePress release workflow"
  say "  Verified: built by the official EdgePress release workflow."
  if command -v gh >/dev/null; then gh attestation verify "$zip" --repo "$REPO" >/dev/null 2>&1 || die "Signature verification failed (gh attestation verify)"; say "  Signature verified cryptographically."; fi
  rm -rf "$WORK/bundle"; mkdir -p "$WORK/bundle"; unzip -q "$zip" -d "$WORK/bundle"; echo "$WORK/bundle"
}
field() { grep -o "\"$2\": *\"[^\"]*\"" "$1" | head -1 | sed 's/.*: *"\(.*\)"/\1/'; }
config() { # bundle name dbName dbId bucket rl1 rl2 domain
  local routes="" wd=true
  [ -n "$8" ] && { routes="\"routes\": [{ \"pattern\": \"$8\", \"custom_domain\": true }],"; wd=false; }
  sed -e "s/__NAME__/$2/; s/__DB_NAME__/$3/; s/__DB_ID__/$4/; s/__BUCKET__/$5/; s/__RL1__/$6/; s/__RL2__/$7/; s/__WORKERS_DEV__/$wd/" \
      -e "s|__ROUTES__|$routes|" -e "s|__EXTRA_VARS__||" -e 's|__CRONS__|["17 3 * * *", "*/15 * * * *"]|' "$1/wrangler.template.jsonc" > "$1/wrangler.jsonc"
}
deploy() { DIR="$1" wr d1 migrations apply APP_DB --remote >/dev/null || die "Database migration failed"; say "Deploying..."; DIR="$1" wr deploy >"$WORK/deploy.log" 2>&1 || { grep -qi images "$WORK/deploy.log" && sed -i.bak '/"images":/d' "$1/wrangler.jsonc" && say "Cloudflare Images not available: continuing without image resizing." && DIR="$1" wr deploy >"$WORK/deploy.log" 2>&1; } || die "Deploy failed: $(tail -5 "$WORK/deploy.log")"; grep -o 'https://[^ ]*\.workers\.dev' "$WORK/deploy.log" | head -1 || true; }
health() { curl -fsS --max-time 20 "$1/api/health" 2>/dev/null || true; }
pick() {
  local files=("$SITES"/*.json) i=1 f n
  [ -e "${files[0]}" ] || die "No sites recorded in $SITES"
  for f in "${files[@]}"; do say "  $i) $(basename "$f" .json)"; i=$((i+1)); done
  n="$(ask "Site number:")"; f="${files[$((n-1))]:-}"; [ -f "$f" ] || die "No such site"; echo "$f"
}
backup() { mkdir -p "$BACKUPS"; local out="$BACKUPS/$1-$(date +%Y%m%d-%H%M%S).sql"; say "Backing up the database to $out ..."; wr d1 export "$2" --remote --output "$out" -y >/dev/null && [ -s "$out" ] || die "Backup failed"; }

install_site() {
  local name domain db id bucket rl1 rl2 b url setup
  local raw
  while true; do
    raw="$(ask "Site name or domain (e.g. my-bakery or mybakery.com):" | tr 'A-Z' 'a-z' | sed -E 's#^https?://##; s#/.*$##')"
    domain=""; [[ "$raw" =~ ^([a-z0-9-]+\.)+[a-z]{2,}$ ]] && domain="$raw"
    name="$(printf '%s' "$raw" | sed -E 's/\.[a-z]{2,}$//; s/^www\.//; s/[^a-z0-9-]/-/g; s/-+/-/g; s/^-|-$//g')"
    [[ "$name" =~ ^[0-9] ]] && name="site-$name"
    if ! [[ "$name" =~ ^[a-z][a-z0-9-]{1,40}$ ]]; then say "  Use letters, numbers and dashes, starting with a letter."; continue; fi
    if [ -f "$SITES/$name.json" ]; then say "  '$name' is already installed from here: pick another name or use Update."; continue; fi
    break
  done
  say "  Site name: $name"
  [ -n "$domain" ] && say "  Your domain $domain and its email are NOT changed: the site gets a free workers.dev address."
  domain=""
  [ "$(ask "Create Worker $name, database $name-data and storage $name-media? Nothing existing is changed. (Y/n)")" = "n" ] && return
  tools; login; choose_account
  if out="$(wr deployments list --name "$name" --json 2>&1)"; then die "A Worker called $name already exists in your account; installing would replace it. Use another name"; fi
  grep -qiE "10007|not found|does not exist" <<<"$out" || die "Could not confirm that no Worker named $name exists: nothing was changed"
  db="$name-data"; bucket="$name-media"; rl1=$((100000 + RANDOM * 30000 + RANDOM)); rl2=$((rl1 + 1))
  id="$(wr d1 list --json | grep -B2 -A2 "\"name\": \"$db\"" | grep -o '[0-9a-f]\{8\}-[0-9a-f-]\{27\}' | head -1 || true)"
  if [ -n "$id" ] && wr d1 execute "$db" --remote --json --command "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name NOT IN ('d1_migrations','edgepress_docs')" | grep -q '"name"'; then
    die "A database called $db already exists and holds other data: nothing was changed. Use another name"
  fi
  [ -n "$id" ] || id="$(wr d1 create "$db" 2>&1 | grep -o '[0-9a-f]\{8\}-[0-9a-f-]\{27\}' | head -1 || true)"
  [ -n "$id" ] || die "Could not create the database"
  if ! out="$(wr r2 bucket create "$bucket" 2>&1)" && ! grep -q "already exists" <<<"$out"; then
    say "Enable R2 once (free tier): https://dash.cloudflare.com/?to=/:account/r2/overview  then run Install again with the same name."; exit 1
  fi
  b="$(bundle)"; config "$b" "$name" "$db" "$id" "$bucket" "$rl1" "$rl2" "$domain"
  url="$(deploy "$b")"; [ -n "$domain" ] && url="https://$domain"; [ -n "$url" ] || die "Deployed, but the address could not be read"
  setup="setup-$(secret)"
  umask 077; printf '{"ADMIN_SECRET":"%s","SETUP_TOKEN":"%s","EDGEPRESS_DATA_KEY":"%s","EDGEPRESS_BACKUP_SECRET":"%s","CRON_SECRET":"%s","EDGEPRESS_BACKUP_TOKEN":"%s","SITE_URL":"%s"}' \
    "$(secret)" "$setup" "$(secret)" "$(secret)" "$(secret)" "$(secret)" "$url" > "$b/secrets.json"
  DIR="$b" wr secret bulk "$b/secrets.json" >/dev/null || { rm -f "$b/secrets.json"; die "Could not store secrets"; }; rm -f "$b/secrets.json"
  mkdir -p "$SITES"; printf '{"name":"%s","dbName":"%s","dbId":"%s","bucket":"%s","rl1":"%s","rl2":"%s","domain":"%s","url":"%s","account":"%s"}\n' "$name" "$db" "$id" "$bucket" "$rl1" "$rl2" "$domain" "$url" "$ACCOUNT" > "$SITES/$name.json"
  for _ in $(seq 30); do [ -n "$(health "$url")" ] && break; sleep 4; done
  say ""; say "Your site is live: $url"; say "Open this link once to set your password, connect AI and build the site:"; say "  $url/en/admin#token=$setup"
  (command -v open >/dev/null && open "$url/en/admin#token=$setup") || (command -v xdg-open >/dev/null && xdg-open "$url/en/admin#token=$setup") || true
}
update_site() {
  local f b latest cur; f="$(pick)"; tools; login; site_account "$f"; b="$(bundle)"; latest="$(tr -d '\n' < "$b/VERSION")"
  cur="$(health "$(field "$f" url)" | grep -o '"version":"[^"]*"' | cut -d'"' -f4)"
  say "$(field "$f" name): installed ${cur:-?}, latest $latest"
  [ "$(ask "Update now? A database backup is taken first. (Y/n)")" = "n" ] && return
  backup "$(field "$f" name)" "$(field "$f" dbName)"
  local before; before="$(date +%s)"   # point in time before any schema change (D1 Time Travel)
  config "$b" "$(field "$f" name)" "$(field "$f" dbName)" "$(field "$f" dbId)" "$(field "$f" bucket)" "$(field "$f" rl1)" "$(field "$f" rl2)" "$(field "$f" domain)"
  deploy "$b" >/dev/null
  local url ok=""; url="$(field "$f" url)"
  for _ in $(seq 30); do health "$url" | grep -q "\"version\":\"$latest\"" && { ok=1; break; }; sleep 5; done
  [ -n "$ok" ] && ! curl -fsS -o /dev/null "$url/en/admin" && ok=""
  if [ -n "$ok" ]; then say "Updated to $latest. Content, settings and secrets are unchanged."; return; fi
  say "The new version did not report healthy: rolling back automatically..."
  wr rollback --name "$(field "$f" name)" -y -m "automatic rollback after failed update to $latest" >/dev/null 2>&1 && say "Rolled back to the previous version. Database backup is in $BACKUPS." || say "Rollback did not confirm: check Workers & Pages > Deployments in the Cloudflare dashboard."
  if [ "$(ask "Also put the database back to before the update? Changes from the last few minutes are lost. (Y/n)")" != "n" ]; then
    wr d1 time-travel restore "$(field "$f" dbName)" --timestamp="$before" && say "Database restored to before the update." || say "Database restore did not complete. Backup: $BACKUPS"
  fi
}
remove_site() {
  local f name db out gone_db=""; f="$(pick)"; name="$(field "$f" name)"; db="$(field "$f" dbName)"
  [ "$(ask "This deletes $name and its database. Type the site name to confirm:")" = "$name" ] || { say "Cancelled."; return; }
  tools; login; site_account "$f"
  # 4.1: a database Cloudflare says is gone skips the backup; any other error stops before anything is deleted.
  if out="$(wr d1 info "$db" --json 2>&1)"; then backup "$name" "$db"
  elif grep -qiE "not found|does not exist|couldn't find|7404" <<<"$out"; then gone_db=1; say "The database $db does not exist any more: nothing to back up."
  else die "Could not check the database, so nothing was removed: $out"; fi
  local bucket; bucket="$(field "$f" bucket)"
  # 4.1: a failed delete stops here and the site record on this computer is kept (it was dropped before).
  if out="$(wr delete --name "$name" --force 2>&1)"; then say "Worker deleted."
  elif grep -qiE "10007|not found|does not exist|could not be found" <<<"$out"; then say "The Worker was already deleted."
  else die "The Worker could not be deleted, so nothing else was removed and the site record is kept: $out"; fi
  if [ -z "$gone_db" ]; then
    if out="$(wr d1 delete "$db" -y 2>&1)"; then say "Database deleted."
    else die "The database could not be deleted (the site record on this computer is kept): $out"; fi
  fi
  rm -f "$f"
  say "Removed. Files remain in the R2 bucket $bucket until you empty and delete it in the dashboard."
}

say ""; say "EdgePress"; say "  1) Install a new site"; say "  2) Update a site"; say "  3) Back up a site"; say "  4) Remove a site"
case "$(ask "Choose 1-4:")" in
  1) install_site ;; 2) update_site ;;
  3) f="$(pick)"; tools; login; site_account "$f"; backup "$(field "$f" name)" "$(field "$f" dbName)" ;;
  4) remove_site ;; *) say "Nothing to do." ;;
esac
