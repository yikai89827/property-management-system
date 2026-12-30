#Requires -Version 5.1
<#
.SYNOPSIS
  客户机 Windows 守护：开机自启 + 崩溃拉起。不改部署包。

.USAGE
  管理员 PowerShell:
    powershell -ExecutionPolicy Bypass -File .\ensure-pms-windows.ps1
    powershell -ExecutionPolicy Bypass -File .\ensure-pms-windows.ps1 -Root D:\pms-release
    powershell -ExecutionPolicy Bypass -File .\ensure-pms-windows.ps1 -NodeDir "D:\Program Files\nodejs"
    powershell -ExecutionPolicy Bypass -File .\ensure-pms-windows.ps1 -Uninstall
#>
param(
  [string]$Root = 'D:\pms-release',
  [string]$NodeDir = 'D:\Program Files\nodejs',
  [switch]$Uninstall
)

$ErrorActionPreference = 'Stop'
$TaskStart = 'PMS-Start'
$TaskWatch = 'PMS-Watch'

function Assert-Admin {
  $id = [Security.Principal.WindowsIdentity]::GetCurrent()
  $principal = New-Object Security.Principal.WindowsPrincipal($id)
  if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw '请用管理员身份运行本脚本'
  }
}

function Get-ApiPort([string]$pmsRoot) {
  $envFile = Join-Path $pmsRoot 'app\server\.env'
  if (Test-Path $envFile) {
    $line = Get-Content $envFile | Where-Object { $_ -match '^PORT=' } | Select-Object -First 1
    if ($line) {
      $port = 0
      if ([int]::TryParse($line.Substring(5).Trim(), [ref]$port) -and $port -gt 0) { return $port }
    }
  }
  return 3000
}

function Unregister-PmsTask([string]$name) {
  if (Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue) {
    Unregister-ScheduledTask -TaskName $name -Confirm:$false
    Write-Host "已删除计划任务 $name"
  }
}

Assert-Admin

if ($Uninstall) {
  Unregister-PmsTask $TaskWatch
  Unregister-PmsTask $TaskStart
  Write-Host '守护任务已卸载。正在运行的服务不会自动停止，需要时请运行 停止.bat'
  exit 0
}

if (-not (Test-Path (Join-Path $Root 'start.ps1'))) {
  throw "未找到 $Root\start.ps1，请用 -Root 指定实际部署目录"
}

$nodeExe = Join-Path $NodeDir 'node.exe'
if (-not (Test-Path $nodeExe)) {
  throw "未找到 $nodeExe，请用 -NodeDir 指定 Node 安装目录"
}
$nodeVer = & $nodeExe -v
Write-Host "使用 Node: $nodeExe ($nodeVer)"

$apiPort = Get-ApiPort $Root
$watchFile = Join-Path $Root 'watch.ps1'
$startWrap = Join-Path $Root 'start-service.ps1'
$startBody = @"
`$ErrorActionPreference = 'Stop'
`$root = '$Root'
`$nodeDir = '$NodeDir'
`$env:PMS_FROM_WATCH = '1'
`$env:Path = @(
  `$nodeDir,
  [Environment]::GetEnvironmentVariable('Path', 'Machine'),
  [Environment]::GetEnvironmentVariable('Path', 'User')
) -join ';'
`$flag = Join-Path `$root 'run\manual-stop.flag'
if (Test-Path `$flag) { exit 0 }
& powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path `$root 'start.ps1')
exit `$LASTEXITCODE
"@
$watchBody = @"
`$ErrorActionPreference = 'SilentlyContinue'
`$root = '$Root'
`$apiPort = $apiPort
`$flag = Join-Path `$root 'run\manual-stop.flag'
if (Test-Path `$flag) { exit 0 }
`$ok = `$false
try {
  `$r = Invoke-WebRequest -Uri ("http://127.0.0.1:{0}/api/v1/health" -f `$apiPort) -UseBasicParsing -TimeoutSec 5
  if (`$r.StatusCode -eq 200) { `$ok = `$true }
} catch {}
if (`$ok) { exit 0 }
if (Test-Path `$flag) { exit 0 }
`$logDir = Join-Path `$root 'logs'
New-Item -ItemType Directory -Path `$logDir -Force | Out-Null
Add-Content -Path (Join-Path `$logDir 'watch.log') -Value ("{0} health check failed, restarting" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'))
powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path `$root 'start-service.ps1')
"@
$utf8 = New-Object System.Text.UTF8Encoding $false
[IO.File]::WriteAllText($startWrap, $startBody.Replace("`r`n", "`n"), $utf8)
[IO.File]::WriteAllText($watchFile, $watchBody.Replace("`r`n", "`n"), $utf8)

Unregister-PmsTask $TaskWatch
Unregister-PmsTask $TaskStart

$principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -RunLevel Highest
$startAction = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$startWrap`"" -WorkingDirectory $Root
$startTrigger = New-ScheduledTaskTrigger -AtStartup
Register-ScheduledTask -TaskName $TaskStart -Action $startAction -Trigger $startTrigger -Principal $principal -Force | Out-Null

$watchAction = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$watchFile`"" -WorkingDirectory $Root
$watchTrigger = New-ScheduledTaskTrigger -Once -At ((Get-Date).AddMinutes(1)) -RepetitionInterval (New-TimeSpan -Minutes 2) -RepetitionDuration (New-TimeSpan -Days 3650)
Register-ScheduledTask -TaskName $TaskWatch -Action $watchAction -Trigger $watchTrigger -Principal $principal -Force | Out-Null

Write-Host "已安装守护任务："
Write-Host "  $TaskStart  开机启动 $startWrap"
Write-Host "  $TaskWatch  每 2 分钟检查 http://127.0.0.1:$apiPort/api/v1/health"
Write-Host "正在立即启动一次..."
& powershell.exe -NoProfile -ExecutionPolicy Bypass -File $startWrap
Write-Host '完成。卸载请加 -Uninstall'
