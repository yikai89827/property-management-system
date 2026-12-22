@echo off
chcp 65001 >nul
cd /d "%~dp0"
title 发布 License 服务
echo.
echo  即将把 License 服务部署到阿里云...
echo.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0deploy\publish-license.ps1"
echo.
pause
