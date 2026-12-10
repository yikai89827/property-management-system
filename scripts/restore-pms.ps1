#Requires -Version 5.1
<#
.SYNOPSIS
  从备份还原物业管理系统数据库（及可选 .env）。

.USAGE
  # 从备份目录还原
  powershell -ExecutionPolicy Bypass -File .\scripts\restore-pms.ps1 -BackupPath .\backup\pms-20261210-103000

  # 从 zip 还原
  powershell -ExecutionPolicy Bypass -File .\scripts\restore-pms.ps1 -BackupPath .\backup\pms-20261210-103000.zip

  # 只还原库、不覆盖 .env
  powershell -ExecutionPolicy Bypass -File .\scripts\restore-pms.ps1 -BackupPath .\backup\pms-xxx.zip -SkipEnv

.NOTES
  还原前请先停止正在运行的后端（否则 SQLite 可能被占用）。
  会先把当前库备份到 backup/pre-restore-*/ 再覆盖。
#>
param(
  [Parameter(Mandatory = $true)]
  [string]$BackupPath,
  [switch]$SkipEnv,
  [string]$DbPath = '',
  [string]$EnvPath = '',
  [switch]$Yes
)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot

if (-not $DbPath) { $DbPath = Join-Path $Root 'apps\server\data\pms.db' }
if (-not $EnvPath) { $EnvPath = Join-Path $Root 'apps\server\.env' }

$BackupPath = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($BackupPath)
if (-not (Test-Path $BackupPath)) {
  throw "备份不存在: $BackupPath"
}

$workDir = $null
$tempExtract = $null
$singleDb = $null

if ((Get-Item $BackupPath).PSIsContainer) {
  $workDir = $BackupPath
} elseif ($BackupPath -like '*.zip') {
  $tempExtract = Join-Path $env:TEMP ("pms-restore-" + [guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Force -Path $tempExtract | Out-Null
  Expand-Archive -Path $BackupPath -DestinationPath $tempExtract -Force
  $workDir = $tempExtract
  # zip 可能多包一层目录
  $nested = Get-ChildItem $tempExtract -Directory | Select-Object -First 1
  if (-not (Test-Path (Join-Path $workDir 'pms.db')) -and $nested -and (Test-Path (Join-Path $nested.FullName 'pms.db'))) {
    $workDir = $nested.FullName
  }
} elseif ($BackupPath -like '*.db') {
  $workDir = Split-Path -Parent $BackupPath
  $singleDb = $BackupPath
} else {
  throw 'BackupPath 须为备份目录、zip 或 .db 文件'
}

$srcDb = if ($null -ne $singleDb) { $singleDb } else { Join-Path $workDir 'pms.db' }
$srcEnv = Join-Path $workDir '.env'

if (-not (Test-Path $srcDb)) {
  throw "备份中找不到 pms.db: $srcDb"
}

Write-Host ''
Write-Host '即将还原：' -ForegroundColor Yellow
Write-Host "  源库: $srcDb"
Write-Host "  目标: $DbPath"
if (-not $SkipEnv -and (Test-Path $srcEnv)) {
  Write-Host "  .env: $srcEnv -> $EnvPath" -ForegroundColor Yellow
} else {
  Write-Host '  .env: 不覆盖'
}
Write-Host '请先确认后端已停止，否则可能还原失败或数据不一致。' -ForegroundColor Yellow

if (-not $Yes) {
  $confirm = Read-Host '输入 YES 继续'
  if ($confirm -ne 'YES') {
    Write-Host '已取消'
    exit 0
  }
}

# 还原前再做一次现场备份
$preDir = Join-Path $Root ("backup\pre-restore-" + (Get-Date -Format 'yyyyMMdd-HHmmss'))
New-Item -ItemType Directory -Force -Path $preDir | Out-Null
if (Test-Path $DbPath) {
  Copy-Item -Force $DbPath (Join-Path $preDir 'pms.db')
  Write-Host "==> 当前库已暂存: $preDir\pms.db" -ForegroundColor Cyan
}
if (Test-Path $EnvPath) {
  Copy-Item -Force $EnvPath (Join-Path $preDir '.env')
}

$dbDir = Split-Path -Parent $DbPath
New-Item -ItemType Directory -Force -Path $dbDir | Out-Null

# 去掉 WAL，避免旧日志盖掉还原后的库
foreach ($suffix in @('-wal', '-shm')) {
  $side = "$DbPath$suffix"
  if (Test-Path $side) {
    Remove-Item -Force $side
    Write-Host "已删除 $side" -ForegroundColor DarkGray
  }
}

Copy-Item -Force $srcDb $DbPath
Write-Host "==> 已还原数据库 -> $DbPath" -ForegroundColor Green

if (-not $SkipEnv -and (Test-Path $srcEnv)) {
  Copy-Item -Force $srcEnv $EnvPath
  Write-Host "==> 已还原 .env -> $EnvPath" -ForegroundColor Green
}

if ($tempExtract) {
  Remove-Item -Recurse -Force $tempExtract -ErrorAction SilentlyContinue
}

Write-Host ''
Write-Host '还原完成。请重新启动后端服务。' -ForegroundColor Green
Write-Host "若还原异常，可从暂存恢复: $preDir" -ForegroundColor DarkGray
