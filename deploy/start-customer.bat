@echo off
chcp 65001 >nul
cd /d "%~dp0\..\apps\server"
title 物业收费管理系统
if not exist ".env" (
  echo 未找到 apps\server\.env，请先完成部署配置。
  pause
  exit /b 1
)
set LICENSE_ENFORCE=true
if "%LICENSE_SERVER_URL%"=="" set LICENSE_SERVER_URL=http://8.163.8.22/license
echo.
echo 启动中。控制台会显示设备标识。请登录管理端，在「系统配置」中填写 License。
echo.
node dist\main.js
echo.
pause
