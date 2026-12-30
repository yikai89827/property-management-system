#Requires -Version 5.1
<#
.SYNOPSIS
  从部署目录 backup 还原业务库、.env 和授权文件。
.USAGE
  双击 还原.bat
  或: powershell -ExecutionPolicy Bypass -File .\restore.ps1
  或指定备份: powershell -ExecutionPolicy Bypass -File .\restore.ps1 -BackupPath .\backup\pms-20261230-030000
#>
param(
  [string]$BackupPath = '',
  [switch]$SkipEnv,
  [switch]$Yes
)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$AppServer = Join-Path $Root 'app\server'
$DataDir = Join-Path $AppServer 'data'
$DbPath = Join-Path $DataDir 'pms.db'
$EnvPath = Join-Path $AppServer '.env'
$LicensePath = Join-Path $DataDir 'license.lic'
$BackupRoot = Join-Path $Root 'backup'

function Write-Step($msg) { Write-Host "==> $msg" -ForegroundColor Cyan }

function Get-BackupCandidates {
  if (-not (Test-Path $BackupRoot)) { return @() }
  $dirs = @(Get-ChildItem -Path $BackupRoot -Directory -Filter 'pms-*' -ErrorAction SilentlyContinue)
  $zips = @(Get-ChildItem -Path $BackupRoot -File -Filter 'pms-*.zip' -ErrorAction SilentlyContinue)
  $items = @()
  foreach ($dir in $dirs) {
    $db = Join-Path $dir.FullName 'pms.db'
    if (-not (Test-Path $db)) { continue }
    $items += [pscustomobject]@{
      Kind = 'dir'
      Path = $dir.FullName
      Name = $dir.Name
      Time = $dir.LastWriteTime
      DbBytes = (Get-Item $db).Length
    }
  }
  foreach ($zip in $zips) {
    $items += [pscustomobject]@{
      Kind = 'zip'
      Path = $zip.FullName
      Name = $zip.Name
      Time = $zip.LastWriteTime
      DbBytes = $zip.Length
    }
  }
  return @($items | Sort-Object Time -Descending)
}

function Resolve-BackupSource([string]$path) {
  $resolved = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($path)
  if (-not (Test-Path $resolved)) { throw "备份不存在: $resolved" }
  $item = Get-Item $resolved
  if ($item.PSIsContainer) {
    $db = Join-Path $resolved 'pms.db'
    if (-not (Test-Path $db)) {
      $nested = Get-ChildItem $resolved -Recurse -Filter 'pms.db' -File -ErrorAction SilentlyContinue | Select-Object -First 1
      if ($nested) { return @{ Work = $nested.Directory.FullName; Db = $nested.FullName; Temp = $null } }
      throw "备份目录中找不到 pms.db: $resolved"
    }
    return @{ Work = $resolved; Db = $db; Temp = $null }
  }
  if ($resolved -like '*.zip') {
    $temp = Join-Path $env:TEMP ('pms-restore-' + [guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Force -Path $temp | Out-Null
    tar -xf $resolved -C $temp
    if ($LASTEXITCODE -ne 0) { throw "解压备份失败: $resolved" }
    $dbHit = Get-ChildItem $temp -Recurse -Filter 'pms.db' -File -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $dbHit) { throw "压缩包中找不到 pms.db: $resolved" }
    return @{ Work = $dbHit.Directory.FullName; Db = $dbHit.FullName; Temp = $temp }
  }
  if ($resolved -like '*.db') {
    return @{ Work = (Split-Path -Parent $resolved); Db = $resolved; Temp = $null }
  }
  throw 'BackupPath 须为备份目录、zip 或 pms.db'
}

Write-Host ''
Write-Host '========================================' -ForegroundColor Cyan
Write-Host '  物业管理系统 还原' -ForegroundColor Cyan
Write-Host '========================================' -ForegroundColor Cyan

if (-not $BackupPath) {
  $candidates = Get-BackupCandidates
  if (-not $candidates.Count) {
    throw "未找到备份。请确认 $BackupRoot 下有 pms-时间戳 目录或 zip。"
  }
  Write-Host '可用备份（按时间从新到旧，请选清空之前、库更大的那份）：' -ForegroundColor Yellow
  for ($i = 0; $i -lt $candidates.Count; $i++) {
    $c = $candidates[$i]
    $mb = [math]::Round($c.DbBytes / 1MB, 2)
    Write-Host ("  [{0}] {1}  {2:yyyy-MM-dd HH:mm:ss}  {3} MB" -f ($i + 1), $c.Name, $c.Time, $mb)
  }
  $pick = Read-Host '输入序号，直接回车选第 1 份'
  if (-not $pick) { $pick = '1' }
  $idx = 0
  if (-not [int]::TryParse($pick, [ref]$idx) -or $idx -lt 1 -or $idx -gt $candidates.Count) {
    throw '序号无效，已取消'
  }
  $BackupPath = $candidates[$idx - 1].Path
}

$src = Resolve-BackupSource $BackupPath
$srcDb = $src.Db
$srcWork = $src.Work
$srcEnv = Join-Path $srcWork '.env'
$srcLicense = Join-Path $srcWork 'license.lic'
$dbMb = [math]::Round((Get-Item $srcDb).Length / 1MB, 2)

Write-Host ''
Write-Host '即将还原：' -ForegroundColor Yellow
Write-Host "  源库: $srcDb  ($dbMb MB)"
Write-Host "  目标: $DbPath"
if (-not $SkipEnv -and (Test-Path $srcEnv)) {
  Write-Host "  .env: $srcEnv"
} else {
  Write-Host '  .env: 不覆盖'
}
if (Test-Path $srcLicense) {
  Write-Host "  授权: $srcLicense"
} else {
  Write-Host '  授权: 备份中无 license.lic，保留当前文件'
}
Write-Host '还原会先停止服务，并把当前库暂存到 backup\pre-restore-*' -ForegroundColor Yellow

if (-not $Yes) {
  $confirm = Read-Host '输入 YES 继续'
  if ($confirm -ne 'YES') {
    Write-Host '已取消'
    if ($src.Temp) { Remove-Item $src.Temp -Recurse -Force -ErrorAction SilentlyContinue }
    exit 0
  }
}

Write-Step '停止服务'
if (Test-Path (Join-Path $Root 'stop.ps1')) {
  & (Join-Path $Root 'stop.ps1')
}

$preDir = Join-Path $BackupRoot ('pre-restore-' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
New-Item -ItemType Directory -Force -Path $preDir | Out-Null
if (Test-Path $DbPath) {
  Copy-Item -Force $DbPath (Join-Path $preDir 'pms.db')
  Write-Host "  当前库已暂存: $preDir\pms.db"
}
if (Test-Path $EnvPath) {
  Copy-Item -Force $EnvPath (Join-Path $preDir '.env')
}
if (Test-Path $LicensePath) {
  Copy-Item -Force $LicensePath (Join-Path $preDir 'license.lic')
}

New-Item -ItemType Directory -Force -Path $DataDir | Out-Null
foreach ($suffix in @('-wal', '-shm')) {
  $side = "$DbPath$suffix"
  if (Test-Path $side) { Remove-Item -Force $side }
}

Copy-Item -Force $srcDb $DbPath
Write-Host "==> 已还原数据库 -> $DbPath" -ForegroundColor Green

if (-not $SkipEnv -and (Test-Path $srcEnv)) {
  Copy-Item -Force $srcEnv $EnvPath
  Write-Host "==> 已还原 .env -> $EnvPath" -ForegroundColor Green
}
if (Test-Path $srcLicense) {
  Copy-Item -Force $srcLicense $LicensePath
  Write-Host "==> 已还原授权文件 -> $LicensePath" -ForegroundColor Green
}

if ($src.Temp) {
  Remove-Item $src.Temp -Recurse -Force -ErrorAction SilentlyContinue
}

Write-Step '启动服务'
Remove-Item (Join-Path $Root 'run\manual-stop.flag') -Force -ErrorAction SilentlyContinue
& (Join-Path $Root 'start.ps1')

Write-Host ''
Write-Host '还原完成。请登录核对客户档案和收费流水。' -ForegroundColor Green
Write-Host "若还原异常，可从暂存恢复: $preDir" -ForegroundColor Yellow
Write-Host ''
