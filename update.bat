@echo off
chcp 65001 >nul
cd /d "%~dp0"
title PRTS Terminal - Update / Publish
if exist "update.bat.new" move /y "update.bat.new" "update.bat" >nul && start "" "%~f0" %* && exit /b
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\update.ps1" %* & pause & exit /b
