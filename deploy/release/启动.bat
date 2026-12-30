@echo off
chcp 65001 >nul
cd /d "%~dp0"
title 物业管理系统 启动
if exist "%~dp0run\manual-stop.flag" del /f /q "%~dp0run\manual-stop.flag"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0start.ps1"
echo.
pause
