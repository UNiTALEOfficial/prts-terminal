@echo off
chcp 936 >nul
cd /d "%~dp0"
title PRTS Terminal - Update
if exist "update.bat.new" move /y "update.bat.new" "update.bat" >nul && start "" "%~f0" %* && exit /b

rem 内部参数：--local 本地更新窗口，--publish 推送与发布窗口
if /i "%~1"=="--local" goto :local
if /i "%~1"=="--publish" goto :publish

rem 把 prts-update-*.zip 拖到本文件上：只做本地更新，不碰 GitHub
if not "%~1"=="" (
  powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\update.ps1" %*
  pause
  exit /b
)

rem 正常双击：两个窗口一起出来，本地更新完再上传发布
del "%TEMP%\prts-local-update.flag" >nul 2>nul
rem 两个窗口正常显示，本地更新与推送发布各占一个窗口
start "PRTS 本地更新" "%~f0" --local
start "PRTS 推送与发布" "%~f0" --publish
exit /b

:local
title PRTS Terminal - Local Update
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\update.ps1"
if errorlevel 1 (echo fail>"%TEMP%\prts-local-update.flag") else (echo ok>"%TEMP%\prts-local-update.flag")
echo.
pause
exit /b

:publish
title PRTS Terminal - Push and Release
echo 等待本地更新完成……
set /a n=0
:wait
if exist "%TEMP%\prts-local-update.flag" goto :ready
set /a n+=1
if %n% geq 900 goto :timeout
timeout /t 1 /nobreak >nul
goto :wait
:timeout
echo.
echo [跳过] 等了 15 分钟本地更新还没结束，取消上传与发布。
pause
exit /b
:ready
set FLAG=
set /p FLAG=<"%TEMP%\prts-local-update.flag"
del "%TEMP%\prts-local-update.flag" >nul 2>nul
if /i not "%FLAG%"=="ok" (
  echo.
  echo [跳过] 本地更新没有成功，取消上传与发布。
  pause
  exit /b
)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\publish-github.ps1"
echo.
pause
exit /b
