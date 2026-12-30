@echo off
chcp 65001 >nul
cd /d "%~dp0"
title PMS 打包更新包
echo.
echo  正在打包更新 zip（依赖未变时不含 node_modules）...
echo.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0deploy\pack-release.ps1" -Update
echo.
pause
