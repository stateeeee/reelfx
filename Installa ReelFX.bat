@echo off
rem Doppio clic: installa o ripara Reel Syntech su Windows (stesso effetto del comando di installa.ps1).
title Installazione Reel Syntech
powershell -NoProfile -ExecutionPolicy Bypass -Command "irm https://raw.githubusercontent.com/stateeeee/reelfx/main/installa.ps1 | iex"
echo.
pause
