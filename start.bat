@echo off
rem Les accents des messages s'affichent correctement en UTF-8.
chcp 65001 >nul
cd /d "%~dp0"
rem Installe ou met à jour les bibliothèques (rapide si rien n'a changé).
call npm install --no-audit --no-fund --loglevel=error
if errorlevel 1 (
  echo.
  echo L'installation ^(npm install^) a échoué. Node.js est-il installé ? https://nodejs.org/
  pause
  exit /b 1
)

rem Ouvre la page de contrôle dans sa propre fenêtre de navigateur, qui continue à pleine
rem vitesse même cachée (par exemple par un jeu en plein écran). Normalement Windows signale
rem au navigateur que la fenêtre est masquée et le navigateur la ralentit ou la met en pause.
rem Ces options ne marchent que dans un profil séparé (data\browser) : fenêtre et processus à part.
set "URL=http://localhost:8417"
set "BROWSER="
if exist "%ProgramFiles%\Google\Chrome\Application\chrome.exe" set "BROWSER=%ProgramFiles%\Google\Chrome\Application\chrome.exe"
if not defined BROWSER if exist "%LocalAppData%\Google\Chrome\Application\chrome.exe" set "BROWSER=%LocalAppData%\Google\Chrome\Application\chrome.exe"
if not defined BROWSER if exist "%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe" set "BROWSER=%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe"
if not defined BROWSER if exist "%ProgramFiles%\Microsoft\Edge\Application\msedge.exe" set "BROWSER=%ProgramFiles%\Microsoft\Edge\Application\msedge.exe"

if defined BROWSER (
  start "" "%BROWSER%" --app=%URL% --user-data-dir="%~dp0data\browser" --no-first-run --no-default-browser-check ^
    --disable-features=CalculateNativeWinOcclusion --disable-backgrounding-occluded-windows ^
    --disable-renderer-backgrounding --disable-background-timer-throttling ^
    --autoplay-policy=no-user-gesture-required
) else (
  start "" %URL%
)
node server.js
pause
