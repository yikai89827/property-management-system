@echo off
chcp 65001 >nul
cd /d "%~dp0"
title PMS 打包部署包
echo.
echo  正在打包前后端部署 zip...
echo.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0deploy\pack-release.ps1"
echo.
pause
