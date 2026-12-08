@echo off
rem Pulse AI - leitura de teste: le a pulseira e salva ultimo_lote.json. NAO envia nada.
chcp 65001 >nul
cd /d "%~dp0"
set PY=python
where python >nul 2>nul || set PY=py
echo Lendo a pulseira (teste, nada sera enviado)...
echo Lembre: Bluetooth do celular DESLIGADO.
echo.
%PY% -m pulse_helper sync --days 1 --dry-run
echo.
echo Resultado salvo em ultimo_lote.json
pause
