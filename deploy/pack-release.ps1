#Requires -Version 5.1
<#
.SYNOPSIS
  一键打包前后端部署 zip。
.USAGE
  双击仓库根目录 打包部署包.bat
  或: pnpm run pack:release
#>
$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
if (-not (Test-Path (Join-Path $Root 'pnpm-workspace.yaml'))) {
  $Root = (Get-Location).Path
}

function Write-Step($msg) { Write-Host "==> $msg" -ForegroundColor Cyan }

Write-Host ''
Write-Host '========================================' -ForegroundColor Cyan
Write-Host '  PMS 打包部署包' -ForegroundColor Cyan
Write-Host '========================================' -ForegroundColor Cyan

if (-not (Get-Command pnpm -ErrorAction SilentlyContinue)) { throw '未找到 pnpm' }
if (-not (Get-Command npm -ErrorAction SilentlyContinue)) { throw '未找到 npm' }
if (-not (Get-Command tar -ErrorAction SilentlyContinue)) { throw '未找到 tar' }

Write-Step '构建共享包 / 后端 / 管理端 / 业主端'
Push-Location $Root
try {
  pnpm --filter @pms/shared build
  if ($LASTEXITCODE -ne 0) { throw 'shared 构建失败' }
  pnpm --filter @pms/server build
  if ($LASTEXITCODE -ne 0) { throw 'server 构建失败' }
  node (Join-Path $Root 'scripts\obfuscate-server.mjs')
  if ($LASTEXITCODE -ne 0) { throw '后端混淆失败' }
  pnpm --filter @pms/admin-web build
  if ($LASTEXITCODE -ne 0) { throw 'admin-web 构建失败' }
  pnpm --filter @pms/owner-h5 build
  if ($LASTEXITCODE -ne 0) { throw 'owner-h5 构建失败' }
} finally {
  Pop-Location
}

$stamp = Get-Date -Format 'yyyyMMdd-HHmm'
$outDir = Join-Path $Root 'release'
$stage = Join-Path $outDir "stage-$stamp"
$zipPath = Join-Path $outDir "pms-release-$stamp.zip"
$latestZip = Join-Path $outDir 'pms-release.zip'

if (Test-Path $stage) { Remove-Item $stage -Recurse -Force }
New-Item -ItemType Directory -Path $stage | Out-Null
New-Item -ItemType Directory -Path (Join-Path $stage 'app\server\dist') -Force | Out-Null
New-Item -ItemType Directory -Path (Join-Path $stage 'app\server\vendor\shared') -Force | Out-Null
New-Item -ItemType Directory -Path (Join-Path $stage 'app\www\h5') -Force | Out-Null

Write-Step '复制构建产物'
Copy-Item (Join-Path $Root 'apps\server\dist\*') (Join-Path $stage 'app\server\dist') -Recurse -Force
New-Item -ItemType Directory -Path (Join-Path $stage 'app\server\scripts') -Force | Out-Null
Copy-Item (Join-Path $Root 'apps\server\scripts\sqlite-backup.cjs') (Join-Path $stage 'app\server\scripts\sqlite-backup.cjs') -Force
Copy-Item (Join-Path $Root 'apps\server\scripts\backup-excel.cjs') (Join-Path $stage 'app\server\scripts\backup-excel.cjs') -Force
Copy-Item (Join-Path $Root 'packages\shared\package.json') (Join-Path $stage 'app\server\vendor\shared\package.json') -Force
Copy-Item (Join-Path $Root 'packages\shared\dist') (Join-Path $stage 'app\server\vendor\shared\dist') -Recurse -Force
Copy-Item (Join-Path $Root 'apps\admin-web\dist\*') (Join-Path $stage 'app\www') -Recurse -Force
Copy-Item (Join-Path $Root 'apps\owner-h5\dist\*') (Join-Path $stage 'app\www\h5') -Recurse -Force

$serverPkg = Get-Content (Join-Path $Root 'apps\server\package.json') -Raw | ConvertFrom-Json
$prodPkg = [ordered]@{
  name         = 'pms-server'
  version      = $serverPkg.version
  private      = $true
  main         = 'dist/main.js'
  dependencies = [ordered]@{}
}
foreach ($key in $serverPkg.dependencies.PSObject.Properties.Name) {
  if ($key -eq '@pms/shared') {
    $prodPkg.dependencies[$key] = 'file:./vendor/shared'
  } else {
    $prodPkg.dependencies[$key] = $serverPkg.dependencies.$key
  }
}
$prodJson = $prodPkg | ConvertTo-Json -Depth 6
[IO.File]::WriteAllText((Join-Path $stage 'app\server\package.json'), $prodJson, (New-Object System.Text.UTF8Encoding $false))

Write-Step '安装后端生产依赖（写入部署包）'
Push-Location (Join-Path $stage 'app\server')
try {
  npm install --omit=dev --no-fund --no-audit
  if ($LASTEXITCODE -ne 0) { throw 'npm install 失败' }
} finally {
  Pop-Location
}

Write-Step '复制部署脚本'
$releaseSrc = Join-Path $Root 'deploy\release'
Copy-Item (Join-Path $releaseSrc '*') $stage -Recurse -Force

New-Item -ItemType Directory -Path $outDir -Force | Out-Null
if (Test-Path $zipPath) { Remove-Item $zipPath -Force }
Write-Step "生成 $zipPath"
Push-Location $stage
try {
  tar -a -cf $zipPath *
} finally {
  Pop-Location
}
Copy-Item $zipPath $latestZip -Force
Remove-Item $stage -Recurse -Force

$sizeMb = [math]::Round((Get-Item $zipPath).Length / 1MB, 2)
Write-Host ''
Write-Host '========================================' -ForegroundColor Green
Write-Host '  打包完成' -ForegroundColor Green
Write-Host ("  {0}  ({1} MB)" -f $zipPath, $sizeMb) -ForegroundColor Green
Write-Host ("  同时更新 {0}" -f $latestZip) -ForegroundColor Green
Write-Host '  拷到目标机解压后，Windows 双击 一键部署.bat' -ForegroundColor Yellow
Write-Host '  Linux 执行: bash 一键部署.sh' -ForegroundColor Yellow
Write-Host '========================================' -ForegroundColor Green
Write-Host ''
