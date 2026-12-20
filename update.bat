@echo off
chcp 65001 >nul
cd /d "%~dp0"
title PRTS Terminal - Update
if exist "update.bat.new" move /y "update.bat.new" "update.bat" >nul && start "" "%ComSpec%" /d /k call "%~f0" %* && exit /b

rem 内部参数：--local 只做本地更新，--publish 只做推送与发布
if /i "%~1"=="--local" goto :local
if /i "%~1"=="--publish" goto :publish

rem 把 prts-update-*.zip 拖到本文件上：只做本地更新，不动 GitHub
if "%~1"=="" goto :launch
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\update.ps1" %*
set "RC=%ERRORLEVEL%"
echo.
if "%RC%"=="0" echo [完成] 更新已应用。
if "%RC%"=="10" echo [无变化] 已经是当前版本。
if "%RC%"=="11" echo [已取消] 未应用更新。
if "%RC%"=="1" echo [失败] 更新失败，请看上面的报错。
pause
exit /b %RC%

:launch
rem 每次双击生成唯一的运行标识，避免上次残留标记或并发启动互相干扰
set "RUN="
for /f "usebackq delims=" %%i in (`powershell -NoProfile -Command "[guid]::NewGuid().ToString('N')"`) do set "RUN=%%i"
if not defined RUN set "RUN=%RANDOM%_%RANDOM%_%TIME:~6,2%%TIME:~9,2%"
set "RUN=%RUN: =0%"
set "FLAG=%TEMP%\prts-local-update-%RUN%.flag"
if exist "%FLAG%" del /f /q "%FLAG%" >nul 2>nul
rem 两个独立窗口并行：本地更新装完立刻重开 PRTS，上传与发布单独一个窗口
start "PRTS 本地更新" "%ComSpec%" /d /k call "%~f0" --local "%RUN%"
start "PRTS 推送与发布" "%ComSpec%" /d /k call "%~f0" --publish "%RUN%"
exit /b

:local
set "RUN=%~2"
if not defined RUN set "RUN=manual_%RANDOM%"
set "FLAG=%TEMP%\prts-local-update-%RUN%.flag"
title PRTS Terminal - Local Update
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\update.ps1"
set "RC=%ERRORLEVEL%"
set "RES=fail"
if "%RC%"=="0" set "RES=applied"
if "%RC%"=="10" set "RES=nochange"
if "%RC%"=="11" set "RES=cancelled"
> "%FLAG%" echo %RES%:%RC%
echo.
if "%RES%"=="applied" echo [完成] 更新已应用。
if "%RES%"=="nochange" echo [无变化] 已经是当前版本。
if "%RES%"=="cancelled" echo [已取消] 未应用更新。
if "%RES%"=="fail" echo [失败] 更新失败（退出码 %RC%）。
pause
exit /b %RC%

:publish
set "RUN=%~2"
if not defined RUN set "RUN=manual_%RANDOM%"
set "FLAG=%TEMP%\prts-local-update-%RUN%.flag"
title PRTS Terminal - Push and Release
echo 等待本地更新完成……
set /a n=0
:wait
if exist "%FLAG%" goto :ready
set /a n+=1
if %n% geq 900 goto :timeout
timeout /t 1 /nobreak >nul
goto :wait
:timeout
echo.
echo [超时] 等待 15 分钟本地更新还没有结束，取消上传与发布。
if exist "%FLAG%" del /f /q "%FLAG%" >nul 2>nul
pause
exit /b 1
:ready
rem 等写入方释放后再读
timeout /t 1 /nobreak >nul
set "FLAGV="
set /p FLAGV=<"%FLAG%"
del /f /q "%FLAG%" >nul 2>nul
if /i "%FLAGV%"=="applied:0" goto :dopub
if /i "%FLAGV%"=="nochange:10" goto :dopub
echo.
echo [跳过] 本地更新未成功或已取消（%FLAGV%），取消上传与发布。
pause
exit /b 1
:dopub
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\publish-github.ps1"
echo.
pause
exit /b
