#Requires -Version 5.1
<#
.SYNOPSIS
  部署目录一键备份：业务库 + .env + 各模块 Excel。
.USAGE
  双击 备份.bat
  或: powershell -ExecutionPolicy Bypass -File .\backup.ps1
#>
param(
  [string]$OutDir = '',
  [int]$Keep = 30
)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$AppServer = Join-Path $Root 'app\server'
$EnvFile = Join-Path $AppServer '.env'

function Get-NodeExe {
  $candidates = @(
    'D:\Program Files\nodejs\node.exe',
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
  throw '未找到 Node.js 22，请先安装 Windows x64 安装版并重新打开窗口'
}

function Get-EnvValue([string]$key, [string]$default) {
  if (-not (Test-Path $EnvFile)) { return $default }
  $utf8Read = New-Object System.Text.UTF8Encoding $false
  $line = [IO.File]::ReadAllLines($EnvFile, $utf8Read) | Where-Object { $_ -match "^$key=" } | Select-Object -First 1
  if ($line) { return $line.Substring($key.Length + 1).Trim() }
  return $default
}

$node = Get-NodeExe
$dbRel = Get-EnvValue 'DATABASE_PATH' './data/pms.db'
if ([IO.Path]::IsPathRooted($dbRel)) {
  $dbPath = $dbRel
} else {
  $dbPath = Join-Path $AppServer ($dbRel -replace '^\./', '')
}
if (-not (Test-Path $dbPath)) {
  throw "数据库不存在: $dbPath"
}

if (-not $OutDir) {
  $configured = Get-EnvValue 'BACKUP_DIR' ''
  $OutDir = if ($configured) { $configured -replace '/', '\' } else { Join-Path $Root 'backup' }
}

$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$destDir = Join-Path $OutDir "pms-$stamp"
New-Item -ItemType Directory -Force -Path $destDir | Out-Null
Write-Host "==> 备份目录: $destDir" -ForegroundColor Cyan

$helper = Join-Path $AppServer 'scripts\sqlite-backup.cjs'
$excelHelper = Join-Path $AppServer 'scripts\backup-excel.cjs'
$destDb = Join-Path $destDir 'pms.db'

Write-Host '==> 备份数据库' -ForegroundColor Green
Push-Location $AppServer
try {
  & $node $helper $dbPath $destDb
  if ($LASTEXITCODE -ne 0) { throw '数据库备份失败' }
} finally {
  Pop-Location
}

$copiedEnv = $false
if (Test-Path $EnvFile) {
  Copy-Item -Force $EnvFile (Join-Path $destDir '.env')
  $copiedEnv = $true
  Write-Host '==> 已备份 .env' -ForegroundColor Green
}

$licenseFile = Join-Path $AppServer 'data\license.lic'
$copiedLicense = $false
if (Test-Path $licenseFile) {
  Copy-Item -Force $licenseFile (Join-Path $destDir 'license.lic')
  $copiedLicense = $true
  Write-Host '==> 已备份授权文件 license.lic' -ForegroundColor Green
} else {
  Write-Host '==> 未找到授权文件 license.lic，跳过' -ForegroundColor Yellow
}

$excelDir = Join-Path $destDir 'excel'
Write-Host '==> 导出各模块 Excel' -ForegroundColor Green
Push-Location $AppServer
try {
  $envArg = if ($copiedEnv) { Join-Path $destDir '.env' } else { $EnvFile }
  & $node $excelHelper $destDb $excelDir $envArg
  if ($LASTEXITCODE -ne 0) { throw 'Excel 导出失败' }
} finally {
  Pop-Location
}

$excelZip = Join-Path $destDir 'excel.zip'
if (Test-Path $excelZip) { Remove-Item -Force $excelZip }
if (Test-Path $excelDir) {
  Compress-Archive -Path (Join-Path $excelDir '*') -DestinationPath $excelZip -Force
}

$manifest = @{
  createdAt    = (Get-Date).ToString('o')
  host         = $env:COMPUTERNAME
  sourceDb     = $dbPath
  sourceEnv    = $EnvFile
  includeEnv   = $copiedEnv
  includeLicense = $copiedLicense
  includeExcel = $true
  dbBytes      = (Get-Item $destDb).Length
  keepPolicy   = $Keep
} | ConvertTo-Json
Set-Content -Path (Join-Path $destDir 'manifest.json') -Value $manifest -Encoding UTF8

$zipPath = Join-Path $OutDir "pms-$stamp.zip"
if (Test-Path $zipPath) { Remove-Item -Force $zipPath }
Compress-Archive -Path (Join-Path $destDir '*') -DestinationPath $zipPath -Force

if ($Keep -gt 0 -and (Test-Path $OutDir)) {
  Get-ChildItem -Path $OutDir -Directory -Filter 'pms-*' | Sort-Object Name -Descending |
    Select-Object -Skip $Keep | ForEach-Object { Remove-Item -Recurse -Force $_.FullName }
  Get-ChildItem -Path $OutDir -File -Filter 'pms-*.zip' | Sort-Object Name -Descending |
    Select-Object -Skip $Keep | ForEach-Object { Remove-Item -Force $_.FullName }
}

Write-Host ''
Write-Host '备份完成' -ForegroundColor Green
Write-Host "  目录: $destDir"
Write-Host "  压缩: $zipPath"
