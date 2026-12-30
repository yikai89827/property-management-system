#Requires -Version 5.1
<#
.SYNOPSIS
  在原部署目录应用更新包：保留 data（含授权文件）、.env 和已有 node_modules。
#>
$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$AppServer = Join-Path $Root 'app\server'
$DataDir = Join-Path $AppServer 'data'
$EnvFile = Join-Path $AppServer '.env'
$NodeModules = Join-Path $AppServer 'node_modules'
$LicenseFile = Join-Path $DataDir 'license.lic'
$PreserveDir = Join-Path $Root 'run\update-preserve'

function Write-Step($msg) { Write-Host "==> $msg" -ForegroundColor Cyan }

function Find-UpdateZip {
  $candidates = @(
    (Join-Path $Root 'pms-update.zip'),
    (Join-Path (Split-Path -Parent $Root) 'pms-update.zip')
  )
  foreach ($path in $candidates) {
    if ($path -and (Test-Path $path)) { return $path }
  }
  $latest = Get-ChildItem -Path $Root -Filter 'pms-update*.zip' -File -ErrorAction SilentlyContinue |
    Sort-Object LastWriteTime -Descending |
    Select-Object -First 1
  if ($latest) { return $latest.FullName }
  return $null
}

function Save-Preserve {
  if (Test-Path $PreserveDir) { Remove-Item $PreserveDir -Recurse -Force }
  New-Item -ItemType Directory -Path $PreserveDir -Force | Out-Null
  if (Test-Path $DataDir) {
    Copy-Item $DataDir (Join-Path $PreserveDir 'data') -Recurse -Force
  }
  if (Test-Path $EnvFile) {
    Copy-Item $EnvFile (Join-Path $PreserveDir '.env') -Force
  }
  if (Test-Path $LicenseFile) {
    Copy-Item $LicenseFile (Join-Path $PreserveDir 'license.lic') -Force
  }
}

function Restore-Preserve {
  New-Item -ItemType Directory -Path $DataDir -Force | Out-Null
  $preservedData = Join-Path $PreserveDir 'data'
  if (Test-Path $preservedData) {
    Copy-Item (Join-Path $preservedData '*') $DataDir -Recurse -Force
  }
  $preservedEnv = Join-Path $PreserveDir '.env'
  if (Test-Path $preservedEnv) {
    Copy-Item $preservedEnv $EnvFile -Force
  }
  $preservedLicense = Join-Path $PreserveDir 'license.lic'
  if ((Test-Path $preservedLicense) -and -not (Test-Path $LicenseFile)) {
    Copy-Item $preservedLicense $LicenseFile -Force
  }
}

function Restore-LicenseFromBackup {
  if (Test-Path $LicenseFile) { return }
  $backupRoot = Join-Path $Root 'backup'
  if (-not (Test-Path $backupRoot)) { return }
  $hit = Get-ChildItem -Path $backupRoot -Recurse -Filter 'license.lic' -File -ErrorAction SilentlyContinue |
    Sort-Object LastWriteTime -Descending |
    Select-Object -First 1
  if ($hit) {
    New-Item -ItemType Directory -Path $DataDir -Force | Out-Null
    Copy-Item $hit.FullName $LicenseFile -Force
    Write-Host "  已从备份恢复授权文件: $($hit.FullName)" -ForegroundColor Yellow
  }
}

function Copy-UpdateTree([string]$srcRoot, [string]$dstRoot) {
  Get-ChildItem $srcRoot -Force | ForEach-Object {
    $dest = Join-Path $dstRoot $_.Name
    if ($_.PSIsContainer) {
      if ($_.Name -eq 'data' -and ((Split-Path -Leaf $dstRoot) -eq 'server')) { return }
      if (-not (Test-Path $dest)) {
        New-Item -ItemType Directory -Path $dest -Force | Out-Null
      }
      Copy-UpdateTree $_.FullName $dest
    } else {
      if ($_.Name -eq '.env' -and (Test-Path $dest)) { return }
      if ($_.Name -eq 'pms.db') { return }
      Copy-Item $_.FullName $dest -Force
    }
  }
}

function Restore-DbFromBackupIfMissing {
  $dbPath = Join-Path $DataDir 'pms.db'
  if (Test-Path $dbPath) { return }
  $backupRoot = Join-Path $Root 'backup'
  if (-not (Test-Path $backupRoot)) { return }
  $hit = Get-ChildItem -Path $backupRoot -Directory -Filter 'pms-*' -ErrorAction SilentlyContinue |
    ForEach-Object {
      $db = Join-Path $_.FullName 'pms.db'
      if (Test-Path $db) {
        [pscustomobject]@{ Path = $db; Time = $_.LastWriteTime; Bytes = (Get-Item $db).Length }
      }
    } |
    Sort-Object Bytes, Time -Descending |
    Select-Object -First 1
  if (-not $hit) { return }
  New-Item -ItemType Directory -Path $DataDir -Force | Out-Null
  Copy-Item $hit.Path $dbPath -Force
  $srcDir = Split-Path -Parent $hit.Path
  $srcEnv = Join-Path $srcDir '.env'
  if ((Test-Path $srcEnv) -and -not (Test-Path $EnvFile)) {
    Copy-Item $srcEnv $EnvFile -Force
  }
  $srcLicense = Join-Path $srcDir 'license.lic'
  if ((Test-Path $srcLicense) -and -not (Test-Path $LicenseFile)) {
    Copy-Item $srcLicense $LicenseFile -Force
  }
  Write-Host "  业务库缺失，已从备份恢复: $($hit.Path)" -ForegroundColor Yellow
}

Write-Host ''
Write-Host '========================================' -ForegroundColor Cyan
Write-Host '  物业管理系统 更新' -ForegroundColor Cyan
Write-Host '========================================' -ForegroundColor Cyan

Restore-DbFromBackupIfMissing
if (-not (Test-Path $DataDir) -or -not (Test-Path (Join-Path $DataDir 'pms.db'))) {
  throw '未找到原业务库 app\server\data\pms.db。请在原部署目录运行更新。若库已被覆盖，先运行 还原.bat。'
}
if (-not (Test-Path $EnvFile)) {
  throw '未找到 app\server\.env。请在原部署目录运行更新，避免重新生成密钥。'
}
if (-not (Test-Path $NodeModules)) {
  throw '未找到 app\server\node_modules。请覆盖到原部署目录；若依赖有变更请改用完整部署包。'
}

Write-Step '保留业务数据、配置和授权文件'
Save-Preserve
if (Test-Path $LicenseFile) {
  Write-Host '  已保留 license.lic'
} else {
  Write-Host '  当前未找到 license.lic，更新后将尝试从备份恢复' -ForegroundColor Yellow
}

Write-Step '停止服务'
& (Join-Path $Root 'stop.ps1')

if (Test-Path (Join-Path $Root 'backup.ps1')) {
  Write-Step '更新前备份'
  & (Join-Path $Root 'backup.ps1')
}

$zip = Find-UpdateZip
if ($zip) {
  Write-Step "解压更新包 $zip"
  $stage = Join-Path $Root 'run\update-stage'
  if (Test-Path $stage) { Remove-Item $stage -Recurse -Force }
  New-Item -ItemType Directory -Path $stage -Force | Out-Null
  tar -xf $zip -C $stage
  Copy-UpdateTree $stage $Root
  Remove-Item $stage -Recurse -Force
}

Write-Step '写回业务数据、配置和授权文件'
Restore-Preserve
Restore-LicenseFromBackup
if (Test-Path $LicenseFile) {
  Write-Host '  授权文件已保留'
} else {
  Write-Host '  未找到授权文件，启动后会显示试用版，请到系统配置重新填写 License' -ForegroundColor Yellow
}

Write-Step '启动服务'
Remove-Item (Join-Path $Root 'run\manual-stop.flag') -Force -ErrorAction SilentlyContinue
& (Join-Path $Root 'start.ps1')

Write-Host ''
Write-Host '更新完成。业务数据、配置和授权文件已按原样保留。' -ForegroundColor Green
Write-Host '如已安装守护，请管理员再运行一次 安装守护.bat' -ForegroundColor Yellow
Write-Host ''
