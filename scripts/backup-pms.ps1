#Requires -Version 5.1
<#
.SYNOPSIS
  备份物业管理系统：SQLite 业务库 + .env（加密密钥等）+ 各模块 Excel。

.USAGE
  powershell -ExecutionPolicy Bypass -File .\scripts\backup-pms.ps1
  powershell -ExecutionPolicy Bypass -File .\scripts\backup-pms.ps1 -OutDir D:\pms-backups -Keep 30
  powershell -ExecutionPolicy Bypass -File .\scripts\backup-pms.ps1 -SkipEnv

.NOTES
  默认输出到仓库根目录 backup/pms-yyyyMMdd-HHmmss/
  内含 pms.db、.env（可选）、excel/ 各模块表格、manifest.json
#>
param(
  [string]$OutDir = '',
  [int]$Keep = 30,
  [switch]$SkipEnv,
  [string]$DbPath = '',
  [string]$EnvPath = ''
)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot

if (-not $OutDir) { $OutDir = Join-Path $Root 'backup' }
if (-not $DbPath) { $DbPath = Join-Path $Root 'apps\server\data\pms.db' }
if (-not $EnvPath) { $EnvPath = Join-Path $Root 'apps\server\.env' }

$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$destDir = Join-Path $OutDir "pms-$stamp"
New-Item -ItemType Directory -Force -Path $destDir | Out-Null

Write-Host "==> 备份目录: $destDir" -ForegroundColor Cyan

if (-not (Test-Path $DbPath)) {
  throw "数据库不存在: $DbPath"
}

$helper = Join-Path $Root 'apps\server\scripts\sqlite-backup.cjs'
$destDb = Join-Path $destDir 'pms.db'
Write-Host '==> 备份数据库 (VACUUM INTO)' -ForegroundColor Green
Push-Location (Join-Path $Root 'apps\server')
try {
  & node $helper $DbPath $destDb
  if ($LASTEXITCODE -ne 0) { throw 'sqlite-backup 失败' }
} finally {
  Pop-Location
}

$copiedEnv = $false
if (-not $SkipEnv -and (Test-Path $EnvPath)) {
  Copy-Item -Force $EnvPath (Join-Path $destDir '.env')
  $copiedEnv = $true
  Write-Host '==> 已备份 .env' -ForegroundColor Green
} elseif (-not $SkipEnv) {
  Write-Host "==> 未找到 .env，跳过: $EnvPath" -ForegroundColor Yellow
}

$excelHelper = Join-Path $Root 'apps\server\scripts\backup-excel.cjs'
$excelDir = Join-Path $destDir 'excel'
Write-Host '==> 导出各模块 Excel' -ForegroundColor Green
Push-Location (Join-Path $Root 'apps\server')
try {
  $envArg = if (Test-Path (Join-Path $destDir '.env')) { Join-Path $destDir '.env' } else { $EnvPath }
  & node $excelHelper $destDb $excelDir $envArg
  if ($LASTEXITCODE -ne 0) { throw 'backup-excel 失败' }
} finally {
  Pop-Location
}
$excelZip = Join-Path $destDir 'excel.zip'
if (Test-Path $excelZip) { Remove-Item -Force $excelZip }
Compress-Archive -Path (Join-Path $excelDir '*') -DestinationPath $excelZip -Force

$manifest = @{
  createdAt     = (Get-Date).ToString('o')
  host          = $env:COMPUTERNAME
  sourceDb      = $DbPath
  sourceEnv     = $EnvPath
  includeEnv    = $copiedEnv
  includeExcel  = $true
  dbBytes       = (Get-Item $destDb).Length
  keepPolicy    = $Keep
} | ConvertTo-Json
Set-Content -Path (Join-Path $destDir 'manifest.json') -Value $manifest -Encoding UTF8

# 打 zip，方便拷走
$zipPath = Join-Path $OutDir "pms-$stamp.zip"
if (Test-Path $zipPath) { Remove-Item -Force $zipPath }
Compress-Archive -Path (Join-Path $destDir '*') -DestinationPath $zipPath -Force
Write-Host "==> 压缩包: $zipPath" -ForegroundColor Green

# 清理旧备份（按目录名时间戳）
if ($Keep -gt 0 -and (Test-Path $OutDir)) {
  $dirs = Get-ChildItem -Path $OutDir -Directory -Filter 'pms-*' | Sort-Object Name -Descending
  $zips = Get-ChildItem -Path $OutDir -File -Filter 'pms-*.zip' | Sort-Object Name -Descending
  if ($dirs.Count -gt $Keep) {
    $dirs | Select-Object -Skip $Keep | ForEach-Object {
      Write-Host "清理旧目录: $($_.FullName)" -ForegroundColor DarkGray
      Remove-Item -Recurse -Force $_.FullName
    }
  }
  if ($zips.Count -gt $Keep) {
    $zips | Select-Object -Skip $Keep | ForEach-Object {
      Write-Host "清理旧压缩包: $($_.FullName)" -ForegroundColor DarkGray
      Remove-Item -Force $_.FullName
    }
  }
}

Write-Host ''
Write-Host '备份完成' -ForegroundColor Green
Write-Host "  目录: $destDir"
Write-Host "  压缩: $zipPath"
