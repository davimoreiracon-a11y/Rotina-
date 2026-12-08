@echo off
rem Pulse AI - liga a sincronizacao AUTOMATICA: de hora em hora, escondida (sem janela).
rem Roda enquanto o notebook estiver ligado e com voce logado. Nao precisa ser administrador.
chcp 65001 >nul
cd /d "%~dp0"
set TAREFA=Pulse AI - sincronizar pulseira
echo Ativando a sincronizacao automatica da pulseira...
schtasks /create /f /sc hourly /mo 1 /tn "%TAREFA%" /tr "wscript.exe \"%~dp0sincronizar-oculto.vbs\"" >nul
if not %ERRORLEVEL%==0 (
  echo Nao foi possivel criar a tarefa no Agendador do Windows.
  pause
  exit /b 1
)
rem Permite rodar na bateria e recuperar horarios perdidos (notebook suspenso).
powershell -NoProfile -ExecutionPolicy Bypass -Command "$s = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 15) -MultipleInstances IgnoreNew; Set-ScheduledTask -TaskName '%TAREFA%' -Settings $s | Out-Null" >nul 2>nul
if not %ERRORLEVEL%==0 echo Aviso: nao consegui liberar a execucao na bateria; ela vai rodar quando o notebook estiver na tomada.
rem Primeira sincronizacao agora, para conferir.
schtasks /run /tn "%TAREFA%" >nul
echo.
echo Pronto! A pulseira vai sincronizar sozinha de hora em hora.
echo A primeira sincronizacao ja comecou (leva 1 a 2 minutos, sem janela).
echo Para conferir: abra o Pulse AI no iPhone daqui a pouco, ou veja o arquivo ultimo_resultado.txt.
echo Para desligar: Desativar-sincronizacao-automatica.bat
pause
