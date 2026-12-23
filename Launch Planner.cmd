@echo off
setlocal DisableDelayedExpansion
pushd "%~dp0" >nul 2>&1
if errorlevel 1 goto folder
if exist "%~dp0runtime\node.exe" set "PATH=%~dp0runtime;%PATH%"
where node.exe >nul 2>&1
if errorlevel 1 goto node
node.exe -e "process.exit(Number(process.versions.node.split('.')[0]) >= 24 ? 0 : 1)" >nul 2>&1
if errorlevel 1 goto node
if /I "%~1"=="--check" goto check
node.exe "scripts\windows\launch.mjs"
goto done
:check
node.exe "scripts\windows\launch.mjs" --check
:done
if errorlevel 1 goto failed
popd
exit /b 0
:node
echo Install Node.js 24 LTS from https://nodejs.org/ and reopen this launcher.
echo See docs\windows.md for setup instructions.
:failed
popd
if /I not "%~1"=="--check" pause
exit /b 1
:folder
echo Cannot open the planner folder. Extract the project to a writable local folder.
pause
exit /b 1
