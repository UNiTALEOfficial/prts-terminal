@echo off
chcp 65001 >nul
cd /d "%~dp0"
title PRTS Terminal - Publish to GitHub
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\publish-github.ps1" %* & pause & exit /b
