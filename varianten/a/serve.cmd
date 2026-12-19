@echo off
rem Serveert Drumweb lokaal. Web MIDI werkt alleen op een veilige context,
rem en http://localhost telt als veilig. Serveert de map erboven, zodat ../../kit laadt.
cd /d "%~dp0..\.."
rem De map eigen-kits (kits die de muziekkamer bewaart) met een lege lijst als hij er nog niet is.
if not exist "eigen-kits" mkdir "eigen-kits"
if not exist "eigen-kits\lijst.json" >"eigen-kits\lijst.json" echo {"kits":[]}
echo.
echo   Drumweb:  http://localhost:8788/varianten/a/
echo   Stoppen met Ctrl+C.
echo.
start "" "http://localhost:8788/varianten/a/"
python -m http.server 8788 --bind 127.0.0.1
