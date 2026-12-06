# Runs parts of edgepress.ps1 for real (CI, pwsh): every function is loaded from the file without running its menu,
# then Cloudflare, the network and the keyboard are replaced by stand-ins. Covers the 4.1.1 fixes: one account at a
# time, no default choice, own-domain sites confirmed by name, final answer No by default, old sites (missing rate
# limits, custom admin address, Deploy-button sites, KV sites), no passwords saved on disk or in the log, and the
# owner password reset.
$ErrorActionPreference = 'Stop'
$file = Join-Path $PSScriptRoot '..' 'edgepress.ps1'
$errors = $null
$ast = [System.Management.Automation.Language.Parser]::ParseFile((Resolve-Path $file), [ref]$null, [ref]$errors)
if ($errors) { throw "edgepress.ps1 does not parse: $($errors[0].Message)" }
foreach ($f in $ast.FindAll({ param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] }, $false)) { Invoke-Expression $f.Extent.Text }

$script:Fails = 0
function Check($name, [bool]$cond) { if ($cond) { Write-Host "  ok   $name" } else { Write-Host "  FAIL $name" -ForegroundColor Red; $script:Fails++ } }

$root = Join-Path ([IO.Path]::GetTempPath()) ('ep-ps1-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
$Sites = Join-Path $root 'sites'; $Work = Join-Path $root 'work'; $Logs = Join-Path $root 'logs'
New-Item -ItemType Directory -Force -Path $Sites, $Work, $Logs | Out-Null
$Utf8 = New-Object System.Text.UTF8Encoding $false
$Repo = 'Mo-mac67/edgepress'; $ToolVersion = '4.1.1'
$script:Hide = @(); $script:Log = Join-Path $Logs 'test.log'

# ---- no passwords on disk or in the log ----
Check 'password-like names' ((Is-SecretName 'SUPERADMIN_PASSWORD') -and (Is-SecretName 'STRIPE_SECRET_KEY') -and (Is-SecretName 'API_KEY') -and (Is-SecretName 'GITHUB_TOKEN'))
Check 'ordinary names' (-not (Is-SecretName 'SITE_COLOR') -and -not (Is-SecretName 'EDGEPRESS_THEME') -and -not (Is-SecretName 'SITE_NAME'))
$s = [pscustomobject]@{ name = 'shop'; url = 'https://shop.example'; vars = [pscustomobject]@{ SUPERADMIN_PASSWORD = 'very-secret-master-pw'; SITE_COLOR = 'red' } }
Save-Site $s
$saved = Get-Content (Join-Path $Sites 'shop.json') -Raw
Check 'record keeps ordinary variables' ($saved -match 'SITE_COLOR')
Check 'record never holds the password' ($saved -notmatch 'very-secret-master-pw' -and $saved -notmatch 'SUPERADMIN_PASSWORD')
Check 'the site itself keeps it for the deploy' ($s.vars.SUPERADMIN_PASSWORD -eq 'very-secret-master-pw')
WriteText (Join-Path $Sites 'old.json') '{"name":"old","vars":{"ADMIN_PASSWORD":"left-by-an-old-toolkit","LANG":"fa"}}'
Scrub-Records
$old = Get-Content (Join-Path $Sites 'old.json') -Raw
Check 'old records are cleaned' ($old -notmatch 'left-by-an-old-toolkit' -and $old -match '"LANG"')
$bundle = Join-Path $root 'bundle'; New-Item -ItemType Directory -Force -Path $bundle | Out-Null
WriteText (Join-Path $bundle 'wrangler.template.jsonc') '{"name":"__NAME__","db":"__DB_NAME__/__DB_ID__","b":"__BUCKET__","w":__WORKERS_DEV__,__ROUTES__"rl":["__RL1__","__RL2__"],"vars":{"A":"1"__EXTRA_VARS__},"c":__CRONS__}'
Write-Config $bundle ([pscustomobject]@{ name = 'shop'; dbName = 'shop-data'; dbId = 'id1'; bucket = 'shop-media'; rl1 = 11; rl2 = 22; domain = ''; vars = $s.vars })
$cfg = Get-Content (Join-Path $bundle 'wrangler.jsonc') -Raw
Check 'deploy settings keep the variable' ($cfg -match 'very-secret-master-pw' -and $cfg -match '"rl":\["11","22"\]')
Log 'wrangler printed: env.SUPERADMIN_PASSWORD ("very-secret-master-pw")'
Check 'the log hides it' (-not ((Get-Content $script:Log -Raw) -match 'very-secret-master-pw'))

# ---- health after an update ----
function Admin-Status($url) { return $script:AdminNow }
$script:AdminNow = 200; Check 'sign-in page 200 is healthy' (Test-AdminPage 'u' 404)
$script:AdminNow = 404; Check 'own admin address: 404 before and after is healthy' (Test-AdminPage 'u' 404)
$script:AdminNow = 404; Check 'sign-in page gone after the update is not healthy' (-not (Test-AdminPage 'u' 200))
$script:AdminNow = 500; Check 'a server error is never healthy' (-not (Test-AdminPage 'u' 500))
$script:AdminNow = 0;   Check 'no answer is never healthy' (-not (Test-AdminPage 'u' 0))

# ---- which sites can be updated ----
Check 'KV site explained' ((Update-Blocker ([pscustomobject]@{ storage = 'kv'; dbName = ''; bucket = '' })) -match 'Workers KV')
Check 'site without D1 explained' ((Update-Blocker ([pscustomobject]@{ storage = 'd1'; dbName = ''; bucket = 'b' })) -match 'D1')
Check 'normal site can be updated' ((Update-Blocker ([pscustomobject]@{ storage = 'd1'; dbName = 'd'; bucket = 'b' })) -eq '')

# ---- Update a site, with every outside call replaced ----
$script:Answers = New-Object System.Collections.Queue
$script:YesAnswers = New-Object System.Collections.Queue
$script:Updated = @()
$script:Choices = @()
function Get-Tools {}
function Ensure-Login([switch]$Domain) { return [pscustomobject]@{ accounts = @() } }
function Get-Bundle($v) { return $bundle }
function Get-Prerelease($v) { return $null }
function Get-Health($url) { if ($url -match 'old') { return [pscustomobject]@{ ok = $true; version = '3.2.0' } }; return [pscustomobject]@{ ok = $true; version = '4.1.0' } }
function Table($rows) {}
function Ask($q, $d = '') { if ($script:Answers.Count) { return [string]$script:Answers.Dequeue() }; return $d }
function AskYes($q, [bool]$d = $true) { if ($script:YesAnswers.Count) { return [bool]$script:YesAnswers.Dequeue() }; return $d }
function AskChoice($q, [string[]]$o, [int]$d = 1) { $script:Choices += , @($q, $o, $d); return [int]$script:Answers.Dequeue() }
function Update-One($site, $b, $l) { $script:Updated += $site.name; return 'Updated' }
WriteText (Join-Path $bundle 'VERSION') '4.1.1'
function Discover-Sites($who) {
  return @(
    [pscustomobject]@{ name = 'alpha-live'; account = 'A'; accountName = 'Customer A'; url = 'https://alpha.example'; domain = 'alpha.example'; dbName = 'a-data'; bucket = 'a-media'; storage = 'd1' },
    [pscustomobject]@{ name = 'alpha-test'; account = 'A'; accountName = 'Customer A'; url = 'https://alpha-test.x.workers.dev'; dbName = 't-data'; bucket = 't-media'; storage = 'd1' },
    [pscustomobject]@{ name = 'alpha-old'; account = 'A'; accountName = 'Customer A'; url = 'https://old.x.workers.dev'; storage = 'kv' },
    [pscustomobject]@{ name = 'alpha-button'; account = 'A'; accountName = 'Customer A'; url = 'https://button.x.workers.dev'; dbName = 'edgepress-data'; bucket = 'edgepress-media'; storage = 'd1'; github = $true },
    [pscustomobject]@{ name = 'shadan'; account = 'B'; accountName = 'Mo'; url = 'https://shadan.example'; domain = 'shadan.example'; dbName = 's-data'; bucket = 's-media'; storage = 'd1' })
}
function Run-Update([object[]]$answers, [object[]]$yes) {
  $script:Answers.Clear(); foreach ($a in $answers) { $script:Answers.Enqueue($a) }
  $script:YesAnswers.Clear(); foreach ($y in $yes) { $script:YesAnswers.Enqueue($y) }
  $script:Updated = @(); $script:Choices = @()
  Update-Site
  return , $script:Updated
}
# Account first, with no default; "all" leaves out own-domain sites, the KV site and needs a final yes.
$u = Run-Update @(1, 'all') @($true, $true)
Check 'the account is asked with no default' ($script:Choices.Count -eq 1 -and $script:Choices[0][2] -eq 0 -and $script:Choices[0][1][0] -match 'Customer A')
Check '"all" updates only workers.dev sites of that account (button site after its own yes)' (($u -join ',') -eq 'alpha-test,alpha-button')
Check 'another account''s site is never touched' ($u -notcontains 'shadan')
# The final question defaults to No.
$u = Run-Update @(1, 'all') @($true)
Check 'final question defaults to No' ($u.Count -eq 0)
# Enter at the site question changes nothing.
$u = Run-Update @(1, '') @()
Check 'Enter changes nothing' ($u.Count -eq 0)
# An own-domain site needs its exact name typed.
$u = Run-Update @(1, '1', 'alpha') @($true)
Check 'wrong name skips the live site' ($u.Count -eq 0)
$u = Run-Update @(1, '1', 'alpha-live') @($true)
Check 'typed name updates the live site' (($u -join ',') -eq 'alpha-live')
# A KV site is explained and never updated; a repeated number counts once.
$u = Run-Update @(1, '3,2,2') @($true)
Check 'KV site skipped, number counted once' (($u -join ',') -eq 'alpha-test')

# ---- Reset a forgotten owner password ----
$script:Secrets = @(); $script:Opened = $null; $script:Ready = $true
function Wr([string[]]$wargs, $dir = $Work, [switch]$Live) {
  if ($wargs[0] -eq 'secret' -and $wargs[1] -eq 'bulk') { $script:Secrets += , @((Get-Content $wargs[2] -Raw | ConvertFrom-Json).EDGEPRESS_OWNER_RESET, $wargs[4], $env:CLOUDFLARE_ACCOUNT_ID, (Test-Path $wargs[2])) }
  return @{ ok = $true; out = '' }
}
function Invoke-RestMethod { return [pscustomobject]@{ open = $script:Ready } }
function Start-Process($link) { $script:Opened = $link }
function Read-Host($p) { return '' }
function Get-Health($url) { if ($url -match 'alpha-test') { return [pscustomobject]@{ ok = $true; version = '4.0.0' } }; return [pscustomobject]@{ ok = $true; version = '4.1.1' } }
$script:Answers.Clear(); foreach ($a in @(1, 1)) { $script:Answers.Enqueue($a) }
$script:YesAnswers.Clear(); $script:YesAnswers.Enqueue($true)
Reset-OwnerPassword
Check 'reset opened then closed on the chosen site' ($script:Secrets.Count -eq 2 -and $script:Secrets[0][1] -eq 'alpha-live' -and $script:Secrets[0][2] -eq 'A' -and $script:Secrets[1][0] -eq 'closed')
$m = [regex]::Match([string]$script:Secrets[0][0], '^(\d+)\.([0-9a-f]{64})$')
$tok = [regex]::Match([string]$script:Opened, '#token=([0-9a-f]+)$').Groups[1].Value
$want = (([Security.Cryptography.SHA256]::Create().ComputeHash([Text.Encoding]::UTF8.GetBytes($tok)) | ForEach-Object { $_.ToString('x2') }) -join '')
Check 'only the hash of the link''s token is stored' ($m.Success -and $tok.Length -eq 64 -and $m.Groups[2].Value -eq $want)
$left = [long]$m.Groups[1].Value - [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
Check 'it expires in 30 minutes' ($left -gt 1700 -and $left -le 1800)
Check 'the link opens the reset page' ($script:Opened -like 'https://alpha.example/en/admin/reset#token=*')
Check 'the temporary secrets file is removed' (-not (Test-Path (Join-Path $Work 'reset-secret.json')))
Check 'no token in the log' (-not ((Get-Content $script:Log -Raw) -match $tok))
# A site older than 4.1.1: nothing is changed.
$script:Secrets = @()
$script:Answers.Clear(); foreach ($a in @(1, 2)) { $script:Answers.Enqueue($a) }
$threw = $false; try { Reset-OwnerPassword } catch { $threw = $_.Exception.Message -match '4\.1\.1' }
Check 'an older site is told to update first, nothing changed' ($threw -and $script:Secrets.Count -eq 0)
# The site never confirms: the reset is still closed.
$script:Secrets = @(); $script:Ready = $false
function Start-Sleep { }
$script:Answers.Clear(); foreach ($a in @(1, 1)) { $script:Answers.Enqueue($a) }
$script:YesAnswers.Clear(); $script:YesAnswers.Enqueue($true)
try { Reset-OwnerPassword } catch {}
Check 'a reset that never got ready is closed again' ($script:Secrets.Count -eq 2 -and $script:Secrets[1][0] -eq 'closed')

Remove-Item $root -Recurse -Force -ErrorAction SilentlyContinue
if ($script:Fails) { Write-Host "$($script:Fails) toolkit check(s) failed" -ForegroundColor Red; exit 1 }
Write-Host 'All toolkit checks passed'
