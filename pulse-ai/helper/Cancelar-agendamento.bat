@echo off
rem Pulse AI - remove a sincronizacao diaria agendada.
chcp 65001 >nul
schtasks /delete /f /tn "Pulse AI - sincronizar pulseira"
pause
