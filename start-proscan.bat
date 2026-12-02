@echo off
setlocal
cd /d "%~dp0"
title ProScan Studio

rem 1) Portable Python downloaded earlier
if exist "python\python.exe" goto portable

rem 2) Python already installed on this PC
py -3 -c "import sys; sys.exit(sys.version_info < (3,7))" >nul 2>nul
if not errorlevel 1 goto launcher
python -c "import sys; sys.exit(sys.version_info < (3,7))" >nul 2>nul
if not errorlevel 1 goto system

rem 3) First run: download portable Python from python.org into this folder
echo.
echo Python not found. Downloading portable Python (first time only)...
echo Please wait. Internet connection is needed.
set "ARCH=amd64"
if /i "%PROCESSOR_ARCHITECTURE%"=="ARM64" set "ARCH=arm64"
if /i "%PROCESSOR_ARCHITECTURE%"=="x86" if not defined PROCESSOR_ARCHITEW6432 set "ARCH=win32"
set "PYURL=https://www.python.org/ftp/python/3.12.10/python-3.12.10-embed-%ARCH%.zip"

powershell -NoProfile -ExecutionPolicy Bypass -Command "$ErrorActionPreference='Stop'; $ProgressPreference='SilentlyContinue'; [Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12; if (Test-Path python_tmp) { Remove-Item python_tmp -Recurse -Force }; Invoke-WebRequest -UseBasicParsing -Uri $env:PYURL -OutFile python.zip; Expand-Archive python.zip -DestinationPath python_tmp -Force; $s = Get-AuthenticodeSignature python_tmp\python.exe; if ($s.Status -ne 'Valid' -or $s.SignerCertificate.Subject -notmatch 'Python Software Foundation') { throw 'Signature check failed' }; if (Test-Path python) { Remove-Item python -Recurse -Force }; Rename-Item python_tmp python; Remove-Item python.zip"
if errorlevel 1 goto failed
echo Python is ready.

:portable
"python\python.exe" server.py
goto end

:launcher
py -3 server.py
goto end

:system
python server.py
goto end

:failed
echo.
echo Could not set up Python automatically.
echo Check the internet connection and run this file again,
echo or install Python 3 manually from https://www.python.org/downloads/

:end
echo.
pause
