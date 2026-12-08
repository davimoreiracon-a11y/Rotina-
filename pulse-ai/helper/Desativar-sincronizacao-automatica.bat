@echo off
rem Pulse AI - desliga a sincronizacao automatica.
chcp 65001 >nul
schtasks /delete /f /tn "Pulse AI - sincronizar pulseira"
if %ERRORLEVEL%==0 (echo Sincronizacao automatica desligada.) else (echo Nao havia sincronizacao automatica ligada.)
pause
