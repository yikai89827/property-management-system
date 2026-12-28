@echo off
chcp 65001 >nul
cd /d "%~dp0"
title 物业管理系统 一键部署
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1"
echo.
pause
