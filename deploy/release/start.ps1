#Requires -Version 5.1
$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$AppServer = Join-Path $Root 'app\server'
$RuntimeNode = Join-Path $Root 'runtime\node\node.exe'
$PidDir = Join-Path $Root 'run'
$LogDir = Join-Path $Root 'logs'
$EnvFile = Join-Path $AppServer '.env'

function Get-NodeExe {
  if (Test-Path $RuntimeNode) { return $RuntimeNode }
  $cmd = Get-Command node -ErrorAction SilentlyContinue
  if ($cmd) { return $cmd.Source }
  throw '未找到 Node.js，请先运行 一键部署.bat'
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
$node = Get-NodeExe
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

Write-Host ''
Write-Host ("管理端: http://{0}:{1}/" -f $lan, $publicPort) -ForegroundColor Green
Write-Host ("业主端: http://{0}:{1}/h5/" -f $lan, $publicPort) -ForegroundColor Green
Write-Host ("本机:   http://127.0.0.1:{0}/" -f $publicPort) -ForegroundColor Green
