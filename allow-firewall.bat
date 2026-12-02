@echo off
rem Allows phones on the SAME local network to reach ProScan (ports 8000-8019). Run once.
net session >nul 2>nul
if errorlevel 1 (
  powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
  exit /b
)
netsh advfirewall firewall delete rule name="ProScan Studio" >nul 2>nul
netsh advfirewall firewall add rule name="ProScan Studio" dir=in action=allow protocol=TCP localport=8000-8019 remoteip=localsubnet profile=any
echo.
echo To remove this rule later:  netsh advfirewall firewall delete rule name="ProScan Studio"
pause
