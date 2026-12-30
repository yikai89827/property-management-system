@echo off
chcp 65001 >nul
cd /d "%~dp0"
title 物业管理系统 更新
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0update.ps1"
echo.
pause
