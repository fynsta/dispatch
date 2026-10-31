@echo off
rem Puts the sign-in settings for Google and Microsoft where Dispatch finds them, then installs Dispatch.
cd /d "%~dp0"
if not exist oauth.json (
  echo Unzip the whole folder first ^(right-click the zip, Extract All^), then run setup.cmd from there.
  pause
  exit /b 1
)
if not exist "%APPDATA%\Dispatch" mkdir "%APPDATA%\Dispatch"
copy /y oauth.json "%APPDATA%\Dispatch\oauth.json" >nul
for %%f in ("Dispatch Setup *.exe") do start "" "%%f"
