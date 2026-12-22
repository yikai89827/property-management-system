#Requires -Version 5.1
$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
$configFile = Join-Path $PSScriptRoot 'publish.config.ps1'
. $configFile

$Pem = $PublishConfig.PemPath
$HostName = $PublishConfig.Host
$User = $PublishConfig.User
$PublicUrl = $PublishConfig.PublicUrl
$SshTarget = "${User}@${HostName}"
$SshOpts = @('-i', $Pem, '-o', 'StrictHostKeyChecking=accept-new', '-o', 'ConnectTimeout=15')

if (-not (Test-Path $Pem)) { throw "Missing PEM: $Pem" }

$stage = Join-Path $env:TEMP 'pms-license-stage'
$tgz = Join-Path $env:TEMP 'pms-license.tgz'
if (Test-Path $stage) { Remove-Item $stage -Recurse -Force }
New-Item -ItemType Directory -Path $stage | Out-Null
Copy-Item (Join-Path $Root 'apps\license-server\server.mjs') $stage
Copy-Item (Join-Path $Root 'apps\license-server\package.json') $stage
Copy-Item (Join-Path $Root 'apps\license-server\public') (Join-Path $stage 'public') -Recurse
Copy-Item (Join-Path $Root 'deploy\nginx-pms.conf') (Join-Path $stage 'nginx-pms.conf')
$privateKey = Join-Path $Root 'apps\license-server\data\license-private.pem'
if (-not (Test-Path $privateKey)) { throw "Missing license private key: $privateKey" }
New-Item -ItemType Directory -Path (Join-Path $stage 'data') | Out-Null
Copy-Item $privateKey (Join-Path $stage 'data\license-private.pem')

if (Test-Path $tgz) { Remove-Item $tgz -Force }
Push-Location $stage
try { tar -czf $tgz * } finally { Pop-Location }

Write-Host '==> Uploading license server' -ForegroundColor Green
& scp @SshOpts $tgz "${SshTarget}:/tmp/pms-license.tgz"
if ($LASTEXITCODE -ne 0) { throw 'scp failed' }

$remoteSh = Join-Path $env:TEMP 'pms-license-release.sh'
$utf8 = New-Object System.Text.UTF8Encoding $false
$body = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'remote-license-release.sh'), $utf8)
$body = $body -replace "`r`n", "`n" -replace "`r", "`n"
[IO.File]::WriteAllText($remoteSh, $body, $utf8)
& scp @SshOpts $remoteSh "${SshTarget}:/tmp/pms-license-release.sh"
& ssh @SshOpts $SshTarget 'sed -i "s/\r$//" /tmp/pms-license-release.sh && bash /tmp/pms-license-release.sh'
if ($LASTEXITCODE -ne 0) { throw 'remote license release failed' }

$pwdFile = Join-Path $PSScriptRoot 'license-admin.txt'
$remotePwd = & ssh @SshOpts $SshTarget 'cat /tmp/pms-license-admin-password.txt 2>/dev/null || true'
if ($remotePwd) {
  Set-Content -Path $pwdFile -Value $remotePwd.Trim() -Encoding utf8
  Write-Host ("管理密码已写入 {0}" -f $pwdFile) -ForegroundColor Yellow
}

Write-Host ''
Write-Host ("License 管理页: http://{0}/license/" -f $HostName) -ForegroundColor Green
Write-Host '客户机启动后把设备标识发过来，在管理页生成 License；客户在系统配置中保存。' -ForegroundColor Yellow
