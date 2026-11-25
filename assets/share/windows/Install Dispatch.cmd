@echo off
rem Puts the sign-in settings for Google and Microsoft where Dispatch finds them, then installs Dispatch.
cd /d "%~dp0"
if not exist files\oauth.json (
  echo Unzip the whole folder first ^(right-click the zip, Extract All^), then run Install Dispatch from there.
  pause
  exit /b 1
)
if not exist "%APPDATA%\Dispatch" mkdir "%APPDATA%\Dispatch"
copy /y files\oauth.json "%APPDATA%\Dispatch\oauth.json" >nul
for %%f in ("files\Dispatch Setup *.exe") do start "" "%%~f"
