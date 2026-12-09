@echo off
pushd "%~dp0"
set "skipBuild=0"
for %%A in (%*) do (
  if "%%~A"=="--check" set "skipBuild=1"
  if "%%~A"=="--restore" set "skipBuild=1"
  if "%%~A"=="--help" set "skipBuild=1"
  if "%%~A"=="-h" set "skipBuild=1"
)
if "%skipBuild%"=="0" (
  call npm run build
  if errorlevel 1 (
    popd
    exit /b 1
  )
)
node "%~dp0scripts\deploy.mjs" %*
set "patchExit=%errorlevel%"
popd
exit /b %patchExit%
