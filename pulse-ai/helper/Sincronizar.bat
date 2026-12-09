@echo off
rem Pulse AI - le a pulseira e ENVIA os dados ao Pulse AI.
rem Use "Sincronizar.bat auto" para rodar sem esperar tecla (agendamento).
chcp 65001 >nul
cd /d "%~dp0"
set PY=python
where python >nul 2>nul || set PY=py
echo ================================================== >> sincronizacao.log
echo %date% %time% >> sincronizacao.log
echo Sincronizando a pulseira com o Pulse AI...
echo Se falhar: feche o QWatch Pro no celular (a pulseira aceita uma conexao por vez).
echo.
%PY% -m pulse_helper sync --days 7 > ultimo_resultado.txt 2>&1
set RC=%ERRORLEVEL%
type ultimo_resultado.txt
type ultimo_resultado.txt >> sincronizacao.log
echo.
if %RC%==0 (echo Concluido. Abra o Pulse AI no iPhone.) else (echo Falhou. Veja a mensagem acima ou o arquivo sincronizacao.log)
if /i not "%~1"=="auto" pause
exit /b %RC%
