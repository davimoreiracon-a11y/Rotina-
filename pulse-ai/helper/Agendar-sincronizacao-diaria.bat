@echo off
rem Pulse AI - cria uma tarefa do Windows que sincroniza todo dia no horario escolhido.
chcp 65001 >nul
cd /d "%~dp0"
set /p HORA=Horario da sincronizacao diaria (HH:MM, ex. 08:30): 
if "%HORA%"=="" set HORA=08:30
schtasks /create /f /sc daily /st %HORA% /tn "Pulse AI - sincronizar pulseira" /tr "\"%~dp0Sincronizar.bat\" auto"
if %ERRORLEVEL%==0 (echo Agendado para todos os dias as %HORA%. O notebook precisa estar ligado e com voce logado.) else (echo Nao foi possivel agendar.)
pause
