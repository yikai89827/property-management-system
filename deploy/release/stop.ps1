#Requires -Version 5.1
$ErrorActionPreference = 'SilentlyContinue'
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$PidDir = Join-Path $Root 'run'
foreach ($name in 'gateway.pid', 'server.pid') {
  $file = Join-Path $PidDir $name
  if (Test-Path $file) {
    $pidText = Get-Content $file | Select-Object -First 1
    if ($pidText) { Stop-Process -Id ([int]$pidText) -Force }
    Remove-Item $file -Force
  }
}
Remove-Item (Join-Path $PidDir 'gateway.port') -Force
Write-Host '已停止物业管理系统'
