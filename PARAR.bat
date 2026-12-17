@echo off
cd /d "%~dp0"
docker compose down
echo Parado. Os dados foram mantidos.
pause
