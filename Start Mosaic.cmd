@echo off
rem Double-click this file to start Mosaic (while it is still being built).
rem It installs what's needed the first time, builds the app, then opens it.
cd /d "%~dp0"
if not exist node_modules (
  echo First start: installing parts, this takes a few minutes...
  call npm install || goto :error
)
if not exist node_modules\electron\dist\electron.exe (
  echo Downloading Electron...
  call node node_modules\electron\install.js || goto :error
)
echo Building Mosaic...
call npm run build >nul || goto :error
call npx electron-vite preview --skipBuild
goto :eof
:error
echo.
echo Something went wrong. Please copy the text above and send it to Claude.
pause
