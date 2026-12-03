@echo off
chcp 65001 >nul
cd /d "%~dp0"
title PRTS Terminal

where node >nul 2>nul
if errorlevel 1 (
  echo [PRTS] 未检测到 Node.js，请先安装 Node.js 18 或更高版本：https://nodejs.org/
  pause
  exit /b 1
)

if not exist "node_modules\electron" (
  echo [PRTS] 首次启动，正在安装依赖（使用国内镜像）……
  set ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/
  call npm install --registry=https://registry.npmmirror.com
  if errorlevel 1 (
    echo [PRTS] 依赖安装失败，请检查网络后重试。
    pause
    exit /b 1
  )
)

if not exist "node_modules\electron\dist\electron.exe" (
  echo [PRTS] 找不到 electron.exe，依赖可能没装完整。删掉 node_modules 文件夹后重新启动试试。
  pause
  exit /b 1
)

rem 不要用 call npm start：npm 会一直占着一个控制台窗口，整个使用期间都挂在任务栏上。
rem 直接起 electron.exe（GUI 程序，自己不带控制台），这个窗口立刻就关掉了。
start "" "node_modules\electron\dist\electron.exe" .
exit /b
