#Requires -Version 5.1
$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$AppServer = Join-Path $Root 'app\server'
$PidDir = Join-Path $Root 'run'
$LogDir = Join-Path $Root 'logs'
$EnvFile = Join-Path $AppServer '.env'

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
  throw '未找到 Node.js 22，请先安装 Windows x64 安装版并重新打开窗口'
}

function Test-NativeDeps([string]$nodeExe) {
  if (-not (Test-Path (Join-Path $AppServer 'node_modules\better-sqlite3'))) { return $false }
  Push-Location $AppServer
  try {
    $probe = & $nodeExe -e "try{require('better-sqlite3');require('@pms/shared');process.stdout.write('ok')}catch(e){process.exit(1)}"
    return ($probe -eq 'ok')
  } catch {
    return $false
  } finally {
    Pop-Location
  }
}

function Install-NativeDeps([string]$nodeExe) {
  throw '后端依赖无法加载。请重新解压完整部署包，保留 app\server\node_modules。客户机只需 Node.js 22，不要执行 npm install，也不需要安装 Python。'
}

function Get-EnvValue([string]$key, [string]$default) {
  if (-not (Test-Path $EnvFile)) { return $default }
  $utf8Read = New-Object System.Text.UTF8Encoding $false
  $line = [IO.File]::ReadAllLines($EnvFile, $utf8Read) | Where-Object { $_ -match "^$key=" } | Select-Object -First 1
  if ($line) { return $line.Substring($key.Length + 1).Trim() }
  return $default
}

function Test-PortOpen([int]$port) {
  $client = New-Object System.Net.Sockets.TcpClient
  try {
    $iar = $client.BeginConnect('127.0.0.1', $port, $null, $null)
    $ok = $iar.AsyncWaitHandle.WaitOne(400)
    return [bool]($ok -and $client.Connected)
  } catch {
    return $false
  } finally {
    $client.Close()
  }
}

function Stop-PidFile([string]$file) {
  if (-not (Test-Path $file)) { return }
  $pidText = (Get-Content $file -ErrorAction SilentlyContinue | Select-Object -First 1)
  if ($pidText) {
    Stop-Process -Id ([int]$pidText) -Force -ErrorAction SilentlyContinue
  }
  Remove-Item $file -Force -ErrorAction SilentlyContinue
}

function Start-ApiServer([string]$nodeExe, [int]$apiPort) {
  $server = Start-Process -FilePath $nodeExe -ArgumentList 'dist\main.js' -WorkingDirectory $AppServer `
    -RedirectStandardOutput (Join-Path $LogDir 'server.out.log') `
    -RedirectStandardError (Join-Path $LogDir 'server.err.log') `
    -WindowStyle Hidden -PassThru
  $server.Id | Set-Content (Join-Path $PidDir 'server.pid')

  $deadline = (Get-Date).AddSeconds(25)
  while ((Get-Date) -lt $deadline) {
    try {
      $r = Invoke-WebRequest -Uri ("http://127.0.0.1:{0}/api/v1/health" -f $apiPort) -UseBasicParsing -TimeoutSec 2
      if ($r.StatusCode -eq 200) { return }
    } catch {}
    Start-Sleep -Milliseconds 500
  }
  Write-Host '后端启动超时，请查看 logs\server.err.log' -ForegroundColor Red
  exit 1
}

New-Item -ItemType Directory -Path $PidDir, $LogDir -Force | Out-Null
$manualStopFlag = Join-Path $PidDir 'manual-stop.flag'
if (Test-Path $manualStopFlag) {
  Write-Host '当前为手动停止状态，守护不会自动拉起。重新启动请运行 启动.bat'
  exit 0
}
$node = Get-NodeExe
if (-not (Test-NativeDeps $node)) {
  Write-Host '后端依赖与当前 Node 版本不匹配，正在按本机 Node 重新安装...' -ForegroundColor Yellow
  Install-NativeDeps $node
}

$dbRel = Get-EnvValue 'DATABASE_PATH' './data/pms.db'
if ([IO.Path]::IsPathRooted($dbRel)) {
  $dbPath = $dbRel
} else {
  $dbPath = Join-Path $AppServer ($dbRel -replace '^\./', '')
}
if (-not (Test-Path $dbPath)) {
  if ($env:PMS_ALLOW_NEW_DB -eq '1') {
    New-Item -ItemType Directory -Path (Split-Path -Parent $dbPath) -Force | Out-Null
    Write-Host '首次部署：将创建新的业务库' -ForegroundColor Yellow
  } else {
    throw "未找到业务库 $dbPath。为避免自动生成空库，已停止启动。请运行 还原.bat，从 backup 里清空前的备份恢复。"
  }
}

$apiPort = [int](Get-EnvValue 'PORT' '3000')

Stop-PidFile (Join-Path $PidDir 'server.pid')
Stop-PidFile (Join-Path $PidDir 'gateway.pid')
Remove-Item (Join-Path $PidDir 'gateway.port') -Force -ErrorAction SilentlyContinue
Start-Sleep -Seconds 1

if (Test-PortOpen $apiPort) {
  throw ("端口 {0} 已被占用，请先停止占用该端口的程序后再启动" -f $apiPort)
}

Start-ApiServer $node $apiPort

$env:WWW_ROOT = Join-Path $Root 'app\www'
$env:API_HOST = '127.0.0.1'
$env:API_PORT = "$apiPort"
$env:PUBLIC_PORT = '80'
$gateway = Start-Process -FilePath $node -ArgumentList (Join-Path $Root 'gateway.mjs') -WorkingDirectory $Root `
  -RedirectStandardOutput (Join-Path $LogDir 'gateway.out.log') `
  -RedirectStandardError (Join-Path $LogDir 'gateway.err.log') `
  -WindowStyle Hidden -PassThru
$gateway.Id | Set-Content (Join-Path $PidDir 'gateway.pid')

$portFile = Join-Path $PidDir 'gateway.port'
$deadline = (Get-Date).AddSeconds(10)
$publicPort = 0
while ((Get-Date) -lt $deadline) {
  if (Test-Path $portFile) {
    $publicPort = [int]((Get-Content $portFile | Select-Object -First 1).Trim())
    if ($publicPort -gt 0) { break }
  }
  Start-Sleep -Milliseconds 200
}
if ($publicPort -le 0) {
  Write-Host '网站入口启动失败，请查看 logs\gateway.err.log' -ForegroundColor Red
  exit 1
}

$lan = '127.0.0.1'
try {
  $found = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction Stop |
    Where-Object { $_.IPAddress -notlike '127.*' -and $_.PrefixOrigin -ne 'WellKnown' } |
    Select-Object -ExpandProperty IPAddress -First 1
  if ($found) { $lan = $found }
} catch {}

if (Test-Path $EnvFile) {
  $h5 = "http://${lan}:${publicPort}/h5"
  $current = Get-EnvValue 'H5_BASE_URL' ''
  if ($current -ne $h5) {
    $utf8 = New-Object System.Text.UTF8Encoding $false
    $lines = [IO.File]::ReadAllLines($EnvFile, $utf8)
    $updated = $false
    $lines = $lines | ForEach-Object {
      if ($_ -match '^H5_BASE_URL=') { $updated = $true; "H5_BASE_URL=$h5" } else { $_ }
    }
    if (-not $updated) { $lines += "H5_BASE_URL=$h5" }
    [IO.File]::WriteAllText($EnvFile, (($lines -join "`n") + "`n"), $utf8)
    Stop-PidFile (Join-Path $PidDir 'server.pid')
    Start-Sleep -Seconds 1
    Start-ApiServer $node $apiPort
  }
}

if ($env:PMS_FROM_WATCH -eq '1' -and (Test-Path $manualStopFlag)) {
  & (Join-Path $Root 'stop.ps1')
  exit 0
}

$watch = Get-ScheduledTask -TaskName 'PMS-Watch' -ErrorAction SilentlyContinue
if ($watch -and $watch.State -eq 'Disabled') {
  try {
    Enable-ScheduledTask -TaskName 'PMS-Watch' | Out-Null
    Write-Host '已重新启用守护任务 PMS-Watch'
  } catch {}
}

Write-Host ''
Write-Host ("管理端: http://{0}:{1}/" -f $lan, $publicPort) -ForegroundColor Green
Write-Host ("业主端: http://{0}:{1}/h5/" -f $lan, $publicPort) -ForegroundColor Green
Write-Host ("本机:   http://127.0.0.1:{0}/" -f $publicPort) -ForegroundColor Green
