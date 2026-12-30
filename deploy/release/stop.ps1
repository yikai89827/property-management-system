#Requires -Version 5.1
$ErrorActionPreference = 'SilentlyContinue'
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$PidDir = Join-Path $Root 'run'
$EnvFile = Join-Path $Root 'app\server\.env'

function Get-EnvValue([string]$key, [string]$default) {
  if (-not (Test-Path $EnvFile)) { return $default }
  $line = Get-Content $EnvFile | Where-Object { $_ -match "^$key=" } | Select-Object -First 1
  if ($line) { return $line.Substring($key.Length + 1).Trim() }
  return $default
}

function Stop-PidFile([string]$file) {
  if (-not (Test-Path $file)) { return }
  $pidText = Get-Content $file | Select-Object -First 1
  if ($pidText) { Stop-Process -Id ([int]$pidText) -Force }
  Remove-Item $file -Force
}

function Stop-NodeOnPort([int]$port) {
  if ($port -le 0) { return }
  $conns = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue
  foreach ($conn in $conns) {
    $procId = [int]$conn.OwningProcess
    if ($procId -le 0) { continue }
    $proc = Get-Process -Id $procId -ErrorAction SilentlyContinue
    if ($proc -and $proc.ProcessName -eq 'node') {
      Stop-Process -Id $procId -Force
    }
  }
}

New-Item -ItemType Directory -Path $PidDir -Force | Out-Null
Set-Content -Path (Join-Path $PidDir 'manual-stop.flag') -Value ((Get-Date).ToString('o')) -Encoding ASCII
Write-Host '已写入停止标记，守护任务不会自动拉起'

$watch = Get-ScheduledTask -TaskName 'PMS-Watch' -ErrorAction SilentlyContinue
if ($watch) {
  try {
    Stop-ScheduledTask -TaskName 'PMS-Watch' -ErrorAction SilentlyContinue
    Disable-ScheduledTask -TaskName 'PMS-Watch' | Out-Null
    Write-Host '已暂停守护任务 PMS-Watch'
  } catch {
    Write-Host '未能暂停 PMS-Watch 计划任务；停止标记仍会阻止自动拉起' -ForegroundColor Yellow
  }
}

foreach ($name in 'gateway.pid', 'server.pid') {
  Stop-PidFile (Join-Path $PidDir $name)
}

$apiPort = [int](Get-EnvValue 'PORT' '3000')
$publicPort = 0
$portFile = Join-Path $PidDir 'gateway.port'
if (Test-Path $portFile) {
  [void][int]::TryParse(((Get-Content $portFile | Select-Object -First 1).Trim()), [ref]$publicPort)
}
Stop-NodeOnPort $apiPort
Stop-NodeOnPort $publicPort
Stop-NodeOnPort 80
Stop-NodeOnPort 8080

Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" | ForEach-Object {
  $cmd = [string]$_.CommandLine
  if (-not $cmd) { return }
  if ($cmd -like "*$Root\gateway.mjs*" -or $cmd -like '*\gateway.mjs*') {
    if ($cmd -like "*$Root*") { Stop-Process -Id $_.ProcessId -Force }
  }
}

Remove-Item (Join-Path $PidDir 'gateway.port') -Force
Write-Host '已停止物业管理系统'
Write-Host '重新启动请运行 启动.bat'
