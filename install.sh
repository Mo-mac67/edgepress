#!/usr/bin/env bash
# EdgePress installer and updater for macOS and Linux. Nothing stays installed: a portable Node.js and Wrangler
# are downloaded to a temporary folder and removed at the end. Needs only bash, curl, tar and unzip.
#   bash install.sh
#   or: curl -fsSL https://github.com/Mo-mac67/edgepress/releases/latest/download/install.sh | bash
#   A given version (e.g. a release candidate): EDGEPRESS_VERSION=v4.0.0-rc.1 bash install.sh
# Menu: 1 Install  2 Update  3 Back up  4 Remove. Site settings (no secrets) live in ~/.edgepress/sites.
set -euo pipefail
REPO="Mo-mac67/edgepress"
STATE="$HOME/.edgepress"; SITES="$STATE/sites"; BACKUPS="$STATE/backups"
WORK="$(mktemp -d "${TMPDIR:-/tmp}/edgepress.XXXXXX")"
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

tools() {
  [ -n "$WRANGLER" ] && return
  local os arch ver
  case "$(uname -s)" in Darwin) os=darwin ;; Linux) os=linux ;; *) die "Unsupported system" ;; esac
  case "$(uname -m)" in x86_64|amd64) arch=x64 ;; arm64|aarch64) arch=arm64 ;; *) die "Unsupported CPU" ;; esac
  say "Downloading a portable Node.js (temporary)..."
  ver="$(curl -fsSL https://nodejs.org/dist/index.json | grep -o '"version":"v22\.[0-9.]*"' | head -1 | cut -d'"' -f4)"
  [ -n "$ver" ] || die "Could not find a Node.js 22 release"
  curl -fsSL "https://nodejs.org/dist/$ver/node-$ver-$os-$arch.tar.gz" | tar xz -C "$WORK"
  NODE="$WORK/node-$ver-$os-$arch/bin/node"; export PATH="$WORK/node-$ver-$os-$arch/bin:$PATH"
  export npm_config_cache="$WORK/npm-cache" npm_config_update_notifier=false WRANGLER_SEND_METRICS=false OPEN_NEXT_DEPLOY=1 XDG_CONFIG_HOME="$WORK/cfg"
  say "Downloading Wrangler (Cloudflare CLI, temporary)..."
  npm install wrangler@4 --prefix "$WORK/w" --no-audit --no-fund --loglevel=error >/dev/null
  WRANGLER="$WORK/w/node_modules/wrangler/bin/wrangler.js"
}
wr() { (cd "${DIR:-$WORK}" && "$NODE" "$WRANGLER" "$@"); }
authed() { local o; o="$(wr whoami 2>&1)" && ! grep -q "not authenticated" <<<"$o"; }
login() {
  say "Cloudflare will ask you to allow Wrangler (Cloudflare's official CLI) to manage Workers, D1 and R2 only."
  say "No billing, DNS or email access. The sign-in is temporary and revoked when this script ends."
  wr login --scopes "${SCOPES[@]}"; authed || die "Cloudflare sign-in did not complete"; LOGGED_IN=1
}
bundle() {
  # The latest release, or the one in EDGEPRESS_VERSION (e.g. v4.0.0-rc.1, a release candidate to try first).
  local base="https://github.com/$REPO/releases/latest/download" v="${EDGEPRESS_VERSION:-}"
  if [ -n "$v" ]; then
    v="v${v#v}"; [[ "$v" =~ ^v[0-9]+\.[0-9]+\.[0-9]+(-rc\.[0-9]+)?$ ]] || die "EDGEPRESS_VERSION must look like v4.0.0 or v4.0.0-rc.1"
    base="https://github.com/$REPO/releases/download/$v"; say "Downloading EdgePress $v..."
  else say "Downloading the latest EdgePress release..."; fi
  curl -fsSL "$base/edgepress-worker.zip" -o "$WORK/b.zip" || die "That release could not be downloaded from GitHub"
  local want have; want="$(curl -fsSL "$base/edgepress-worker.zip.sha256" | cut -d' ' -f1)"
  have="$( (command -v sha256sum >/dev/null && sha256sum "$WORK/b.zip" || shasum -a 256 "$WORK/b.zip") | cut -d' ' -f1)"
  [ "$want" = "$have" ] || die "Download checksum mismatch"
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
  if command -v gh >/dev/null; then gh attestation verify "$WORK/b.zip" --repo "$REPO" >/dev/null 2>&1 || die "Signature verification failed (gh attestation verify)"; say "  Signature verified cryptographically."; fi
  mkdir -p "$WORK/bundle"; unzip -q "$WORK/b.zip" -d "$WORK/bundle"; echo "$WORK/bundle"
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
  tools; login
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
  mkdir -p "$SITES"; printf '{"name":"%s","dbName":"%s","dbId":"%s","bucket":"%s","rl1":"%s","rl2":"%s","domain":"%s","url":"%s"}\n' "$name" "$db" "$id" "$bucket" "$rl1" "$rl2" "$domain" "$url" > "$SITES/$name.json"
  for _ in $(seq 30); do [ -n "$(health "$url")" ] && break; sleep 4; done
  say ""; say "Your site is live: $url"; say "Open this link once to set your password, connect AI and build the site:"; say "  $url/en/admin#token=$setup"
  (command -v open >/dev/null && open "$url/en/admin#token=$setup") || (command -v xdg-open >/dev/null && xdg-open "$url/en/admin#token=$setup") || true
}
update_site() {
  local f b latest cur; f="$(pick)"; tools; login; b="$(bundle)"; latest="$(tr -d '\n' < "$b/VERSION")"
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
  local f name; f="$(pick)"; name="$(field "$f" name)"
  [ "$(ask "This deletes $name and its database. Type the site name to confirm:")" = "$name" ] || { say "Cancelled."; return; }
  tools; login; backup "$name" "$(field "$f" dbName)"
  local bucket; bucket="$(field "$f" bucket)"
  wr delete --name "$name" --force || true; wr d1 delete "$(field "$f" dbName)" -y || true; rm -f "$f"
  say "Removed. Files remain in the R2 bucket $bucket until you empty and delete it in the dashboard."
}

say ""; say "EdgePress"; say "  1) Install a new site"; say "  2) Update a site"; say "  3) Back up a site"; say "  4) Remove a site"
case "$(ask "Choose 1-4:")" in
  1) install_site ;; 2) update_site ;;
  3) f="$(pick)"; tools; login; backup "$(field "$f" name)" "$(field "$f" dbName)" ;;
  4) remove_site ;; *) say "Nothing to do." ;;
esac
