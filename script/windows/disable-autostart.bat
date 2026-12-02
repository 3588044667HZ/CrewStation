@echo off
setlocal EnableExtensions

set "STARTUP=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup"
set "LNK=%STARTUP%\CrewStation Server.lnk"
set "LEGACY_LNK=%STARTUP%\OpenCode Server.lnk"

if not exist "%LNK%" if not exist "%LEGACY_LNK%" (
  echo [CrewStation] Autostart is already disabled.
  exit /b 0
)

del /q "%LNK%" >nul 2>&1
del /q "%LEGACY_LNK%" >nul 2>&1
if exist "%LNK%" (
  echo [CrewStation] Failed to remove %LNK%
  exit /b 1
)
if exist "%LEGACY_LNK%" (
  echo [CrewStation] Failed to remove %LEGACY_LNK%
  exit /b 1
)

echo [CrewStation] Autostart disabled.
exit /b 0
