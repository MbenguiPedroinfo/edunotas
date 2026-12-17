@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo ============================================================
echo  ATENCAO: isto APAGA a versao anterior e TODOS os seus dados
echo  (alunos e notas) e instala a versao nova do zero.
echo ============================================================
set /p OK=Escreva SIM para continuar: 
if /I not "%OK%"=="SIM" exit /b
docker compose down -v --remove-orphans
docker compose -f docker-compose.yml -f docker-compose.local.yml up --build -d
if errorlevel 1 (echo. & echo ERRO: veja se o Docker Desktop esta aberto. & pause & exit /b)
timeout /t 8 >nul
start http://localhost:3000
echo.
echo Pronto. Utilizador e palavra-passe do administrador estao no ficheiro .env
pause
