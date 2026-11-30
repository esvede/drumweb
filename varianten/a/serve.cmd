@echo off
rem Serveert de groovebox lokaal. Web MIDI werkt alleen op een veilige context,
rem en http://localhost telt als veilig. Serveert de map erboven, zodat ../../kit laadt.
cd /d "%~dp0..\.."
echo.
echo   Groovebox A:  http://localhost:8788/varianten/a/
echo   Stoppen met Ctrl+C.
echo.
start "" "http://localhost:8788/varianten/a/"
python -m http.server 8788 --bind 127.0.0.1
