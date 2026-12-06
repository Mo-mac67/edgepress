# EdgePress installer, updater and toolkit for Windows (PowerShell 5.1+). No admin rights and nothing is installed:
# a portable Node.js, Wrangler and the EdgePress release are kept in %LOCALAPPDATA%\EdgePress\cache (a few hundred
# MB) so later runs do not download them again; delete that folder at any time. The Cloudflare sign-in stays in a
# temporary folder removed when the script ends.
#
#   irm https://github.com/Mo-mac67/edgepress/releases/latest/download/edgepress.ps1 | iex
#   A release candidate (test version): the same line with releases/download/v4.0.0-rc.1/ instead of
#   releases/latest/download/: its "Update a site" installs that version.
#
# Easy install asks one question. Advanced install exposes every option and can save a reusable profile.
# Site records and profiles (never secrets) live in %USERPROFILE%\.edgepress.

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$ToolVersion = '4.1.1'
$Repo = 'Mo-mac67/edgepress'
$State = Join-Path $env:USERPROFILE '.edgepress'
$Cache = Join-Path $env:LOCALAPPDATA 'EdgePress\cache'
$Sites = Join-Path $State 'sites'
$Profiles = Join-Path $State 'profiles'
$Backups = Join-Path $State 'backups'
$Logs = Join-Path $State 'logs'
$Work = Join-Path $env:TEMP ('edgepress-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
$Utf8 = New-Object System.Text.UTF8Encoding $false
# Show wrangler's UTF-8 output correctly in Windows PowerShell 5.1 (otherwise symbols print as mojibake).
try { [Console]::OutputEncoding = $Utf8; $OutputEncoding = $Utf8 } catch {}
$script:Node = $null
$script:Wrangler = $null
$script:Step = 0
$script:Steps = 0
$script:Log = $null
$script:LoggedIn = $false
$script:Hide = @()   # values of password-like variables seen in this run: never written to the log
# Least privilege: only what EdgePress needs. Domain permissions are requested only when connecting a domain.
$BaseScopes = @('account:read', 'user:read', 'workers:write', 'workers_scripts:write', 'd1:write')
$DomainScopes = @('zone:read', 'workers_routes:write', 'ssl_certs:write')

# ---------- presentation ----------
function Say($text, $color = 'Gray') { Write-Host $text -ForegroundColor $color; Log $text }
# Every log line passes through Redact: setup tokens, #token= links and long secrets never reach the log file.
function Redact([string]$text) {
  foreach ($h in $script:Hide) { if ($h) { $text = $text.Replace($h, '[hidden]') } }
  return ($text -replace '(#token=|setup-)[A-Za-z0-9_\-]+', '$1[redacted]' -replace '\b[A-Za-z0-9_\-]{40,}\b', '[redacted]')
}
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
    $d = ''; if ($default -ge 1) { $d = [string]$default }   # 0 = no default: a number must be typed
    $a = Ask $question $d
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
    $fresh = $false
    if (Test-Path (Join-Path $Sites "$name.json")) {
      Write-Host "    '$name' was installed from this computer before." -ForegroundColor Yellow
      $c = AskChoice 'What now?' @('Use a different name', "Reinstall '$name' from scratch (only if you deleted it in Cloudflare; its old data can be removed)", 'Cancel (to update it instead, choose Update in the menu)') 1
      if ($c -eq 1) { continue }
      if ($c -eq 3) { Fail 'Cancelled. Nothing was changed.' }
      $fresh = $true
    }
    if ($name -ne $raw.Trim().ToLower()) { Info "Site name: $name" }
    return @{ name = $name; domain = $domain; fresh = $fresh }
  }
}

# ---------- tools ----------
function NewSecret { $b = New-Object byte[] 32; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); ($b | ForEach-Object { $_.ToString('x2') }) -join '' }
function WriteText($path, $text) { [IO.File]::WriteAllText($path, $text, $Utf8) }
# Downloads are kept in $Cache: Node.js and Wrangler are checked for updates at most once a week, a release is
# downloaded once (and checked against its checksum and attestation every time it is used).
function Fresh($path, [int]$days = 7) { return ((Test-Path $path) -and (((Get-Date) - (Get-Item $path).LastWriteTime).TotalDays -lt $days)) }
function Get-Tools {
  if ($script:Wrangler) { return }
  New-Item -ItemType Directory -Force -Path $Work, $Cache | Out-Null
  $stamp = Join-Path $Cache 'node-version.txt'
  $ver = $null; if (Fresh $stamp) { $ver = ([IO.File]::ReadAllText($stamp)).Trim() }
  if (-not $ver -or -not (Test-Path (Join-Path $Cache "node-$ver-win-x64\node.exe"))) {
    $index = (Fetch 'https://nodejs.org/dist/index.json').Content | ConvertFrom-Json
    $ver = ($index | Where-Object { $_.lts -and $_.version -like 'v22.*' } | Select-Object -First 1).version
    if (-not $ver) { Fail 'Could not find a Node.js 22 release.' }
    if (-not (Test-Path (Join-Path $Cache "node-$ver-win-x64\node.exe"))) {
      Info "Downloading a portable Node.js $ver (kept for next time)..."
      $zip = Join-Path $Work 'node.zip'
      Fetch "https://nodejs.org/dist/$ver/node-$ver-win-x64.zip" $zip | Out-Null
      $sums = (Fetch "https://nodejs.org/dist/$ver/SHASUMS256.txt").Content
      if ($sums -is [byte[]]) { $sums = $Utf8.GetString($sums) }
      $line = @(([string]$sums -split "`n") | Where-Object { $_ -match "\snode-$([regex]::Escape($ver))-win-x64\.zip\s*$" })[0]
      if (-not $line -or ($line -split '\s+')[0].ToLower() -ne (Get-FileHash $zip -Algorithm SHA256).Hash.ToLower()) { Fail 'The Node.js download does not match its published checksum. Nothing was changed.' }
      # Unpacked next to its final place (same drive), then moved in whole: an interrupted run leaves no half copy.
      $stage = Join-Path $Cache 'incoming'
      Remove-Item $stage -Recurse -Force -ErrorAction SilentlyContinue
      Expand-Archive $zip -DestinationPath $stage -Force
      Remove-Item (Join-Path $Cache "node-$ver-win-x64") -Recurse -Force -ErrorAction SilentlyContinue
      Move-Item (Join-Path $stage "node-$ver-win-x64") (Join-Path $Cache "node-$ver-win-x64")
      Remove-Item $stage -Recurse -Force -ErrorAction SilentlyContinue
      Get-ChildItem $Cache -Directory -Filter 'node-v*-win-x64' | Where-Object { $_.Name -ne "node-$ver-win-x64" } | Remove-Item -Recurse -Force -ErrorAction SilentlyContinue
    }
    WriteText $stamp $ver
  } else { Info "Node.js $ver (from the cache)" }
  $nodeDir = Join-Path $Cache "node-$ver-win-x64"
  $script:Node = Join-Path $nodeDir 'node.exe'
  $env:PATH = "$nodeDir;$env:PATH"
  $env:npm_config_cache = Join-Path $Cache 'npm-cache'
  $env:npm_config_update_notifier = 'false'
  $env:WRANGLER_SEND_METRICS = 'false'
  # Keep the Cloudflare sign-in inside the temporary folder (deleted at the end, and revoked on Cloudflare's side).
  $script:LegacyConfig = $env:XDG_CONFIG_HOME
  $env:XDG_CONFIG_HOME = Join-Path $Work 'cfg'
  $wdir = Join-Path $Cache 'wrangler'
  $script:Wrangler = Join-Path $wdir 'node_modules\wrangler\bin\wrangler.js'
  $wstamp = Join-Path $Cache 'wrangler-checked.txt'
  if (-not (Test-Path $script:Wrangler) -or -not (Fresh $wstamp)) {
    Info 'Getting Wrangler, the Cloudflare CLI (kept for next time; only changes are downloaded)...'
    & (Join-Path $nodeDir 'npm.cmd') install 'wrangler@4' --prefix $wdir --no-audit --no-fund --loglevel=error | Out-Null
    if (-not (Test-Path $script:Wrangler)) { Fail 'Wrangler could not be installed.' }
    WriteText $wstamp (Get-Date -Format 'o')
  } else { Info 'Wrangler (from the cache)' }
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
  Info 'A Cloudflare sign-in page is opening in your browser. Approve it there, then come back here.'
  Push-Location $Work
  $prevEap = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  try {
    # Only the useful lines: wrangler's banner and decorations are hidden; the link is shown in case the browser did not open.
    & $script:Node $script:Wrangler @wa 2>&1 | ForEach-Object { "$_" } | ForEach-Object {
      Log $_
      if ($_ -match '(https://dash\.cloudflare\.com/oauth2\S+)') { Write-Host "        If no browser window opened, open this link: $($Matches[1])" -ForegroundColor DarkGray }
    }
  } finally { $ErrorActionPreference = $prevEap; Pop-Location }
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
# 4.0: release candidates (vX.Y.Z-rc.N) are GitHub pre-releases: never "latest", offered only when asked for.
function Version-Key([string]$v) {
  $m = [regex]::Match($v, '^v?(\d+)\.(\d+)\.(\d+)(?:-rc\.(\d+))?')
  if (-not $m.Success) { return 0 }
  $rc = 999; if ($m.Groups[4].Success) { $rc = [int]$m.Groups[4].Value }   # a final release sorts after its candidates
  return ([long]$m.Groups[1].Value * 1000000000) + ([long]$m.Groups[2].Value * 1000000) + ([long]$m.Groups[3].Value * 1000) + $rc
}
function Get-Prerelease([string]$latest) {
  try {
    $list = Invoke-RestMethod "https://api.github.com/repos/$Repo/releases?per_page=10" -Headers @{ 'User-Agent' = 'edgepress-installer'; 'Accept' = 'application/vnd.github+json' } -TimeoutSec 20
    $pre = @($list | Where-Object { $_.prerelease -and -not $_.draft -and $_.tag_name -match '^v\d+\.\d+\.\d+-rc\.\d+$' } | Sort-Object { Version-Key $_.tag_name } -Descending | Select-Object -First 1)
    if ($pre.Count -and (Version-Key $pre[0].tag_name) -gt (Version-Key $latest)) { return $pre[0].tag_name }
  } catch {}
  return $null
}

function Get-Bundle([string]$version = 'latest') {
  $base = "https://github.com/$Repo/releases/latest/download"
  if ($version -ne 'latest') { $base = "https://github.com/$Repo/releases/download/$version" }
  try { $sumText = (Fetch "$base/edgepress-worker.zip.sha256").Content } catch { Fail "Release $version could not be found on GitHub." }
  if ($sumText -is [byte[]]) { $sumText = $Utf8.GetString($sumText) }
  $expected = ([string]$sumText -split '\s+')[0].Trim().ToLower()
  if ($expected -notmatch '^[0-9a-f]{64}$') { Fail "Release $version has no valid checksum. Nothing was changed." }
  # A release is downloaded once: the cache keeps it under its checksum (the three most recent are kept).
  $releases = Join-Path $Cache 'releases'
  New-Item -ItemType Directory -Force -Path $releases | Out-Null
  $zip = Join-Path $releases "$expected.zip"
  if ((Test-Path $zip) -and (Get-FileHash $zip -Algorithm SHA256).Hash.ToLower() -eq $expected) {
    (Get-Item $zip).LastWriteTime = Get-Date
    Info "EdgePress ($version) from the cache"
  } else {
    Info "Downloading EdgePress ($version)..."
    $tmp = "$zip.part"
    try { Fetch "$base/edgepress-worker.zip" $tmp | Out-Null } catch { Remove-Item $tmp -Force -ErrorAction SilentlyContinue; Fail "Release $version could not be downloaded from GitHub." }
    Move-Item $tmp $zip -Force
    Get-ChildItem $releases -Filter '*.zip' | Sort-Object LastWriteTime -Descending | Select-Object -Skip 3 | Remove-Item -Force -ErrorAction SilentlyContinue
  }
  $actual = (Get-FileHash $zip -Algorithm SHA256).Hash.ToLower()
  if ($actual -ne $expected) { Remove-Item $zip -Force -ErrorAction SilentlyContinue; Fail 'Checksum mismatch: the download is corrupted or was tampered with. Nothing was changed.' }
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
  if ($site.vars) { foreach ($p in $site.vars.PSObject.Properties) { $extra += ",`n    `"$($p.Name)`": " + ($p.Value | ConvertTo-Json); if ((Is-SecretName $p.Name) -and [string]$p.Value) { $script:Hide += [string]$p.Value } } }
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
# 4.1.1: a variable whose name looks like a password, key or token is never saved on this computer. It still goes
# into the temporary deploy settings, so the site keeps it, and the toolkit says it should be an encrypted Secret.
function Is-SecretName([string]$name) { return $name -match '(?i)(PASS|SECRET|TOKEN|PRIVATE|CREDENTIAL|API_?KEY|_KEY$|^KEY$)' }
function Save-Site($site) {
  New-Item -ItemType Directory -Force -Path $Sites | Out-Null
  $copy = $site | ConvertTo-Json -Depth 5 | ConvertFrom-Json
  if ($copy.vars) { foreach ($p in @($copy.vars.PSObject.Properties)) { if (Is-SecretName $p.Name) { $copy.vars.PSObject.Properties.Remove($p.Name) } } }
  WriteText (Join-Path $Sites ($site.name + '.json')) ($copy | ConvertTo-Json -Depth 5)
}
# Records written by earlier toolkits may hold such values: rewrite them without.
function Scrub-Records {
  foreach ($f in @(Get-ChildItem $Sites -Filter *.json -ErrorAction SilentlyContinue)) {
    try { $r = Get-Content $f.FullName -Raw | ConvertFrom-Json } catch { continue }
    if ($r.vars -and @($r.vars.PSObject.Properties | Where-Object { Is-SecretName $_.Name }).Count) { Save-Site $r; Info "Removed saved passwords and keys from this computer's record of $($r.name)." }
  }
}
function All-Sites { return @(Get-ChildItem $Sites -Filter *.json -ErrorAction SilentlyContinue | ForEach-Object { Get-Content $_.FullName -Raw | ConvertFrom-Json }) }
function Pick-Site {
  $list = All-Sites
  if ($list.Count -eq 0) { Fail "No sites are recorded on this computer ($Sites). Install one first, or copy its .json record there." }
  if ($list.Count -eq 1) { Info ("Site: " + $list[0].name); return $list[0] }
  $n = AskChoice 'Site' ($list | ForEach-Object { "$($_.name)  ($($_.url))" }) 1
  return $list[$n - 1]
}
function Get-Health($url) { try { return Invoke-RestMethod "$url/api/health" -TimeoutSec 20 } catch { return $null } }
function Admin-Status($url) {
  try { return [int](Invoke-WebRequest "$url/en/admin" -UseBasicParsing -TimeoutSec 20).StatusCode }
  catch { $r = $_.Exception.Response; if ($r) { try { return [int]$r.StatusCode } catch {} }; return 0 }
}
# 4.1.1: healthy when the sign-in page answers 200, or answers as it did before the update (a site with its own admin
# address answers 404 at /en/admin both times). A server error or no answer is never healthy.
function Test-AdminPage($url, [int]$before = 200) { $now = Admin-Status $url; return ($now -eq 200 -or ($now -eq $before -and $now -ge 200 -and $now -lt 500)) }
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
  if (-not $d.ok -and $d.out -match '(?i)images') {
    # Accounts without the Images binding: deploy without it (uploaded images are then served at full size).
    $cfg = Join-Path $bundle 'wrangler.jsonc'
    WriteText $cfg (([IO.File]::ReadAllText($cfg)) -replace '(?m)^\s*"images":.*\r?\n', '')
    Warn 'Cloudflare Images is not available on this account; continuing without image resizing.'
    $d = Wr @('deploy') $bundle
  }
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
  Step 'Signing in to Cloudflare'; $who = Ensure-Login -Domain; Assert-Site $site $who
  Step 'Connecting'
  $health = Get-Health $site.url; $ver = 'latest'; if ($health) { $ver = 'v' + $health.version }
  $bundle = Get-Bundle $ver
  $old = $site.domain; $oldUrl = $site.url; $site.domain = $h
  # 4.1: if attaching the new address fails, or it never answers and you choose to go back, the previous address
  # and SITE_URL are put back (nothing else in DNS is ever touched).
  $setUrl = {
    param($u)
    $sf = Join-Path $bundle 'secrets.json'
    WriteText $sf (@{ SITE_URL = $u } | ConvertTo-Json)
    try { $r = Wr @('secret', 'bulk', $sf) $bundle; if (-not $r.ok) { Fail ("SITE_URL could not be saved:`n" + $r.out) } } finally { Remove-Item $sf -Force -ErrorAction SilentlyContinue }
  }
  $restore = {
    Warn "Putting the previous address back ($(if ($old) { $old } else { $oldUrl }))..."
    $site.domain = $old; $site.url = $oldUrl
    try { Write-Config $bundle $site; Deploy $bundle | Out-Null; & $setUrl $oldUrl; Save-Site $site; Ok 'The previous address is back.' }
    catch { Warn ("Could not put the previous address back automatically: " + $_ + " In Cloudflare: Workers & Pages > $($site.name) > Settings > Domains & Routes.") }
  }
  try {
    Write-Config $bundle $site
    Deploy $bundle | Out-Null
    & $setUrl "https://$h"
  } catch {
    $why = $_
    & $restore
    Fail ("$h could not be connected: $why")
  }
  $site.url = "https://$h"; Save-Site $site
  Step 'Checking'
  if (Wait-Healthy $site.url '' 300) { Ok "Live at https://$h" }
  elseif (AskYes "https://$h does not answer yet (a new certificate can take a few minutes). Keep it? Answer n to go back to the previous address." $true) { Warn 'Kept. Try the address again shortly.' }
  else { & $restore; return }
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

# ---------- leftovers of a site that was deleted in Cloudflare ----------
# Deleting a Worker in the dashboard also deletes its secrets (the keys that encrypt private data), but leaves its
# D1 database and R2 bucket. Such a database cannot be reused, so the toolkit offers to remove it, after a backup.
function Clear-Leftovers($site, $what) {
  # Reuse is allowed only when Cloudflare confirms the database holds no tables at all, or an empty edgepress_docs.
  $tables = Wr @('d1', 'execute', $site.dbName, '--remote', '--json', '--command', "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name <> 'd1_migrations'")
  if (-not $tables.ok) { Fail ("Could not read the existing database '$($site.dbName)', so nothing was changed:`n" + $tables.out) }
  try { $names = @(($tables.out | ConvertFrom-Json)[0].results | ForEach-Object { $_.name }) } catch { Fail "Cloudflare returned an unreadable answer for '$($site.dbName)', so nothing was changed." }
  $n = 0
  if ($names -contains 'edgepress_docs') {
    $count = Wr @('d1', 'execute', $site.dbName, '--remote', '--json', '--command', 'SELECT COUNT(*) AS n FROM edgepress_docs')
    if (-not $count.ok) { Fail ("Could not count the documents in '$($site.dbName)', so nothing was changed:`n" + $count.out) }
    try { $n = [int](($count.out | ConvertFrom-Json)[0].results[0].n) } catch { Fail "Cloudflare returned an unreadable answer for '$($site.dbName)', so nothing was changed." }
  }
  if ($n -eq 0 -and @($names | Where-Object { $_ -ne 'edgepress_docs' }).Count -eq 0) { return $false }   # verified empty: safe to reuse
  Warn "A database '$($site.dbName)' from an earlier EdgePress install still exists ($n documents)."
  Info 'Its private data (admin password, keys, leads) was encrypted with keys that were deleted together with the'
  Info 'old site, so it cannot be used again. A new install needs it removed. A full backup is saved first.'
  $c = AskChoice 'What now?' @("Back up and delete '$($site.dbName)', then install fresh", 'Cancel (nothing is changed)') 1
  if ($c -ne 1) { Fail 'Cancelled. Nothing was changed.' }
  if ((Ask "Type the site name to confirm permanent deletion of its old database") -ne $site.name) { Fail 'Cancelled. Nothing was changed.' }
  Backup-Site $site | Out-Null
  $d = Wr @('d1', 'delete', $site.dbName, '-y')
  if (-not $d.ok) { Fail ("The old database could not be deleted:`n" + $d.out) }
  Ok "Old database deleted (backup kept on this computer)"
  return $true
}
# Binds every operation to the site's own account, database and bucket. A record without an account is bound to
# the account chosen now (and saved); a database whose UUID differs from the recorded one stops the toolkit.
function Assert-Site($site, $who) {
  if (-not $site.account) {
    $accs = @($who.accounts)
    if ($accs.Count -eq 1) { $site | Add-Member -NotePropertyName account -NotePropertyValue $accs[0].id -Force }
    else { Choose-Account $who; $site | Add-Member -NotePropertyName account -NotePropertyValue $env:CLOUDFLARE_ACCOUNT_ID -Force }
  }
  $env:CLOUDFLARE_ACCOUNT_ID = $site.account
  if ($site.dbId) {
    $list = Wr @('d1', 'list', '--json')
    if (-not $list.ok) { Fail ("Could not list databases in the site's account, so nothing was changed:`n" + $list.out) }
    $db = @(($list.out | ConvertFrom-Json) | Where-Object { $_.name -eq $site.dbName })
    if ($db.Count -and $db[0].uuid -ne $site.dbId) { Fail "The database '$($site.dbName)' in this account is not the one recorded for $($site.name) (different ID). Nothing was changed." }
  }
}

# True/false only when Cloudflare answers; an error (permissions, network, unreadable output) stops the toolkit.
function Test-Database($name) {
  $list = Wr @('d1', 'list', '--json')
  if (-not $list.ok) { Fail ("Could not list your databases, so nothing was changed:`n" + $list.out) }
  try { $all = @($list.out | ConvertFrom-Json) } catch { Fail 'Cloudflare returned an unreadable database list, so nothing was changed.' }
  return [bool]($all | Where-Object { $_.name -eq $name })
}

# Every object in the bucket is saved under $dir with its key as the relative path (R2 REST API, same session).
function One-Account($who) {
  # 4.1: the chosen account, or the only one; never "the first of several".
  $acc = $env:CLOUDFLARE_ACCOUNT_ID
  if (-not $acc -and $who -and @($who.accounts).Count -eq 1) { $acc = @($who.accounts)[0].id }
  return $acc
}
function R2-Context($who) {
  $token = Cf-Token
  $acc = One-Account $who
  if (-not $token -or -not $acc) { Fail 'Could not read the Cloudflare session for file storage.' }
  return @{ token = $token; base = "https://api.cloudflare.com/client/v4/accounts/$acc/r2/buckets" }
}
function Save-Media($bucket, $dir, $who) {
  $c = R2-Context $who; $h = @{ Authorization = "Bearer $($c.token)" }
  New-Item -ItemType Directory -Force -Path $dir | Out-Null
  $saved = 0; $cursor = ''
  do {
    $url = "$($c.base)/$bucket/objects?per_page=1000"; if ($cursor) { $url += "&cursor=$([uri]::EscapeDataString($cursor))" }
    $page = Invoke-RestMethod $url -Headers $h -TimeoutSec 60
    foreach ($o in @($page.result)) {
      $target = Join-Path $dir ($o.key -replace '/', [IO.Path]::DirectorySeparatorChar)
      if (-not $target.StartsWith($dir)) { continue }
      New-Item -ItemType Directory -Force -Path (Split-Path $target) | Out-Null
      Invoke-WebRequest "$($c.base)/$bucket/objects/$([uri]::EscapeDataString($o.key))" -Headers $h -OutFile $target -UseBasicParsing -TimeoutSec 300 | Out-Null
      $saved++
      if ($saved % 50 -eq 0) { Info "$saved files saved..." }
    }
    $cursor = $page.result_info.cursor
  } while ($cursor -and @($page.result).Count -gt 0)
  return $saved
}
function Restore-Media($bucket, $dir, $who) {
  $c = R2-Context $who; $h = @{ Authorization = "Bearer $($c.token)" }
  $n = 0
  foreach ($f in Get-ChildItem $dir -Recurse -File) {
    $key = $f.FullName.Substring($dir.Length).TrimStart('\', '/') -replace '\\', '/'
    Invoke-RestMethod -Method Put "$($c.base)/$bucket/objects/$([uri]::EscapeDataString($key))" -Headers $h -InFile $f.FullName -ContentType 'application/octet-stream' -TimeoutSec 300 | Out-Null
    $n++
  }
  return $n
}

function Empty-Bucket($bucket, $who) {
  $token = Cf-Token
  $acc = One-Account $who
  if (-not $token -or -not $acc) { Warn "Could not empty '$bucket' automatically; it is kept. Empty it in the Cloudflare dashboard (R2) if you need to."; return }
  $deleted = 0
  try {
    do {
      $page = Invoke-RestMethod "https://api.cloudflare.com/client/v4/accounts/$acc/r2/buckets/$bucket/objects?per_page=1000" -Headers @{ Authorization = "Bearer $token" } -TimeoutSec 60
      $keys = @($page.result | ForEach-Object { $_.key })
      foreach ($k in $keys) {
        Invoke-RestMethod -Method Delete "https://api.cloudflare.com/client/v4/accounts/$acc/r2/buckets/$bucket/objects/$([uri]::EscapeDataString($k))" -Headers @{ Authorization = "Bearer $token" } -TimeoutSec 60 | Out-Null
        $deleted++
      }
    } while ($keys.Count -gt 0)
    Ok "Deleted $deleted old file(s) from $bucket"
  } catch { Warn "Stopped after $deleted file(s): $($_.Exception.Message). The rest is kept; empty it in the Cloudflare dashboard (R2) if needed." }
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
  $resumedDb = Test-Path (Pending-Path $site.name)
  if ($existing.Count -gt 0 -and -not $resumedDb -and (Clear-Leftovers $site 'database')) { $existing = @() }
  if ($existing.Count -gt 0) {
    $site.dbId = $existing[0].uuid
    $tables = Wr @('d1', 'execute', $site.dbName, '--remote', '--json', '--command', "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name NOT IN ('d1_migrations','edgepress_docs','edgepress_records','edgepress_claims')")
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
  if (-not $r2.ok -and $r2.out -match 'already exists' -and -not $resumed) {
    $c = AskChoice "A storage bucket '$($site.bucket)' from an earlier install still exists." @('Keep its files and use it (old images stay available)', 'Delete all its files and start empty (permanent)', 'Cancel') 1
    if ($c -eq 3) { Fail 'Cancelled. Nothing else was changed.' }
    if ($c -eq 2) { Empty-Bucket $site.bucket $who }
    $r2 = @{ ok = $true; out = '' }
  }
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

# ---------- site discovery (Cloudflare is the source of truth; this computer's records fill gaps) ----------
function Cf-Token {
  $f = Get-ChildItem -Path $env:XDG_CONFIG_HOME -Recurse -Filter 'default.toml' -ErrorAction SilentlyContinue | Select-Object -First 1
  if (-not $f) { return $null }
  $m = [regex]::Match([IO.File]::ReadAllText($f.FullName), 'oauth_token\s*=\s*"([^"]+)"')
  if ($m.Success) { return $m.Groups[1].Value } else { return $null }
}
function Cf-Api($token, $path) {
  $r = Invoke-RestMethod ("https://api.cloudflare.com/client/v4" + $path) -Headers @{ Authorization = "Bearer $token" } -TimeoutSec 30
  return $r.result
}
function Discover-Sites($who) {
  $found = @{}
  # Sites are keyed by account + Worker name: two accounts may each have a Worker with the same name.
  $local = @{}
  foreach ($s in All-Sites) { $local[$s.name] = $s; $k = "$($s.account)/$($s.name)"; if (-not $s.account) { $k = "?/$($s.name)" }; $found[$k] = $s }
  $token = Cf-Token
  if (-not $token -or -not $who) { return @($found.Values) }
  $standard = @('EDGEPRESS_STORAGE', 'EDGEPRESS_MEDIA', 'EDGEPRESS_UPDATE_REPO', 'EDGEPRESS_WORKER_NAME', 'EDGEPRESS_SOURCE_REPO')
  foreach ($acc in @($who.accounts)) {
    try {
      $sub = $null; try { $sub = (Cf-Api $token "/accounts/$($acc.id)/workers/subdomain").subdomain } catch {}
      foreach ($w in @(Cf-Api $token "/accounts/$($acc.id)/workers/scripts")) {
        $settings = $null; try { $settings = Cf-Api $token "/accounts/$($acc.id)/workers/scripts/$($w.id)/settings" } catch { continue }
        $b = @($settings.bindings)
        $vars = @($b | Where-Object { $_.type -eq 'plain_text' })
        # Older sites without these variables are found by their APP_DB database binding.
        if (-not (($vars | Where-Object { $_.name -in 'EDGEPRESS_UPDATE_REPO', 'EDGEPRESS_STORAGE' }) -or ($b | Where-Object { $_.type -eq 'd1' -and $_.name -eq 'APP_DB' }))) { continue }
        $site = [ordered]@{ name = $w.id; account = $acc.id }
        $rec = $local[$w.id]
        if ($rec -and (-not $rec.account -or $rec.account -eq $acc.id)) {
          foreach ($p in $rec.PSObject.Properties) { if (-not $site.Contains($p.Name)) { $site[$p.Name] = $p.Value } }
          $found.Remove("?/$($w.id)")
        }
        $site.accountName = $acc.name
        $site.storage = [string](($vars | Where-Object { $_.name -eq 'EDGEPRESS_STORAGE' } | Select-Object -First 1).text)
        $d1 = $b | Where-Object { $_.type -eq 'd1' -and $_.name -eq 'APP_DB' } | Select-Object -First 1
        if (-not $d1) { $d1 = $b | Where-Object { $_.type -eq 'd1' } | Select-Object -First 1 }
        if ($d1) { $site.dbId = $d1.id; try { $site.dbName = (Cf-Api $token "/accounts/$($acc.id)/d1/database/$($d1.id)").name } catch {} }
        $r2 = $b | Where-Object { $_.type -eq 'r2_bucket' -and $_.name -eq 'MEDIA' } | Select-Object -First 1
        if (-not $r2) { $r2 = $b | Where-Object { $_.type -eq 'r2_bucket' } | Select-Object -First 1 }
        if ($r2) { $site.bucket = $r2.bucket_name }
        $rl = @($b | Where-Object { $_.type -eq 'ratelimit' })
        foreach ($x in $rl) { if ($x.name -eq 'AUTH_RATE_LIMIT') { $site.rl1 = $x.namespace_id } elseif ($x.name -eq 'PUBLIC_RATE_LIMIT') { $site.rl2 = $x.namespace_id } }
        $extra = [ordered]@{}; foreach ($v in $vars) { if ($v.name -notin $standard) { $extra[$v.name] = $v.text } }
        if ($extra.Count) { $site.vars = [pscustomobject]$extra }
        $site.github = [bool]($vars | Where-Object { $_.name -eq 'EDGEPRESS_SOURCE_REPO' })
        try { $sched = Cf-Api $token "/accounts/$($acc.id)/workers/scripts/$($w.id)/schedules"; if (-not @($sched.schedules).Count) { $site.crons = $false } } catch {}
        $dom = $null; try { $dom = @(Cf-Api $token "/accounts/$($acc.id)/workers/domains?service=$($w.id)") | Select-Object -First 1 } catch {}
        if ($dom) { $site.domain = $dom.hostname; $site.url = "https://$($dom.hostname)" }
        elseif (-not $site.url -and $sub) { $site.url = "https://$($w.id).$sub.workers.dev" }
        $found["$($acc.id)/$($w.id)"] = [pscustomobject]$site
      }
    } catch { Warn "Could not list the sites in Cloudflare account $($acc.name): $($_.Exception.Message)" }
  }
  return @($found.Values | Sort-Object accountName, name)
}

# 4.1.1 helpers for choosing sites safely.
function Is-Protected($s) { return ([bool]$s.domain -or $s.protected -eq $true) }
function Update-Blocker($s) {
  if ($s.storage -eq 'kv') { return 'its content is in Workers KV (EdgePress 2.x), not a D1 database' }
  if (-not $s.dbName) { return 'no D1 database was found for it' }
  if (-not $s.bucket) { return 'no R2 media storage was found for it' }
  return ''
}
# Lists the sites of ONE Cloudflare account (asks which, when there are several), so working on one customer's site
# never shows or touches another customer's.
function Pick-AccountSites($all) {
  $groups = @($all | Group-Object { if ($_.accountName) { $_.accountName } elseif ($_.account) { $_.account } else { '(recorded on this computer only)' } } | Sort-Object Name)
  if ($groups.Count -le 1) { return @($all) }
  $n = AskChoice 'Which Cloudflare account? Only its sites are listed' ($groups | ForEach-Object { "$($_.Name)  ($($_.Count) site(s))" }) 0
  Ok ("Account: " + $groups[$n - 1].Name)
  return @($groups[$n - 1].Group)
}
function Confirm-ByName($s) {
  $a = Ask "$($s.name) is a live site on its own domain ($($s.domain)). To update it, type its name ($($s.name)); Enter skips it" ''
  if ($a -eq $s.name) { return $true }
  Info "$($s.name) skipped."; return $false
}
function Confirm-GitHub($s) {
  Info "$($s.name) was installed with Deploy to Cloudflare. Such a site updates only when its GitHub copy builds again, so it can stay on an old version."
  Info 'The toolkit can update it the same safe way (backup first, automatic rollback). A later build from its GitHub copy installs the latest release, so they do not conflict.'
  return (AskYes "Update $($s.name) with the toolkit?" $true)
}

function Update-Site {
  Plan 4
  Step 'Preparing tools'; Get-Tools
  Step 'Signing in to Cloudflare'; $who = Ensure-Login; $script:Who = $who
  Step 'Finding your EdgePress sites'
  $all = @(Discover-Sites $who)
  if ($all.Count -eq 0) { Fail 'No EdgePress sites were found in your Cloudflare account or on this computer.' }
  $all = @(Pick-AccountSites $all)
  # Which version: the latest release; a test toolkit (vX.Y.Z-rc.N) installs its own version; EDGEPRESS_VERSION
  # picks one; a newer release candidate is offered (default: no).
  $target = 'latest'
  if ($ToolVersion -match '-rc\.\d+$') { $target = "v$ToolVersion" }
  if ($env:EDGEPRESS_VERSION) { $target = 'v' + ($env:EDGEPRESS_VERSION -replace '^v', '') }
  $bundle = Get-Bundle $target
  $latest = (Get-Content (Join-Path $bundle 'VERSION') -Raw).Trim()
  if ($target -eq 'latest') {
    $pre = Get-Prerelease $latest
    if ($pre -and (AskYes "A test version is available: $pre (release candidate, for trying new features before everyone). Install it instead of $($latest)?" $false)) {
      $bundle = Get-Bundle $pre
      $latest = (Get-Content (Join-Path $bundle 'VERSION') -Raw).Trim()
    }
  }
  $rows = @(); $i = 0
  foreach ($s in $all) {
    $i++; $h = Get-Health $s.url; $v = '?'; if ($h) { $v = $h.version }
    $s | Add-Member -NotePropertyName installed -NotePropertyValue $v -Force
    $note = Update-Blocker $s
    if ($note) { $note = "cannot update: $note" } elseif ($s.github) { $note = 'installed with Deploy to Cloudflare' }
    $own = ''; if (Is-Protected $s) { $own = 'yes' }
    $rows += [pscustomobject]@{ '#' = $i; Site = $s.name; Address = $s.url; Installed = $v; 'Own domain' = $own; Note = $note }
  }
  Table $rows
  Info "Version to install: $latest   What's new: https://github.com/$Repo/releases"
  Info 'Type site numbers (for example 1 or 1,3). "all" = every site above that is NOT on its own domain; a live site on its'
  Info 'own domain is updated only when you choose its number and then type its name.'
  $ans = Ask 'Sites to update (Enter = none)' ''
  if (-not $ans) { Ok 'Nothing was changed.'; return }
  $pick = @()
  if ($ans -match '^(?i)all$') {
    $pick = @($all | Where-Object { -not (Is-Protected $_) })
    $kept = @($all | Where-Object { Is-Protected $_ })
    if ($kept.Count) { Info ('Not included in "all" (own domain, choose by number): ' + (($kept | ForEach-Object { $_.name }) -join ', ')) }
  } else {
    $seen = @{}
    foreach ($t in ($ans -split '[,\s]+' | Where-Object { $_ })) {
      $n = 0
      if (-not ([int]::TryParse($t, [ref]$n) -and $n -ge 1 -and $n -le $all.Count)) { Fail "Not a site number: $t" }
      if (-not $seen.ContainsKey($n)) { $seen[$n] = $true; $pick += $all[$n - 1] }
    }
  }
  foreach ($s in @($pick | Where-Object { Update-Blocker $_ })) {
    Warn "$($s.name) cannot be updated by the toolkit: $(Update-Blocker $s)."
    Info '  To move it to the current version: in its admin, Backup > download the full backup; install a new site with this toolkit;'
    Info '  restore the backup there; check it; then connect the domain to the new site (menu: Connect a domain). The old site is not changed.'
  }
  $pick = @($pick | Where-Object { -not (Update-Blocker $_) })
  $pick = @($pick | Where-Object { -not $_.github -or (Confirm-GitHub $_) })
  $pick = @($pick | Where-Object { $_.installed -ne $latest -or (AskYes "$($_.name) already runs $latest. Reinstall anyway?" $false) })
  $pick = @($pick | Where-Object { -not (Is-Protected $_) -or (Confirm-ByName $_) })
  if (-not $pick.Count) { Ok 'Nothing to update.'; return }
  if (-not (AskYes ("Update " + (($pick | ForEach-Object { $_.name }) -join ', ') + " to $($latest)?") $false)) { Ok 'Nothing was changed.'; return }
  if (@($pick | Where-Object { $_.domain }).Count) { Ensure-Login -Domain | Out-Null }
  $results = @()
  foreach ($site in $pick) {
    Write-Host ''; Write-Host "  == $($site.name) ==" -ForegroundColor Cyan
    try { $results += [pscustomobject]@{ Site = $site.name; Result = (Update-One $site $bundle $latest) } }
    catch { $results += [pscustomobject]@{ Site = $site.name; Result = "Stopped: $($_.Exception.Message)" } }
  }
  Write-Host ''; Table $results
}

function Update-One($site, $bundle, $latest) {
  if (-not $site.dbName -or -not $site.bucket) { throw 'Its database or storage could not be identified; nothing was changed.' }
  Assert-Site $site $script:Who   # bound to its own account, database and bucket
  $backup = Backup-Site $site
  $adminBefore = Admin-Status $site.url
  # Sites from before the rate limits existed have no ids for them; new ones are made (the template needs both).
  foreach ($k in 'rl1', 'rl2') { if (-not $site.$k) { $site | Add-Member -NotePropertyName $k -NotePropertyValue (Get-Random -Minimum 100000 -Maximum 999999999) -Force } }
  if ($site.vars) {
    foreach ($p in @($site.vars.PSObject.Properties | Where-Object { Is-SecretName $_.Name })) {
      Warn "$($p.Name) is a plain-text variable, so anyone who can open this Worker in Cloudflare can read it. Make it a Secret: Workers & Pages > $($site.name) > Settings > Variables and Secrets (type: Secret)."
    }
  }
  # Point in time BEFORE any schema change, so a failed update can also put the database back (Time Travel).
  $before = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
  Info "Updating to $latest"
  $ok = $false
  try {
    Write-Config $bundle $site
    Deploy $bundle | Out-Null
    Save-Site $site
    $ok = (Wait-Healthy $site.url $latest 150) -and (Test-AdminPage $site.url $adminBefore)
  } catch { Warn ("The update failed: " + $_.Exception.Message) }
  if ($ok) { Ok "Healthy on $($latest): database, media storage and sign-in page answer."; return "Updated to $latest" }
  Warn 'The new version is not healthy. Rolling back automatically...'
  $rb = Wr @('rollback', '--name', $site.name, '-y', '-m', "EdgePress toolkit: automatic rollback after failed update to $latest")
  $msg = "Rolled back to the previous version (backup: $backup)"
  if (-not ($rb.ok -and (Wait-Healthy $site.url '' 90))) { $msg = "Rollback not confirmed: check Workers & Pages > $($site.name) > Deployments (backup: $backup)" }
  Warn $msg
  if (AskYes "Also put $($site.name)'s database back to how it was before the update? (Changes made in the last few minutes are lost.)" $true) {
    $r = Wr @('d1', 'time-travel', 'restore', $site.dbName, "--timestamp=$before") -Live
    if ($r.ok) { Ok 'Database restored to the moment before the update.' } else { Warn "Database restore did not complete. Your backup file: $backup" }
  }
  return $msg
}

# 4.1.1: the owner forgot the site's admin password. Proof of ownership is this Cloudflare sign-in: a one-time reset
# (30 minutes, single use) is opened as an encrypted Worker secret, the owner sets the new password in the browser,
# and the reset is closed again. Nothing else on the site changes.
function Set-ResetSecret($site, [string]$value) {
  $sf = Join-Path $Work 'reset-secret.json'
  WriteText $sf (@{ EDGEPRESS_OWNER_RESET = $value } | ConvertTo-Json)
  try { $r = Wr @('secret', 'bulk', $sf, '--name', $site.name) } finally { Remove-Item $sf -Force -ErrorAction SilentlyContinue }
  if (-not $r.ok) { Fail ("Cloudflare did not accept the change:`n" + $r.out) }
}
function Reset-OwnerPassword {
  Plan 4
  Step 'Preparing tools'; Get-Tools
  Step 'Signing in to Cloudflare'; $who = Ensure-Login; $script:Who = $who
  Step 'Choosing the site'
  $all = @(Discover-Sites $who | Where-Object { $_.account -and $_.accountName })
  if ($all.Count -eq 0) { Fail 'No EdgePress sites were found in your Cloudflare account.' }
  $all = @(Pick-AccountSites $all)
  $n = 1
  if ($all.Count -gt 1) { $n = AskChoice 'Which site?' ($all | ForEach-Object { "$($_.name)  ($($_.url))" }) 0 }
  $site = $all[$n - 1]
  $h = Get-Health $site.url
  if (-not $h) { Fail "$($site.url) does not answer, so no reset was opened. Nothing was changed." }
  if ((Version-Key $h.version) -lt (Version-Key '4.1.1-rc.1')) { Fail "$($site.name) runs EdgePress $($h.version); the password reset needs 4.1.1 or later. Update it first (menu: Update a site); the update keeps its content and its current password. Nothing was changed." }
  if (-not (AskYes "Open a one-time owner password reset for $($site.name) ($($site.url))?" $false)) { Ok 'Nothing was changed.'; return }
  Step 'Opening a one-time reset (30 minutes, works once)'
  $env:CLOUDFLARE_ACCOUNT_ID = $site.account
  $token = NewSecret
  $hash = (([Security.Cryptography.SHA256]::Create().ComputeHash([Text.Encoding]::UTF8.GetBytes($token)) | ForEach-Object { $_.ToString('x2') }) -join '')
  $exp = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds() + 1800
  $opened = $false
  try {
    Set-ResetSecret $site "$exp.$hash"; $opened = $true
    $ready = $false
    for ($i = 0; $i -lt 24 -and -not $ready; $i++) { try { $ready = ((Invoke-RestMethod "$($site.url)/api/admin/owner-reset" -TimeoutSec 15).open -eq $true) } catch {}; if (-not $ready) { Start-Sleep -Seconds 5 } }
    if (-not $ready) { Fail 'The site did not confirm the reset within two minutes.' }
    $link = "$($site.url)/en/admin/reset#token=$token"
    Start-Process $link
    Ok 'A page opened in your browser: choose the new owner password there (12 or more characters). It also shows the username.'
    Info "If no page opened, open this link (it works once): $link"
    $null = Read-Host '  Press Enter here when the password is changed (or to cancel)'
  } finally {
    if ($opened) {
      try { Set-ResetSecret $site 'closed'; Ok 'Reset closed. Sign in with the new password; every earlier session was signed out.' }
      catch { Warn "The reset could not be closed now. It closes by itself within 30 minutes; to close it at once, delete EDGEPRESS_OWNER_RESET in Workers & Pages > $($site.name) > Settings > Variables and Secrets." }
    }
  }
}

function Backup-Restore {
  $n = AskChoice 'What would you like to do?' @('Back up the database to this computer', 'Full backup: database AND every uploaded file, to this computer', 'Restore the database to an earlier point in time (Cloudflare Time Travel)', 'Restore uploaded files from a full backup on this computer') 1
  $site = Pick-Site
  Plan 3
  Step 'Preparing tools'; Get-Tools
  Step 'Signing in to Cloudflare'; $who = Ensure-Login
  Assert-Site $site $who
  if ($n -eq 1) { Step 'Backing up'; Backup-Site $site | Out-Null; Info 'The site also keeps its own daily encrypted backups in R2.'; return }
  if ($n -eq 2) {
    Step 'Backing up database and files'
    $sql = Backup-Site $site
    $dir = $sql -replace '\.sql$', '-media'
    $count = Save-Media $site.bucket $dir $who
    Ok "Full backup: $sql and $count file(s) in $dir"
    Info 'To rebuild the site elsewhere: install EdgePress, restore the database file with wrangler d1 execute --file, then choose "Restore uploaded files" here.'
    return
  }
  if ($n -eq 4) {
    Step 'Restoring uploaded files'
    $dirs = @(Get-ChildItem $Backups -Directory -Filter '*-media' -ErrorAction SilentlyContinue | Sort-Object Name -Descending)
    if (-not $dirs.Count) { Fail "No file backups in $Backups. Make a full backup first." }
    $k = AskChoice 'Which backup?' ($dirs | ForEach-Object { $_.Name }) 1
    if (-not (AskYes "Upload every file from $($dirs[$k - 1].Name) into $($site.bucket)? Files with the same name are replaced." $false)) { return }
    $c = Restore-Media $site.bucket $dirs[$k - 1].FullName $who
    Ok "Restored $c file(s) into $($site.bucket)"
    return
  }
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
  Warn "This deletes the site $($site.name) and its database from Cloudflare (it also works if the Worker was already deleted in the dashboard). A database backup is saved first."
  if ((Ask 'Type the site name to confirm') -ne $site.name) { Say '  Cancelled.'; return }
  Plan 4
  Step 'Preparing tools'; Get-Tools
  Step 'Signing in to Cloudflare'; $who = Ensure-Login -Domain:([bool]$site.domain); Assert-Site $site $who
  # Only a database that Cloudflare confirms does not exist may skip the backup; any other failure stops here.
  Step 'Backing up'
  $dbExists = Test-Database $site.dbName
  if ($dbExists) { Backup-Site $site | Out-Null } else { Info "Database $($site.dbName) does not exist any more: nothing to back up." }
  Step 'Removing'
  if ($site.domain) { Info "The address $($site.domain) is detached from this site. Other DNS records and email are not touched." }
  $d = Wr @('delete', '--name', $site.name, '--force')
  if ($d.ok) { Ok 'Worker deleted' }
  elseif ($d.out -match '10007|not found|does not exist|could not be found') { Info 'The Worker was already deleted.' }
  else { Fail ("The Worker could not be deleted, so nothing else was removed:`n" + $d.out) }
  if ($dbExists) {
    $db = Wr @('d1', 'delete', $site.dbName, '-y')
    if (-not $db.ok) { Fail ("The database could not be deleted (the site record on this computer is kept):`n" + $db.out) }
    Ok 'Database deleted'
  }
  if (AskYes "Also delete all uploaded files and the storage bucket '$($site.bucket)'? (permanent)" $false) {
    Empty-Bucket $site.bucket $null
    $b = Wr @('r2', 'bucket', 'delete', $site.bucket); if ($b.ok) { Ok 'Storage bucket deleted' } else { Warn 'The bucket was not deleted (it may still contain files); see the Cloudflare dashboard.' }
  } else { Info "Uploaded files remain in the R2 bucket $($site.bucket)." }
  Remove-Item (Join-Path $Sites ($site.name + '.json')) -Force
}

# ---------- staging copy ----------
# A private rehearsal site next to a live one: same version, a copy of the uploaded files, hidden from search
# engines, and it never sends email, takes payments or calls webhooks (EDGEPRESS_STAGING=1). The live site is
# only read, never changed. Content is copied with the site's own backup (it re-encrypts with the new keys).
function New-Staging {
  $prod = Pick-Site
  $name = "$($prod.name)-staging"
  if ($name.Length -gt 58) { Fail 'The site name is too long for a staging copy.' }
  Plan 4
  Step 'Preparing tools'; Get-Tools
  Step 'Signing in to Cloudflare'; $who = Ensure-Login
  Assert-Site $prod $who
  $vars = [ordered]@{}
  if ($prod.vars) { foreach ($p in $prod.vars.PSObject.Properties) { if ($p.Name -notmatch '^(LEAD_NOTIFY_TO|LEAD_NOTIFY_FROM)$') { $vars[$p.Name] = $p.Value } } }
  $vars['EDGEPRESS_STAGING'] = '1'
  $site = [pscustomobject]@{ name = $name; dbName = "$name-data"; dbId = ''; bucket = "$name-media"; rl1 = (Get-Random -Minimum 100000 -Maximum 999999999); rl2 = (Get-Random -Minimum 100000 -Maximum 999999999); domain = ''; url = ''; version = $(if ($prod.version) { $prod.version } else { 'latest' }); location = $prod.location; crons = $true; vars = [pscustomobject]$vars; installedWith = $ToolVersion; stagingOf = $prod.name }
  Write-Host ''; Write-Host '  Plan: a new, private staging site (the live site is only read)' -ForegroundColor Cyan
  Table @([pscustomobject]@{ Setting = 'Copy of'; Value = $prod.name }, [pscustomobject]@{ Setting = 'Staging site'; Value = $name }, [pscustomobject]@{ Setting = 'Database / files'; Value = "$($site.dbName) / $($site.bucket)" }, [pscustomobject]@{ Setting = 'Version'; Value = $site.version }, [pscustomobject]@{ Setting = 'Email, payments, webhooks'; Value = 'off' }, [pscustomobject]@{ Setting = 'Visitors'; Value = 'admin sign-in required' })
  if (-not (AskYes 'Create it?' $true)) { Say '  Cancelled. Nothing was created.' 'Yellow'; return }
  Step 'Copying uploaded files from the live site'
  $dir = Join-Path $Backups ("{0}-to-staging-{1}" -f $prod.name, (Get-Date -Format 'yyyyMMdd-HHmmss'))
  $count = Save-Media $prod.bucket $dir $who
  Ok "Saved $count file(s) from $($prod.bucket)"
  # The live site's own encrypted archives cannot be opened by the staging copy (different keys): leave them out.
  Remove-Item (Join-Path $dir 'backups') -Recurse -Force -ErrorAction SilentlyContinue
  Step 'Installing the staging site'
  Run-Install $site ([ordered]@{})
  $c = Restore-Media $site.bucket $dir $who
  Ok "Copied $c file(s) into $($site.bucket)"
  Write-Host ''
  Write-Host '  Last step, in the browser (copies pages, posts, settings and records):' -ForegroundColor Cyan
  Info "1. Live site admin > Administration > Backup > Download backup (the normal one: no passwords, keys or customer data)."
  Info "2. Staging admin (link above) > finish setup > Administration > Backup > Restore, choose that file."
  Info 'A backup with customer data restored here is made anonymous on the way in (names, emails, phones, messages).'
  Info 'Email, texts and payments: only Stripe test keys, and only the test addresses in EDGEPRESS_STAGING_EMAIL_TO / EDGEPRESS_STAGING_SMS_TO.'
  Info 'The staging site asks visitors to sign in: only your admin accounts can see it.'
  Info 'Remove the staging copy at any time with "Remove a site".'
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
  Scrub-Records
  $choice = AskChoice 'Choose' @('Easy install (recommended: one question, about 2 minutes)', 'Advanced install (domain, data location, version, email, backups, profiles, dry run)', 'Update a site (backup first, automatic rollback if anything fails)', 'Backup or restore', 'Diagnostics', 'Install from a saved profile', 'Connect a domain (safe: never replaces an existing website or email)', 'Remove a site (also cleans up one already deleted in Cloudflare)', 'Create a staging copy of a site (private test site, no emails or payments)', 'Reset a forgotten owner password (one-time link, needs the site''s Cloudflare account)') 1
  switch ($choice) {
    1 { Install-Site $false }
    2 { Install-Site $true }
    3 { Update-Site }
    4 { Backup-Restore }
    5 { Diagnose }
    6 { Install-FromProfile }
    7 { Connect-Domain }
    8 { Remove-Site }
    9 { New-Staging }
    10 { Reset-OwnerPassword }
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
