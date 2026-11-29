# EdgePress installer, updater and toolkit for Windows (PowerShell 5.1+). No admin rights, nothing stays installed:
# a portable Node.js and Wrangler are downloaded to a temporary folder and removed when the script ends.
#
#   irm https://github.com/Mo-mac67/edgepress/releases/latest/download/edgepress.ps1 | iex
#
# Easy install asks one question. Advanced install exposes every option and can save a reusable profile.
# Site records and profiles (never secrets) live in %USERPROFILE%\.edgepress.

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$ToolVersion = '3.0.1'
$Repo = 'Mo-mac67/edgepress'
$State = Join-Path $env:USERPROFILE '.edgepress'
$Sites = Join-Path $State 'sites'
$Profiles = Join-Path $State 'profiles'
$Backups = Join-Path $State 'backups'
$Logs = Join-Path $State 'logs'
$Work = Join-Path $env:TEMP ('edgepress-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
$Utf8 = New-Object System.Text.UTF8Encoding $false
$script:Node = $null
$script:Wrangler = $null
$script:Step = 0
$script:Steps = 0
$script:Log = $null
$script:LoggedIn = $false
# Least privilege: only what EdgePress needs. Domain permissions are requested only when connecting a domain.
$BaseScopes = @('account:read', 'user:read', 'workers:write', 'workers_scripts:write', 'd1:write')
$DomainScopes = @('zone:read', 'workers_routes:write', 'ssl_certs:write')

# ---------- presentation ----------
function Say($text, $color = 'Gray') { Write-Host $text -ForegroundColor $color; Log $text }
# Every log line passes through Redact: setup tokens, #token= links and long secrets never reach the log file.
function Redact([string]$text) { return ($text -replace '(#token=|setup-)[A-Za-z0-9_\-]+', '$1[redacted]' -replace '\b[A-Za-z0-9_\-]{40,}\b', '[redacted]') }
function Log($text) { if ($script:Log) { Add-Content -Path $script:Log -Value ("{0:HH:mm:ss} {1}" -f (Get-Date), (Redact ([string]$text))) -Encoding UTF8 } }
function Fail($text) { throw $text }
function Banner {
  Write-Host ''
  Write-Host '  ______    _              ___                ' -ForegroundColor Cyan
  Write-Host ' |  ____|  | |            |  _ \              ' -ForegroundColor Cyan
  Write-Host ' | |__   __| | __ _  ___  | |_) |_ __ ___  ___ ___' -ForegroundColor Cyan
  Write-Host ' |  __| / _` |/ _` |/ _ \ |  __/| `__/ _ \/ __/ __|' -ForegroundColor Cyan
  Write-Host ' | |___| (_| | (_| |  __/ | |   | | |  __/\__ \__ \' -ForegroundColor Cyan
  Write-Host ' |______\__,_|\__, |\___| |_|   |_|  \___||___/___/' -ForegroundColor Cyan
  Write-Host '               __/ |   AI-native CMS on Cloudflare, free to run' -ForegroundColor DarkCyan
  Write-Host "              |___/    toolkit $ToolVersion" -ForegroundColor DarkCyan
  Write-Host ''
}
function Plan([int]$count) { $script:Step = 0; $script:Steps = $count }
function Step($text) { $script:Step++; Write-Host ''; Write-Host ("  [{0}/{1}] {2}" -f $script:Step, $script:Steps, $text) -ForegroundColor White; Log "STEP $text" }
function Ok($text) { Write-Host "        [OK] $text" -ForegroundColor Green; Log "OK $text" }
function Warn($text) { Write-Host "        [!]  $text" -ForegroundColor Yellow; Log "WARN $text" }
function Info($text) { Write-Host "        $text" -ForegroundColor DarkGray; Log $text }
function Table($rows) { $rows | Format-Table -AutoSize | Out-String | ForEach-Object { Write-Host $_ -ForegroundColor Gray } }

# ---------- input ----------
function Ask($question, $default = '') {
  $hint = ''; if ($default -ne '') { $hint = " [$default]" }
  $a = Read-Host ("  " + $question + $hint)
  if ([string]::IsNullOrWhiteSpace($a)) { return $default }
  return $a.Trim()
}
function AskYes($question, [bool]$default = $true) {
  $d = 'Y/n'; if (-not $default) { $d = 'y/N' }
  while ($true) {
    $a = (Read-Host "  $question ($d)").Trim().ToLower()
    if ($a -eq '') { return $default }
    if ($a -in 'y', 'yes') { return $true }
    if ($a -in 'n', 'no') { return $false }
    Write-Host '    Please answer y or n.' -ForegroundColor Yellow
  }
}
# Downloads retry: home connections and antivirus scanners sometimes drop a transfer midway.
function Fetch($url, $outFile = $null) {
  for ($i = 1; $i -le 4; $i++) {
    try {
      if ($outFile) { Invoke-WebRequest $url -OutFile $outFile -UseBasicParsing -TimeoutSec 300 | Out-Null; return }
      return Invoke-WebRequest $url -UseBasicParsing -TimeoutSec 60
    } catch {
      if ($i -eq 4) { throw }
      Info "Download interrupted, retrying ($i/3)..."; Start-Sleep -Seconds (3 * $i)
    }
  }
}
function AskChoice($question, [string[]]$options, [int]$default = 1) {
  for ($i = 0; $i -lt $options.Count; $i++) { Write-Host ("    {0}) {1}" -f ($i + 1), $options[$i]) -ForegroundColor Gray }
  while ($true) {
    $a = Ask $question ([string]$default)
    $n = 0
    if ([int]::TryParse($a, [ref]$n) -and $n -ge 1 -and $n -le $options.Count) { return $n }
    Write-Host "    Please enter a number from 1 to $($options.Count)." -ForegroundColor Yellow
  }
}
function ToSiteName([string]$text) {
  $t = $text.Trim().ToLower() -replace '^https?://', '' -replace '/.*$', ''
  if ($t -match '\.') { $parts = $t.Split('.'); if ($parts.Count -ge 2) { $t = ($parts[0..($parts.Count - 2)] -join '-') } }
  $t = ($t -replace '^www-', '') -replace '[^a-z0-9-]', '-' -replace '-+', '-'
  $t = $t.Trim('-')
  if ($t -match '^[0-9]') { $t = 'site-' + $t }
  if ($t.Length -gt 40) { $t = $t.Substring(0, 40).Trim('-') }
  return $t
}
function LooksLikeDomain([string]$text) { return ($text.Trim().ToLower() -replace '^https?://', '' -replace '/.*$', '') -match '^([a-z0-9-]+\.)+[a-z]{2,}$' }
function AskSiteName {
  while ($true) {
    $raw = Ask 'Site name or domain (e.g. my-bakery or mybakery.com)'
    if (-not $raw) { Write-Host '    A name is needed.' -ForegroundColor Yellow; continue }
    $name = ToSiteName $raw
    $domain = ''
    if (LooksLikeDomain $raw) { $domain = ($raw.Trim().ToLower() -replace '^https?://', '' -replace '/.*$', '') }
    if ($name -notmatch '^[a-z][a-z0-9-]{1,40}$') { Write-Host '    Use letters, numbers and dashes, starting with a letter.' -ForegroundColor Yellow; continue }
    if (Test-Path (Join-Path $Sites "$name.json")) { Write-Host "    '$name' is already installed from this computer. Pick another name, or use Update." -ForegroundColor Yellow; continue }
    if ($name -ne $raw.Trim().ToLower()) { Info "Site name: $name" }
    return @{ name = $name; domain = $domain }
  }
}

# ---------- tools ----------
function NewSecret { $b = New-Object byte[] 32; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); ($b | ForEach-Object { $_.ToString('x2') }) -join '' }
function WriteText($path, $text) { [IO.File]::WriteAllText($path, $text, $Utf8) }
function Get-Tools {
  if ($script:Wrangler) { return }
  New-Item -ItemType Directory -Force -Path $Work | Out-Null
  Info 'Downloading a portable Node.js (temporary)...'
  $index = (Fetch 'https://nodejs.org/dist/index.json').Content | ConvertFrom-Json
  $ver = ($index | Where-Object { $_.lts -and $_.version -like 'v22.*' } | Select-Object -First 1).version
  if (-not $ver) { Fail 'Could not find a Node.js 22 release.' }
  $zip = Join-Path $Work 'node.zip'
  Fetch "https://nodejs.org/dist/$ver/node-$ver-win-x64.zip" $zip | Out-Null
  Expand-Archive $zip -DestinationPath $Work -Force
  $nodeDir = Join-Path $Work "node-$ver-win-x64"
  $script:Node = Join-Path $nodeDir 'node.exe'
  $env:PATH = "$nodeDir;$env:PATH"
  $env:npm_config_cache = Join-Path $Work 'npm-cache'
  $env:npm_config_update_notifier = 'false'
  $env:WRANGLER_SEND_METRICS = 'false'
  # Keep the Cloudflare sign-in inside the temporary folder (deleted at the end, and revoked on Cloudflare's side).
  $script:LegacyConfig = $env:XDG_CONFIG_HOME
  $env:XDG_CONFIG_HOME = Join-Path $Work 'cfg'
  Info 'Downloading Wrangler, the Cloudflare CLI (temporary)...'
  & (Join-Path $nodeDir 'npm.cmd') install 'wrangler@4' --prefix (Join-Path $Work 'w') --no-audit --no-fund --loglevel=error | Out-Null
  $script:Wrangler = Join-Path $Work 'w\node_modules\wrangler\bin\wrangler.js'
  if (-not (Test-Path $script:Wrangler)) { Fail 'Wrangler could not be installed.' }
  Ok "Tools ready (Node $ver)"
  Revoke-Legacy
}
function Wr([string[]]$wargs, $dir = $Work, [switch]$Live) {
  Push-Location $dir
  $prev = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'   # Windows PowerShell 5.1 turns any stderr line into a terminating error
  try {
    $env:OPEN_NEXT_DEPLOY = '1'
    Log ('wrangler ' + (($wargs | Where-Object { $_ -notmatch '^[0-9a-f]{64}$' }) -join ' '))
    if ($Live) { & $script:Node $script:Wrangler @wargs 2>&1 | ForEach-Object { "$_" } | Out-Host; return @{ ok = ($LASTEXITCODE -eq 0); out = '' } }
    $out = (& $script:Node $script:Wrangler @wargs 2>&1 | ForEach-Object { "$_" } | Out-String)
    Log $out
    return @{ ok = ($LASTEXITCODE -eq 0); out = $out }
  } finally { $ErrorActionPreference = $prev; Pop-Location }
}
function Ensure-Login([switch]$Domain) {
  $scopes = $BaseScopes; if ($Domain) { $scopes = $BaseScopes + $DomainScopes }
  Info 'Cloudflare will ask you to allow "Wrangler" (Cloudflare''s official command-line tool) to:'
  Info '  manage Workers, D1 databases and R2 storage in your account'
  if ($Domain) { Info '  read your domains and attach one address to the site (no other DNS records, never email)' }
  Info 'No billing, email, Pages or other access is requested. The sign-in stays in a temporary folder'
  Info 'and is revoked on Cloudflare when this toolkit finishes (normally after a few minutes).'
  $wa = @('login', '--scopes') + $scopes
  Wr $wa -Live | Out-Null
  $who = Wr @('whoami', '--json')
  if (-not $who.ok) { Fail 'Cloudflare sign-in did not complete.' }
  $script:LoggedIn = $true
  try { $j = $who.out | ConvertFrom-Json; Ok ("Signed in to Cloudflare as " + $j.email + " (temporary, limited access)"); return $j } catch { Ok 'Signed in to Cloudflare (temporary, limited access)'; return $null }
}
function Revoke-Login {
  if (-not $script:LoggedIn) { return }
  $r = Wr @('logout')
  if ($r.ok) { Ok 'Cloudflare access revoked' } else { Warn 'Could not revoke the Cloudflare sign-in automatically. Revoke it in the Cloudflare dashboard (My Profile > API Tokens / authorised apps).' }
  $script:LoggedIn = $false
}
# Toolkit 2.9.0 left a broad, long-lived Wrangler sign-in in the user's profile. Offer to revoke it.
function Revoke-Legacy {
  $legacy = Join-Path $env:APPDATA 'xdg.config\.wrangler\config\default.toml'
  if (-not (Test-Path $legacy)) { return }
  Warn 'An earlier run left a Cloudflare sign-in on this computer with broader access than needed.'
  if (-not (AskYes 'Revoke it now? (recommended)' $true)) { return }
  $saved = $env:XDG_CONFIG_HOME
  try { Remove-Item Env:XDG_CONFIG_HOME -ErrorAction SilentlyContinue; $r = Wr @('logout') } finally { $env:XDG_CONFIG_HOME = $saved }
  Remove-Item $legacy -Force -ErrorAction SilentlyContinue
  if ($r.ok) { Ok 'Old sign-in revoked and removed' } else { Ok 'Old sign-in file removed (it may already have expired)' }
}
function Choose-Account($who) {
  if (-not $who -or -not $who.accounts -or @($who.accounts).Count -le 1) { return }
  $accounts = @($who.accounts)
  $n = AskChoice 'Cloudflare account' ($accounts | ForEach-Object { $_.name }) 1
  $env:CLOUDFLARE_ACCOUNT_ID = $accounts[$n - 1].id
  Ok ("Account: " + $accounts[$n - 1].name)
}

# ---------- release bundle ----------
# Reads each attestation's signed in-toto statement: the subject digest must equal the downloaded file and the
# builder workflow must be this repository's release.yml. (Full Sigstore signature checks run too when gh exists.)
function Test-Provenance($att, [string]$digest) {
  foreach ($a in @($att.attestations)) {
    try {
      $payload = $a.bundle.dsseEnvelope.payload
      $stmt = $Utf8.GetString([Convert]::FromBase64String($payload)) | ConvertFrom-Json
      $subjects = @($stmt.subject | ForEach-Object { $_.digest.sha256 })
      $wf = $stmt.predicate.buildDefinition.externalParameters.workflow
      if ($subjects -contains $digest -and $wf.repository -eq "https://github.com/$Repo" -and $wf.path -eq '.github/workflows/release.yml') { return $true }
    } catch {}
  }
  return $false
}
function Get-Bundle([string]$version = 'latest') {
  $base = "https://github.com/$Repo/releases/latest/download"
  if ($version -ne 'latest') { $base = "https://github.com/$Repo/releases/download/$version" }
  $zip = Join-Path $Work 'bundle.zip'
  Info "Downloading EdgePress ($version)..."
  try { Fetch "$base/edgepress-worker.zip" $zip | Out-Null } catch { Fail "Release $version could not be downloaded from GitHub." }
  $sumText = (Fetch "$base/edgepress-worker.zip.sha256").Content
  if ($sumText -is [byte[]]) { $sumText = $Utf8.GetString($sumText) }
  $expected = ([string]$sumText -split '\s+')[0].Trim().ToLower()
  $actual = (Get-FileHash $zip -Algorithm SHA256).Hash.ToLower()
  if ($actual -ne $expected) { Fail 'Checksum mismatch: the download is corrupted or was tampered with. Nothing was changed.' }
  Ok 'Checksum verified'
  # Provenance (strict): the file must carry a GitHub attestation whose signed statement names this exact file
  # and was produced by this repository's release workflow. Any error stops the install.
  $att = $null
  try { $att = Invoke-RestMethod "https://api.github.com/repos/$Repo/attestations/sha256:$actual" -Headers @{ 'User-Agent' = 'edgepress-installer'; 'Accept' = 'application/vnd.github+json' } -TimeoutSec 20 }
  catch { Fail 'Build provenance could not be checked (GitHub did not answer). Nothing was changed; try again in a minute.' }
  if (-not (Test-Provenance $att $actual)) { Fail 'This file has no valid build attestation from the official EdgePress release workflow. Nothing was changed.' }
  Ok 'Built by the official EdgePress release workflow (GitHub attestation)'
  if (Get-Command gh -ErrorAction SilentlyContinue) {
    $v = & gh attestation verify $zip --repo $Repo 2>&1 | ForEach-Object { "$_" }
    if ($LASTEXITCODE -ne 0) { Fail ("Signature verification failed (gh attestation verify):`n" + ($v -join "`n")) }
    Ok 'Signature verified cryptographically (gh attestation verify)'
  }
  $dir = Join-Path $Work 'bundle'
  if (Test-Path $dir) { Remove-Item $dir -Recurse -Force }
  Expand-Archive $zip -DestinationPath $dir -Force
  return $dir
}
function Write-Config($bundle, $site) {
  $routes = ''; $wd = 'true'
  if ($site.domain) { $routes = '"routes": [{ "pattern": "' + $site.domain + '", "custom_domain": true }],'; $wd = 'false' }
  $extra = ''
  if ($site.vars) { foreach ($p in $site.vars.PSObject.Properties) { $extra += ",`n    `"$($p.Name)`": " + ($p.Value | ConvertTo-Json) } }
  $crons = '["17 3 * * *", "*/15 * * * *"]'
  if ($site.crons -eq $false) { $crons = '[]' }
  $t = [IO.File]::ReadAllText((Join-Path $bundle 'wrangler.template.jsonc'))
  $t = $t.Replace('__NAME__', $site.name).Replace('__DB_NAME__', $site.dbName).Replace('__DB_ID__', $site.dbId).Replace('__BUCKET__', $site.bucket)
  $t = $t.Replace('__WORKERS_DEV__', $wd).Replace('__ROUTES__', $routes).Replace('__RL1__', [string]$site.rl1).Replace('__RL2__', [string]$site.rl2)
  $t = $t.Replace('__EXTRA_VARS__', $extra).Replace('__CRONS__', $crons)
  WriteText (Join-Path $bundle 'wrangler.jsonc') $t
}

# ---------- site records ----------
function Pending-Path($name) { return (Join-Path $Sites "$name.pending") }
function Save-Site($site) { New-Item -ItemType Directory -Force -Path $Sites | Out-Null; WriteText (Join-Path $Sites ($site.name + '.json')) ($site | ConvertTo-Json -Depth 5) }
function All-Sites { return @(Get-ChildItem $Sites -Filter *.json -ErrorAction SilentlyContinue | ForEach-Object { Get-Content $_.FullName -Raw | ConvertFrom-Json }) }
function Pick-Site {
  $list = All-Sites
  if ($list.Count -eq 0) { Fail "No sites are recorded on this computer ($Sites). Install one first, or copy its .json record there." }
  if ($list.Count -eq 1) { Info ("Site: " + $list[0].name); return $list[0] }
  $n = AskChoice 'Site' ($list | ForEach-Object { "$($_.name)  ($($_.url))" }) 1
  return $list[$n - 1]
}
function Get-Health($url) { try { return Invoke-RestMethod "$url/api/health" -TimeoutSec 20 } catch { return $null } }
function Test-AdminPage($url) { try { return ((Invoke-WebRequest "$url/en/admin" -UseBasicParsing -TimeoutSec 20).StatusCode -eq 200) } catch { return $false } }
function Wait-Healthy($url, [string]$version = '', [int]$seconds = 120) {
  $until = (Get-Date).AddSeconds($seconds)
  while ((Get-Date) -lt $until) {
    $h = Get-Health $url
    if ($h -and $h.ok -and (-not $version -or $h.version -eq $version)) { return $h }
    Start-Sleep -Seconds 5
  }
  return $null
}

# ---------- operations ----------
function Backup-Site($site) {
  New-Item -ItemType Directory -Force -Path $Backups | Out-Null
  $file = Join-Path $Backups ("{0}-{1}.sql" -f $site.name, (Get-Date -Format 'yyyyMMdd-HHmmss'))
  $r = Wr @('d1', 'export', $site.dbName, '--remote', '--output', $file, '-y')
  if (-not $r.ok -or -not (Test-Path $file)) { Fail ("Database backup failed. Nothing was changed.`n" + $r.out) }
  Ok ("Database backup: " + $file)
  return $file
}
function Deploy($bundle) {
  $m = Wr @('d1', 'migrations', 'apply', 'APP_DB', '--remote') $bundle
  if (-not $m.ok) { Fail ("Database migration failed:`n" + $m.out) }
  Ok 'Database schema up to date'
  $d = Wr @('deploy') $bundle
  if (-not $d.ok) { Fail ("Deploy failed:`n" + $d.out) }
  Ok 'Deployed to Cloudflare'
  $found = [regex]::Match($d.out, 'https://[^\s]+\.workers\.dev')
  if ($found.Success) { return $found.Value }
  return $null
}

# Refuses any address that already serves something (an existing website), so connecting never replaces it.
# Only the record for that exact address is created by Cloudflare; MX/TXT (email) and other records are never touched.
function Check-Hostname([string]$text) {
  $h = ($text.Trim().ToLower() -replace '^https?://', '' -replace '/.*$', '')
  if (-not (LooksLikeDomain $h)) { Warn 'Not a valid address; skipped.'; return $null }
  $records = @()
  try { $records = @(Resolve-DnsName $h -ErrorAction Stop | Where-Object { $_.Type -in 'A', 'AAAA', 'CNAME' }) } catch {}
  if ($records.Count -gt 0) {
    Warn "$h already points somewhere (probably your current website):"
    foreach ($r in $records | Select-Object -First 4) { Info ("  {0} {1}" -f $r.Type, ($r.IPAddress, $r.NameHost | Where-Object { $_ } | Select-Object -First 1)) }
    Warn ('EdgePress will not take over an address that is in use. Try a free sub-address such as new.' + ($h -replace '^www\.', '') + ' first.')
    Info 'When you are ready to move the main address, remove its website record in Cloudflare DNS yourself, then connect it here.'
    return $null
  }
  Ok "$h is free; email and all other DNS records stay exactly as they are."
  return $h
}

function Connect-Domain {
  $site = Pick-Site
  if ($site.domain) { Info "$($site.name) currently answers at $($site.domain)." }
  $h = $null
  while (-not $h) {
    $d = Ask 'Address to connect (e.g. new.mybakery.com)'
    if (-not $d) { return }
    $h = Check-Hostname $d
  }
  if (-not (AskYes "Connect $h to $($site.name)?" $true)) { return }
  Plan 4
  Step 'Preparing tools'; Get-Tools
  Step 'Signing in to Cloudflare'; Ensure-Login -Domain | Out-Null
  Step 'Connecting'
  $health = Get-Health $site.url; $ver = 'latest'; if ($health) { $ver = 'v' + $health.version }
  $bundle = Get-Bundle $ver
  $old = $site.domain; $site.domain = $h
  Write-Config $bundle $site
  Deploy $bundle | Out-Null
  $sf = Join-Path $bundle 'secrets.json'
  WriteText $sf (@{ SITE_URL = "https://$h" } | ConvertTo-Json)
  try { Wr @('secret', 'bulk', $sf) $bundle | Out-Null } finally { Remove-Item $sf -Force -ErrorAction SilentlyContinue }
  $site.url = "https://$h"; Save-Site $site
  Step 'Checking'
  if (Wait-Healthy $site.url '' 300) { Ok "Live at https://$h" } else { Warn 'Connected; the security certificate can take a few minutes. Try the address again shortly.' }
  if ($old -and $old -ne $h) { Info "The previous address $old is no longer attached to this site." }
}

function Install-Site([bool]$advanced) {
  $answer = AskSiteName
  $site = [pscustomobject]@{ name = $answer.name; dbName = "$($answer.name)-data"; dbId = ''; bucket = "$($answer.name)-media"; rl1 = (Get-Random -Minimum 100000 -Maximum 999999999); rl2 = (Get-Random -Minimum 100000 -Maximum 999999999); domain = ''; url = ''; version = 'latest'; location = ''; crons = $true; vars = $null; installedWith = $ToolVersion }
  $secretsExtra = [ordered]@{}
  if ($answer.domain -and -not $advanced) {
    Info "Your domain $($answer.domain) and its email are NOT changed. The site gets a free workers.dev address first;"
    Info 'when you are happy with it, use "Connect a domain" from the menu.'
  }
  if ($advanced) {
    Write-Host ''; Write-Host '  Advanced options (Enter keeps the default)' -ForegroundColor Cyan
    $d = Ask 'Address to attach now (e.g. new.mybakery.com; empty = free workers.dev address, connect later)' ''
    if ($d) { $h = Check-Hostname $d; if ($h) { $site.domain = $h } }
    $locs = @('Automatic (nearest)', 'North America East (enam)', 'North America West (wnam)', 'Western Europe (weur)', 'Eastern Europe (eeur)', 'Asia Pacific (apac)', 'Oceania (oc)')
    $codes = @('', 'enam', 'wnam', 'weur', 'eeur', 'apac', 'oc')
    $site.location = $codes[(AskChoice 'Where should data be stored?' $locs 1) - 1]
    $v = Ask 'EdgePress version (latest, or a tag such as v2.9.0)' 'latest'; if ($v -ne 'latest' -and $v -notmatch '^v\d+\.\d+\.\d+') { Warn 'Unknown version format; using latest.'; $v = 'latest' }; $site.version = $v
    $vars = [ordered]@{}
    $keep = Ask 'Daily backups to keep' '7'; if ($keep -match '^\d+$' -and [int]$keep -ge 1) { $vars['EDGEPRESS_BACKUP_KEEP'] = $keep }
    $site.crons = AskYes 'Run scheduled jobs (daily backup, booking reminders, webhooks)?' $true
    $hosts = Ask 'Outside services the site may call (comma-separated hosts, empty = none)'; if ($hosts) { $vars['EDGEPRESS_OUTBOUND_HOSTS'] = ($hosts -replace '\s', '') }
    $iter = Ask 'Password hashing cost (PBKDF2 iterations, empty = automatic)'; if ($iter -match '^\d{5,7}$') { $vars['EDGEPRESS_PBKDF2_ITERATIONS'] = $iter }
    if (AskYes 'Set up email notifications now (Resend)?' $false) {
      $k = Ask 'Resend API key'; if ($k) { $secretsExtra['RESEND_API_KEY'] = $k }
      $f = Ask 'From address (e.g. Site <hello@yourdomain.com>)'; if ($f) { $vars['LEAD_NOTIFY_FROM'] = $f }
      $to = Ask 'Send owner notifications to'; if ($to) { $vars['LEAD_NOTIFY_TO'] = $to }
    }
    if ($vars.Count) { $site.vars = [pscustomobject]$vars }
  }

  Write-Host ''; Write-Host '  Plan: what will be created (nothing existing is changed or deleted)' -ForegroundColor Cyan
  Table @([pscustomobject]@{ Setting = 'Site'; Value = $site.name }, [pscustomobject]@{ Setting = 'Address'; Value = $(if ($site.domain) { "https://$($site.domain)" } else { "free $($site.name).<account>.workers.dev" }) }, [pscustomobject]@{ Setting = 'Database / files'; Value = "$($site.dbName) / $($site.bucket)" }, [pscustomobject]@{ Setting = 'Data location'; Value = $(if ($site.location) { $site.location } else { 'automatic' }) }, [pscustomobject]@{ Setting = 'Version'; Value = $site.version }, [pscustomobject]@{ Setting = 'Scheduled jobs'; Value = $(if ($site.crons) { 'on (daily backup 03:17 UTC)' } else { 'off' }) })
  if (-not $advanced -and -not (AskYes 'Start?' $true)) { Say '  Cancelled. Nothing was created.' 'Yellow'; return }
  if ($advanced) {
    if (AskYes 'Save these settings as a reusable profile?' $false) { New-Item -ItemType Directory -Force -Path $Profiles | Out-Null; $pf = Join-Path $Profiles "$($site.name).json"; WriteText $pf ($site | ConvertTo-Json -Depth 5); Info "Profile saved (no secrets): $pf" }
    if (-not (AskYes 'Install now? (No = dry run, nothing is created)' $true)) { Say '  Dry run finished. Nothing was created.' 'Yellow'; return }
  }
  Run-Install $site $secretsExtra
}

function Run-Install($site, $secretsExtra) {
  Plan 8
  Step 'Preparing tools'; Get-Tools
  Step 'Signing in to Cloudflare'; $who = Ensure-Login -Domain:([bool]$site.domain); Choose-Account $who
  Step 'Checking that nothing existing would be replaced'
  $existingWorker = Wr @('deployments', 'list', '--name', $site.name, '--json')
  if ($existingWorker.ok) { Fail "Your Cloudflare account already has a Worker called '$($site.name)'. Installing would replace it, so nothing was changed. Run again with a different site name." }
  if ($existingWorker.out -notmatch '10007|not found|does not exist|could not be found') { Fail ("Could not confirm that no Worker named '$($site.name)' exists, so nothing was changed:`n" + $existingWorker.out) }
  Ok "No existing Worker named $($site.name)"
  Step 'Creating the database'
  $list = Wr @('d1', 'list', '--json'); if (-not $list.ok) { Fail ("Could not list databases:`n" + $list.out) }
  $existing = @(($list.out | ConvertFrom-Json) | Where-Object { $_.name -eq $site.dbName })
  if ($existing.Count -gt 0) {
    $site.dbId = $existing[0].uuid
    $tables = Wr @('d1', 'execute', $site.dbName, '--remote', '--json', '--command', "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name NOT IN ('d1_migrations','edgepress_docs')")
    $foreign = @(); try { $foreign = @(($tables.out | ConvertFrom-Json)[0].results) } catch {}
    if (-not $tables.ok -or $foreign.Count -gt 0) { Fail "A database called '$($site.dbName)' already exists and holds other data. Nothing was changed. Run again with a different site name." }
    Ok "Reusing $($site.dbName) (left from an earlier EdgePress attempt)"
  } else {
    $wa = @('d1', 'create', $site.dbName); if ($site.location) { $wa += @('--location', $site.location) }
    $c = Wr $wa
    $id = [regex]::Match($c.out, '[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}')
    if (-not $c.ok -or -not $id.Success) { Fail ("Could not create the database:`n" + $c.out) }
    $site.dbId = $id.Value; Ok "Created $($site.dbName)"
  }
  Step 'Creating file storage (R2)'
  $wa = @('r2', 'bucket', 'create', $site.bucket); if ($site.location) { $wa += @('--location', $site.location) }
  $r2 = Wr $wa
  $resumed = Test-Path (Pending-Path $site.name)
  if (-not $r2.ok -and $r2.out -match 'already exists' -and -not $resumed -and -not (AskYes "A storage bucket called '$($site.bucket)' already exists. Use it? Existing files are kept." $false)) { Fail 'Nothing was changed. Run again with a different site name.' }
  if (-not $r2.ok -and $r2.out -notmatch 'already exists') {
    if ($r2.out -notmatch '10042|enable R2|not enabled') { Fail ("Could not create file storage:`n" + $r2.out) }
    Warn 'R2 (file storage) must be enabled once on your Cloudflare account. It has a free tier; Cloudflare asks you to accept it.'
    Start-Process 'https://dash.cloudflare.com/?to=/:account/r2/overview'
    for ($try = 1; $try -le 5 -and -not $r2.ok; $try++) {
      Read-Host '  Enable R2 in the page that just opened, then press Enter here to continue' | Out-Null
      $r2 = Wr $wa
      if (-not $r2.ok -and $r2.out -match 'already exists') { break }
      if (-not $r2.ok) { Warn 'R2 is not enabled yet (it can take a minute after accepting).' }
    }
    if (-not $r2.ok -and $r2.out -notmatch 'already exists') { Fail 'R2 is still not enabled. Run Install again with the same name when it is: everything created so far is reused.' }
  }
  Ok "Ready: $($site.bucket)"
  New-Item -ItemType Directory -Force -Path $Sites | Out-Null
  WriteText (Pending-Path $site.name) 'Resources created by an EdgePress install that has not finished yet.'

  Step 'Downloading and verifying EdgePress'; $bundle = Get-Bundle $site.version
  Step 'Deploying'
  Write-Config $bundle $site
  $url = Deploy $bundle
  if ($site.domain) { $url = "https://$($site.domain)" }
  if (-not $url) { Fail 'Deployed, but the site address could not be read. See Workers & Pages in the Cloudflare dashboard.' }
  $site.url = $url
  Step 'Securing the site'
  $setup = 'setup-' + (NewSecret)
  $secrets = [ordered]@{ ADMIN_SECRET = (NewSecret); SETUP_TOKEN = $setup; EDGEPRESS_DATA_KEY = (NewSecret); EDGEPRESS_BACKUP_SECRET = (NewSecret); CRON_SECRET = (NewSecret); EDGEPRESS_BACKUP_TOKEN = (NewSecret); SITE_URL = $url }
  foreach ($k in $secretsExtra.Keys) { $secrets[$k] = $secretsExtra[$k] }
  $sf = Join-Path $bundle 'secrets.json'
  WriteText $sf ($secrets | ConvertTo-Json)
  try { $s = Wr @('secret', 'bulk', $sf) $bundle } finally { Remove-Item $sf -Force -ErrorAction SilentlyContinue }
  if (-not $s.ok) { Fail ("Could not store the site's secrets:`n" + $s.out) }
  Ok 'Generated secrets stored in Cloudflare (never on this computer)'
  Save-Site $site
  Remove-Item (Pending-Path $site.name) -Force -ErrorAction SilentlyContinue
  $h = Wait-Healthy $url '' 120
  if ($h) { Ok ("Online: EdgePress " + $h.version) } else { Warn 'The site is still starting; it can take a minute (custom domains: a few minutes for the certificate).' }
  $link = "$url/en/admin#token=$setup"
  Write-Host ''
  Write-Host '  ================================================================' -ForegroundColor Green
  Write-Host "   Your site is live: $url" -ForegroundColor Green
  Write-Host '   The setup page is opening: choose your password, connect AI,' -ForegroundColor Green
  Write-Host '   then import your current site or describe your business.' -ForegroundColor Green
  Write-Host '  ================================================================' -ForegroundColor Green
  # Shown on screen only: the one-time link is never written to the log file.
  Write-Host "        If the page does not open, use this one-time link: $link" -ForegroundColor DarkGray
  Start-Process $link
}

function Update-Site {
  $site = Pick-Site
  Plan 5
  Step 'Preparing tools'; Get-Tools
  Step 'Signing in to Cloudflare'; Ensure-Login -Domain:([bool]$site.domain) | Out-Null
  Step 'Checking versions'
  $target = 'latest'; if ($site.version -and $site.version -ne 'latest') { $target = $site.version }
  $bundle = Get-Bundle $target
  $latest = (Get-Content (Join-Path $bundle 'VERSION') -Raw).Trim()
  $h = Get-Health $site.url; $current = '?'; if ($h) { $current = $h.version }
  Table @([pscustomobject]@{ Site = $site.name; Installed = $current; Available = $latest; Address = $site.url })
  if ($current -eq $latest -and -not (AskYes 'Already up to date. Reinstall anyway?' $false)) { return }
  if ($current -ne $latest -and -not (AskYes "Update $($site.name) to $($latest)?" $true)) { return }
  Step 'Backing up'; $backup = Backup-Site $site
  # Point in time BEFORE any schema change, so a failed update can also put the database back (Time Travel).
  $before = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
  Step "Updating to $latest"
  Write-Config $bundle $site
  Deploy $bundle | Out-Null
  $ok = Wait-Healthy $site.url $latest 150
  if ($ok -and (Test-AdminPage $site.url)) { Ok "Healthy on $($latest): database, media storage and sign-in page answer. Content, settings and secrets are unchanged."; return }
  Warn 'The new version did not pass the health checks. Rolling back automatically...'
  $rb = Wr @('rollback', '--name', $site.name, '-y', '-m', "EdgePress toolkit: automatic rollback after failed update to $latest")
  if ($rb.ok -and (Wait-Healthy $site.url '' 90)) { Warn "Rolled back: the site runs the previous version again. Database backup: $backup" }
  else { Warn "Automatic rollback did not confirm. Open Workers & Pages > $($site.name) > Deployments in the Cloudflare dashboard. Database backup: $backup" }
  if (AskYes "Also put the database back to how it was before the update? (Changes made in the last few minutes are lost.)" $true) {
    $r = Wr @('d1', 'time-travel', 'restore', $site.dbName, "--timestamp=$before") -Live
    if ($r.ok) { Ok 'Database restored to the moment before the update.' } else { Warn "Database restore did not complete. Your backup file: $backup" }
  }
}

function Backup-Restore {
  $n = AskChoice 'What would you like to do?' @('Back up the database to this computer', 'Restore the database to an earlier point in time (Cloudflare Time Travel)') 1
  $site = Pick-Site
  Plan 3
  Step 'Preparing tools'; Get-Tools
  Step 'Signing in to Cloudflare'; Ensure-Login | Out-Null
  if ($n -eq 1) { Step 'Backing up'; Backup-Site $site | Out-Null; Info 'The site also keeps its own daily encrypted backups in R2.'; return }
  Step 'Restoring'
  $hours = Ask 'Restore to how many hours ago?' '1'
  if ($hours -notmatch '^\d+$') { Fail 'Enter a whole number of hours.' }
  $ts = [DateTimeOffset]::UtcNow.AddHours(-[int]$hours).ToUnixTimeSeconds()
  Warn "Everything written to $($site.name) in the last $hours hour(s) will be undone. A backup is taken first."
  if (-not (AskYes 'Continue?' $false)) { return }
  Backup-Site $site | Out-Null
  Info 'Cloudflare asks for a final confirmation below.'
  $r = Wr @('d1', 'time-travel', 'restore', $site.dbName, "--timestamp=$ts") -Live
  if (-not $r.ok) { Fail 'Restore did not complete. The database is unchanged unless Cloudflare reported otherwise.' }
  Ok "Database restored to $hours hour(s) ago"
}

function Diagnose {
  Plan 4
  Step 'Preparing tools'; Get-Tools
  Step 'Cloudflare account'; $who = Ensure-Login
  if ($who -and $who.accounts) { foreach ($a in @($who.accounts)) { Info ("Account: " + $a.name) } }
  Step 'Services'
  $d1 = Wr @('d1', 'list', '--json'); if ($d1.ok) { Ok 'D1 databases reachable' } else { Warn 'D1 not reachable' }
  $r2 = Wr @('r2', 'bucket', 'list'); if ($r2.ok) { Ok 'R2 enabled' } else { Warn 'R2 not enabled: https://dash.cloudflare.com/?to=/:account/r2/overview' }
  Step 'Your sites'
  $rows = @()
  foreach ($s in (All-Sites)) { $h = Get-Health $s.url; $rows += [pscustomobject]@{ Site = $s.name; Address = $s.url; Version = $(if ($h) { $h.version } else { '-' }); Status = $(if ($h -and $h.ok) { 'healthy' } elseif ($h) { 'storage error' } else { 'not reachable' }) } }
  if ($rows.Count) { Table $rows } else { Info 'No sites recorded on this computer.' }
  Info 'Login CPU time: Cloudflare dashboard > Workers & Pages > site > Metrics > CPU time (Free plan limit is about 10 ms).'
  Info "Full log (no secrets): $script:Log"
}

function Remove-Site {
  $site = Pick-Site
  Warn "This deletes the site $($site.name) and its database from Cloudflare. A database backup is saved first."
  if ((Ask 'Type the site name to confirm') -ne $site.name) { Say '  Cancelled.'; return }
  Plan 4
  Step 'Preparing tools'; Get-Tools
  Step 'Signing in to Cloudflare'; Ensure-Login -Domain:([bool]$site.domain) | Out-Null
  Step 'Backing up'; Backup-Site $site | Out-Null
  Step 'Removing'
  if ($site.domain) { Info "The address $($site.domain) is detached from this site. Other DNS records and email are not touched." }
  $d = Wr @('delete', '--name', $site.name, '--force') -Live; if ($d.ok) { Ok 'Worker deleted' } else { Warn 'Worker was not deleted (see above).' }
  $db = Wr @('d1', 'delete', $site.dbName, '-y'); if ($db.ok) { Ok 'Database deleted' } else { Warn $db.out }
  Remove-Item (Join-Path $Sites ($site.name + '.json')) -Force
  Info "Uploaded files remain in the R2 bucket $($site.bucket): empty and delete it in the dashboard if you no longer need them."
}

function Install-FromProfile {
  $files = @(Get-ChildItem $Profiles -Filter *.json -ErrorAction SilentlyContinue)
  if ($files.Count -eq 0) { Fail "No saved profiles in $Profiles. Use Advanced install and choose to save a profile." }
  $n = AskChoice 'Profile' ($files | ForEach-Object { $_.BaseName }) 1
  $p = Get-Content $files[$n - 1].FullName -Raw | ConvertFrom-Json
  $answer = AskSiteName
  $p.name = $answer.name; $p.dbName = "$($answer.name)-data"; $p.bucket = "$($answer.name)-media"; $p.dbId = ''; $p.url = ''
  $p.domain = $answer.domain; $p.rl1 = (Get-Random -Minimum 100000 -Maximum 999999999); $p.rl2 = (Get-Random -Minimum 100000 -Maximum 999999999)
  Run-Install $p ([ordered]@{})
}

# ---------- main ----------
try {
  New-Item -ItemType Directory -Force -Path $Logs | Out-Null
  $script:Log = Join-Path $Logs ("edgepress-{0}.log" -f (Get-Date -Format 'yyyyMMdd-HHmmss'))
  Banner
  $choice = AskChoice 'Choose' @('Easy install (recommended: one question, about 2 minutes)', 'Advanced install (domain, data location, version, email, backups, profiles, dry run)', 'Update a site (backup first, automatic rollback if anything fails)', 'Backup or restore', 'Diagnostics', 'Install from a saved profile', 'Connect a domain (safe: never replaces an existing website or email)', 'Remove a site') 1
  switch ($choice) {
    1 { Install-Site $false }
    2 { Install-Site $true }
    3 { Update-Site }
    4 { Backup-Restore }
    5 { Diagnose }
    6 { Install-FromProfile }
    7 { Connect-Domain }
    8 { Remove-Site }
  }
} catch {
  Write-Host ''
  Write-Host ("  Stopped: " + $_.Exception.Message) -ForegroundColor Red
  Log ("ERROR " + $_.Exception.Message)
  if ($script:Log) { Write-Host "  Details: $script:Log" -ForegroundColor DarkGray }
} finally {
  try { Revoke-Login } catch {}
  Remove-Item $Work -Recurse -Force -ErrorAction SilentlyContinue
}
