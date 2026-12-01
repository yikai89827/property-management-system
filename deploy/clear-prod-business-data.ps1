#Requires -Version 5.1
<#
.SYNOPSIS
  SSH to Aliyun and clear production business test data (keep accounts & fee config).

.USAGE
  powershell -ExecutionPolicy Bypass -File .\deploy\clear-prod-business-data.ps1
  powershell -ExecutionPolicy Bypass -File .\deploy\clear-prod-business-data.ps1 -WithProjects
#>
param(
  [switch]$KeepProjects,
  [switch]$KeepAudit
)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
. (Join-Path $PSScriptRoot 'publish.config.ps1')

$Pem = $PublishConfig.PemPath
$HostName = $PublishConfig.Host
$User = $PublishConfig.User
$RemoteDir = $PublishConfig.RemoteDir
$SshTarget = "${User}@${HostName}"
$SshOpts = @('-i', $Pem, '-o', 'StrictHostKeyChecking=accept-new', '-o', 'ConnectTimeout=15')

$localScript = Join-Path $Root 'apps\server\scripts\clear-business-data.cjs'
if (-not (Test-Path $Pem)) { throw "PEM not found: $Pem" }
if (-not (Test-Path $localScript)) { throw "Script not found: $localScript" }

Write-Host ''
Write-Host 'This will CLEAR online business data (projects / customers / charges / receipts).' -ForegroundColor Yellow
Write-Host 'Accounts, roles and company fee settings are KEPT.' -ForegroundColor Yellow
Write-Host ("Target: {0}:{1}" -f $SshTarget, $RemoteDir) -ForegroundColor Cyan
$confirm = Read-Host 'Type YES to continue'
if ($confirm -ne 'YES') {
  Write-Host 'Cancelled'
  exit 0
}

$extra = ''
if ($KeepProjects) { $extra += ' --keep-projects' }
if ($KeepAudit) { $extra += ' --keep-audit' }

Write-Host '==> Upload clear script' -ForegroundColor Green
& ssh @SshOpts $SshTarget "mkdir -p $RemoteDir/apps/server/scripts"
& scp @SshOpts $localScript "${SshTarget}:$RemoteDir/apps/server/scripts/clear-business-data.cjs"
if ($LASTEXITCODE -ne 0) { throw 'scp clear script failed' }

# Stop service to unlock DB, clear, then restart
$remoteLines = @(
  'set -euo pipefail'
  "cd '$RemoteDir'"
  'pm2 stop pms-server || true'
  "node apps/server/scripts/clear-business-data.cjs apps/server/data/pms.db --yes$extra"
  'pm2 start pms-server || pm2 restart pms-server'
  'pm2 save || true'
  'curl -s --connect-timeout 5 http://127.0.0.1:3000/api/v1/health || true'
)
$remote = ($remoteLines -join "`n") + "`n"

$tmp = Join-Path $env:TEMP 'pms-clear-remote.sh'
$utf8NoBom = New-Object System.Text.UTF8Encoding $false
[IO.File]::WriteAllText($tmp, $remote, $utf8NoBom)

Write-Host '==> Remote clear' -ForegroundColor Green
& scp @SshOpts $tmp "${SshTarget}:/tmp/pms-clear-remote.sh"
if ($LASTEXITCODE -ne 0) { throw 'scp remote sh failed' }

& ssh @SshOpts $SshTarget 'bash /tmp/pms-clear-remote.sh'
if ($LASTEXITCODE -ne 0) { throw 'remote clear failed' }

Write-Host 'Online business data cleared OK' -ForegroundColor Green
