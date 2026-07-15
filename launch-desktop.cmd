@echo off
setlocal
REM ============================================================================
REM  GILD desktop launcher  --  double-click to build (if needed) + open the app
REM ----------------------------------------------------------------------------
REM  Delegates to  ./tasks.ps1 desktop.  In dev this runs the LIVE repo backend
REM  (your latest edits), so it always reflects current code -- no re-freeze
REM  needed to test. First run installs Electron (~200 MB) and builds the UI.
REM
REM  Usage:  double-click this file, or run  .\launch-desktop.cmd
REM ============================================================================

cd /d "%~dp0"

REM Defensive: a stray ELECTRON_RUN_AS_NODE makes `electron .` boot as plain Node.
set "ELECTRON_RUN_AS_NODE="

echo(
echo   Launching GILD desktop app...
echo(

powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0tasks.ps1" desktop

if errorlevel 1 (
  echo(
  echo   GILD exited with an error ^(code %errorlevel%^).
  echo   First run? Make sure you have run  .\tasks.ps1 setup  once.
  echo(
  pause
)

endlocal
