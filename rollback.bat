@echo off
chcp 65001 >nul
cd /d "%~dp0"
title PRTS Terminal - Rollback
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\update.ps1" -Rollback & pause & exit /b
