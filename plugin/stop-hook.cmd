@echo off
setlocal
chcp 65001 >nul 2>&1
where node >nul 2>&1
if %errorlevel% equ 0 (
  node "%~dp0stop-hook.mjs" 2>nul
  if errorlevel 1 echo {}
  exit /b 0
)
if exist "%LOCALAPPDATA%\Programs\antigravity\Antigravity.exe" (
  set "ELECTRON_RUN_AS_NODE=1"
  "%LOCALAPPDATA%\Programs\antigravity\Antigravity.exe" "%~dp0stop-hook.mjs" 2>nul
  if errorlevel 1 echo {}
  exit /b 0
)
if exist "%ProgramFiles%\Antigravity\Antigravity.exe" (
  set "ELECTRON_RUN_AS_NODE=1"
  "%ProgramFiles%\Antigravity\Antigravity.exe" "%~dp0stop-hook.mjs" 2>nul
  if errorlevel 1 echo {}
  exit /b 0
)
if exist "%LOCALAPPDATA%\Programs\Antigravity - Insiders\Antigravity - Insiders.exe" (
  set "ELECTRON_RUN_AS_NODE=1"
  "%LOCALAPPDATA%\Programs\Antigravity - Insiders\Antigravity - Insiders.exe" "%~dp0stop-hook.mjs" 2>nul
  if errorlevel 1 echo {}
  exit /b 0
)
if exist "%ProgramFiles%\Antigravity - Insiders\Antigravity - Insiders.exe" (
  set "ELECTRON_RUN_AS_NODE=1"
  "%ProgramFiles%\Antigravity - Insiders\Antigravity - Insiders.exe" "%~dp0stop-hook.mjs" 2>nul
  if errorlevel 1 echo {}
  exit /b 0
)
echo {}
exit /b 0
