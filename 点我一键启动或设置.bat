@echo off
setlocal
chcp 65001 >nul 2>&1
cd /d "%~dp0"

set "PS_SCRIPT=%~dp0scripts\install-windows.ps1"
if not exist "%PS_SCRIPT%" (
  echo [ERROR] Missing installer script: %PS_SCRIPT%
  pause
  exit /b 1
)

set "PS_EXE=powershell.exe"
where powershell.exe >nul 2>&1
if errorlevel 1 (
  if exist "%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" (
    set "PS_EXE=%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe"
  )
)

"%PS_EXE%" -NoProfile -ExecutionPolicy Bypass -File "%PS_SCRIPT%" -OpenPanel %*
set "EXIT_CODE=%ERRORLEVEL%"
if %EXIT_CODE% neq 0 (
  echo.
  echo [ERROR] Antigravity Auto Handoff setup or launch failed with exit code %EXIT_CODE%.
  echo Please check the error message above.
  pause
  exit /b %EXIT_CODE%
)

exit /b 0
