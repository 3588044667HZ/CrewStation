@echo off
setlocal EnableExtensions

set "STARTUP=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup"
set "LNK=%STARTUP%\CrewStation Server.lnk"
set "LEGACY_LNK=%STARTUP%\OpenCode Server.lnk"

if exist "%LNK%" (
  echo [CrewStation] Autostart: enabled
  echo [CrewStation] Shortcut: %LNK%
  exit /b 0
)

if exist "%LEGACY_LNK%" (
  echo [CrewStation] Autostart: enabled (legacy)
  echo [CrewStation] Shortcut: %LEGACY_LNK%
  exit /b 0
)

echo [CrewStation] Autostart: disabled
exit /b 0
