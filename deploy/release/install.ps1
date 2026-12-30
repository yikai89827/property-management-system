#Requires -Version 5.1
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$AppServer = Join-Path $Root 'app\server'
$DataDir = Join-Path $AppServer 'data'
$EnvFile = Join-Path $AppServer '.env'

function Write-Step($msg) { Write-Host "==> $msg" -ForegroundColor Cyan }

function Get-NodeExe {
  $candidates = @(
    (Join-Path $env:ProgramFiles 'nodejs\node.exe'),
    (Join-Path ${env:ProgramFiles(x86)} 'nodejs\node.exe')
  )
  $cmd = Get-Command node -ErrorAction SilentlyContinue
  if ($cmd) { $candidates = @($cmd.Source) + $candidates }
  foreach ($exe in $candidates) {
    if (-not $exe -or -not (Test-Path $exe)) { continue }
    $ver = & $exe -v
    if ($ver -match '^v22\.') { return $exe }
  }
  return $null
}

function New-Hex([int]$bytes) {
  $buf = New-Object byte[] $bytes
  [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($buf)
  return ([BitConverter]::ToString($buf) -replace '-', '').ToLowerInvariant()
}

function Get-LanIp {
  try {
    $ip = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction Stop |
      Where-Object { $_.IPAddress -notlike '127.*' -and $_.PrefixOrigin -ne 'WellKnown' } |
      Select-Object -ExpandProperty IPAddress -First 1
    if ($ip) { return $ip }
  } catch {}
  return '127.0.0.1'
}

Write-Host ''
Write-Host '========================================' -ForegroundColor Cyan
Write-Host '  物业管理系统 一键部署' -ForegroundColor Cyan
Write-Host '========================================' -ForegroundColor Cyan

Write-Step '检查 Node.js'
$node = Get-NodeExe
if (-not $node) {
  throw '请先安装 Node.js 22 的 Windows x64 安装版，并勾选 Add to PATH。下载：https://nodejs.org/ 安装后重新打开窗口再运行本脚本。'
}
Write-Host ("  node = {0} ({1})" -f $node, (& $node -v))

Write-Step '安装后端运行依赖'
$npmCmd = Join-Path (Split-Path $node) 'npm.cmd'
if (-not (Test-Path $npmCmd)) { $npmCmd = 'npm' }
$depsOk = $false
if (Test-Path (Join-Path $AppServer 'node_modules')) {
  Push-Location $AppServer
  try {
    $probe = & $node -e "try{require('better-sqlite3');require('@pms/shared');process.stdout.write('ok')}catch(e){process.stderr.write(String(e&&e.message||e));process.exit(1)}"
    $depsOk = ($probe -eq 'ok')
  } catch {
    $depsOk = $false
  } finally {
    Pop-Location
  }
}
if ($depsOk) {
  Write-Host '  已存在可用依赖，跳过安装'
} else {
  throw '后端依赖无法加载。请使用完整部署包，不要删除 app\server\node_modules，也不要在客户机执行 npm install。客户机只需安装 Node.js 22，无需 Python。'
}

Write-Step '准备数据目录与环境配置'
New-Item -ItemType Directory -Path $DataDir -Force | Out-Null
New-Item -ItemType Directory -Path (Join-Path $Root 'logs') -Force | Out-Null
New-Item -ItemType Directory -Path (Join-Path $Root 'backup') -Force | Out-Null
$dbPath = Join-Path $DataDir 'pms.db'
$backupRoot = Join-Path $Root 'backup'
$hasBackup = @(Get-ChildItem -Path $backupRoot -Filter 'pms-*' -ErrorAction SilentlyContinue).Count -gt 0
if ($hasBackup -and -not (Test-Path $dbPath)) {
  throw '检测到历史备份，但业务库 app\server\data\pms.db 不存在。这不是新装，请先运行 还原.bat，不要重新一键部署，以免生成空库。'
}
if (-not (Test-Path $EnvFile)) {
  $lan = Get-LanIp
  $envBody = @"
PORT=3000
HOST=127.0.0.1
DATABASE_PATH=./data/pms.db
BACKUP_DIR=$($Root -replace '\\','/')/backup
DB_AUTO_SYNC=true
ENCRYPTION_KEY=$(New-Hex 32)
BLIND_INDEX_KEY=$(New-Hex 32)
JWT_ACCESS_SECRET=$(New-Hex 24)
JWT_REFRESH_SECRET=$(New-Hex 24)
JWT_OWNER_TTL=7200
DEFAULT_COMPANY_NAME=株洲卓信物业管理有限责任公司
RECEIPT_NO_PREFIX=PM
H5_BASE_URL=http://${lan}:8080/h5
LICENSE_ENFORCE=true
LICENSE_SERVER_URL=http://8.163.8.22/license
VACANT_DISCOUNT_POLICY=BY_YEAR
"@
  $utf8 = New-Object System.Text.UTF8Encoding $false
  [IO.File]::WriteAllText($EnvFile, $envBody.Replace("`r`n", "`n"), $utf8)
  Write-Host "  已生成 $EnvFile"
} else {
  Write-Host '  保留已有 .env'
}

Write-Step '放行防火墙端口 80 / 8080'
foreach ($port in 80, 8080) {
  $rule = "PMS-HTTP-$port"
  if (-not (Get-NetFirewallRule -DisplayName $rule -ErrorAction SilentlyContinue)) {
    try {
      New-NetFirewallRule -DisplayName $rule -Direction Inbound -Protocol TCP -LocalPort $port -Action Allow | Out-Null
    } catch {
      Write-Host "  未能自动放行 $port 端口，若其他电脑无法访问请手动放行" -ForegroundColor Yellow
    }
  }
}

Write-Step '启动服务'
Remove-Item (Join-Path $Root 'run\manual-stop.flag') -Force -ErrorAction SilentlyContinue
if (-not (Test-Path $dbPath)) { $env:PMS_ALLOW_NEW_DB = '1' }
& (Join-Path $Root 'start.ps1')

Write-Host ''
Write-Host '部署完成。请登录管理端，在「系统配置」填写 License。' -ForegroundColor Green
Write-Host '初始账号：admin / admin123' -ForegroundColor Yellow
Write-Host ''
