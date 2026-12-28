#Requires -Version 5.1
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$AppServer = Join-Path $Root 'app\server'
$RuntimeNode = Join-Path $Root 'runtime\node'
$DataDir = Join-Path $AppServer 'data'
$EnvFile = Join-Path $AppServer '.env'
$NodeVer = 'v20.18.1'

function Write-Step($msg) { Write-Host "==> $msg" -ForegroundColor Cyan }

function Get-NodeExe {
  $portable = Join-Path $RuntimeNode 'node.exe'
  if (Test-Path $portable) { return $portable }
  $cmd = Get-Command node -ErrorAction SilentlyContinue
  if ($cmd) {
    $ver = & $cmd.Source -v
    if ($ver -match '^v(\d+)' -and [int]$Matches[1] -ge 20) { return $cmd.Source }
  }
  return $null
}

function Install-PortableNode {
  Write-Step "下载 Node.js $NodeVer 便携版"
  $zip = Join-Path $env:TEMP "node-$NodeVer-win-x64.zip"
  $url = "https://nodejs.org/dist/$NodeVer/node-$NodeVer-win-x64.zip"
  Invoke-WebRequest -Uri $url -OutFile $zip -UseBasicParsing
  $extract = Join-Path $env:TEMP "node-$NodeVer-extract"
  if (Test-Path $extract) { Remove-Item $extract -Recurse -Force }
  New-Item -ItemType Directory -Path $extract | Out-Null
  tar -xf $zip -C $extract
  $inner = Get-ChildItem $extract | Select-Object -First 1
  if (Test-Path $RuntimeNode) { Remove-Item $RuntimeNode -Recurse -Force }
  New-Item -ItemType Directory -Path (Split-Path $RuntimeNode) -Force | Out-Null
  Move-Item $inner.FullName $RuntimeNode
  Remove-Item $zip -Force -ErrorAction SilentlyContinue
  Remove-Item $extract -Recurse -Force -ErrorAction SilentlyContinue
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

Write-Step '检查 / 安装 Node.js'
$node = Get-NodeExe
if (-not $node) {
  Install-PortableNode
  $node = Get-NodeExe
}
if (-not $node) { throw 'Node.js 安装失败，请先安装 Node.js 20 或以上' }
Write-Host ("  node = {0} ({1})" -f $node, (& $node -v))

Write-Step '安装后端运行依赖'
$npmCmd = Join-Path (Split-Path $node) 'npm.cmd'
if (-not (Test-Path $npmCmd)) { $npmCmd = 'npm' }
$depsOk = $false
if (Test-Path (Join-Path $AppServer 'node_modules')) {
  Push-Location $AppServer
  try {
    & $node -e "require('better-sqlite3'); require('@pms/shared')" 2>$null
    $depsOk = ($LASTEXITCODE -eq 0)
  } catch {
    $depsOk = $false
  } finally {
    Pop-Location
  }
}
if ($depsOk) {
  Write-Host '  已存在可用依赖，跳过安装'
} else {
  $mod = Join-Path $AppServer 'node_modules'
  if (Test-Path $mod) {
    Write-Host '  当前依赖与本机不匹配，重新安装'
    Remove-Item $mod -Recurse -Force
  }
  Push-Location $AppServer
  try {
    & $npmCmd install --omit=dev --no-fund --no-audit
    if ($LASTEXITCODE -ne 0) { throw "npm install 失败，exit=$LASTEXITCODE" }
  } finally {
    Pop-Location
  }
}

Write-Step '准备数据目录与环境配置'
New-Item -ItemType Directory -Path $DataDir -Force | Out-Null
New-Item -ItemType Directory -Path (Join-Path $Root 'logs') -Force | Out-Null
New-Item -ItemType Directory -Path (Join-Path $Root 'backup') -Force | Out-Null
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
& (Join-Path $Root 'start.ps1')

Write-Host ''
Write-Host '部署完成。请登录管理端，在「系统配置」填写 License。' -ForegroundColor Green
Write-Host '初始账号：admin / admin123' -ForegroundColor Yellow
Write-Host ''
