@echo off
chcp 65001 >nul
cd /d "%~dp0"
docker compose -f docker-compose.yml -f docker-compose.local.yml up --build -d
if errorlevel 1 (echo. & echo ERRO: veja se o Docker Desktop esta aberto. & pause & exit /b)
timeout /t 5 >nul
start http://localhost:3000
