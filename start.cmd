@echo off
chcp 65001 >nul
cd /d "%~dp0"
set "PORT=8123"
set "URL=http://127.0.0.1:%PORT%/index.html"

where python >nul 2>nul
if not errorlevel 1 (
  set "PY=python"
  goto run
)

where py >nul 2>nul
if not errorlevel 1 (
  set "PY=py -3"
  goto run
)

echo.
echo Python не найден. Установите Python 3 с python.org (галочка "Add to PATH")
echo или запустите в этой папке любой статический сервер вручную.
echo.
pause
exit /b 1

:run
echo Локальный сервер: %URL%
echo Закрыть сервер: Ctrl+C в этом окне
REM браузер открываем с задержкой, когда сервер уже поднялся
start "" /b powershell -NoProfile -WindowStyle Hidden -Command "Start-Sleep -Seconds 2; Start-Process '%URL%'"
%PY% -m http.server %PORT% --bind 127.0.0.1