# Installa (o ripara) Reel Syntech su Windows 10/11 con un solo comando, da PowerShell:
#
#   irm https://raw.githubusercontent.com/stateeeee/reelfx/main/installa.ps1 | iex
#
# Cartella: %LOCALAPPDATA%\ReelFX (o $env:REELFX_DIR). Non servono diritti di amministratore.
# Dopo l'installazione l'app controlla da sola gli aggiornamenti a ogni avvio (server\update.py).
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
function Say($t) { Write-Host "`n$t" -ForegroundColor Cyan }
function Die($t) { Write-Host "`n[X] $t" -ForegroundColor Red; throw $t }

$Dest = if ($env:REELFX_DIR) { $env:REELFX_DIR } else { Join-Path $env:LOCALAPPDATA 'ReelFX' }
$ZipUrl = if ($env:REELFX_ZIP_URL) { $env:REELFX_ZIP_URL } else { 'https://github.com/stateeeee/reelfx/archive/refs/heads/main.zip' }
Say "Reel Syntech - installazione in $Dest"
if (-not [Environment]::Is64BitOperatingSystem) { Die 'Serve Windows a 64 bit.' }

# 1) spazio su disco (librerie ~1.5 GB, modelli AI ~2 GB)
$drive = (Get-Item $env:LOCALAPPDATA).PSDrive
if ($drive.Free -lt 4GB -and -not (Test-Path (Join-Path $Dest '.venv'))) { Die "Spazio libero insufficiente su $($drive.Name): servono circa 4 GB." }

# 2) Python 3.12 (installazione per l'utente, senza amministratore)
function Find-Python {
  foreach ($p in @("$env:LOCALAPPDATA\Programs\Python\Python312\python.exe", "$env:ProgramFiles\Python312\python.exe")) { if (Test-Path $p) { return $p } }
  try { $o = (& py -3.12 -c "import sys;print(sys.executable)" 2>$null); if ($o) { return $o.Trim() } } catch {}
  return $null
}
$Py312 = Find-Python
if (-not $Py312) {
  Say 'Installo Python 3.12...'
  $inst = Join-Path $env:TEMP 'python-3.12.8-amd64.exe'
  Invoke-WebRequest 'https://www.python.org/ftp/python/3.12.8/python-3.12.8-amd64.exe' -OutFile $inst
  Start-Process $inst -ArgumentList '/quiet', 'InstallAllUsers=0', 'PrependPath=0', 'Include_test=0', 'Include_launcher=0' -Wait
  Remove-Item $inst -ErrorAction SilentlyContinue
  $Py312 = Find-Python
  if (-not $Py312) { Die 'Installazione di Python non riuscita.' }
}

# 3) file dell'app (aggiornamento: .venv e .work restano)
Say 'Scarico Reel Syntech...'
$tmp = Join-Path $env:TEMP ('reelfx-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Force -Path $tmp | Out-Null
Invoke-WebRequest $ZipUrl -OutFile "$tmp\reelfx.zip"
Expand-Archive "$tmp\reelfx.zip" -DestinationPath $tmp
$src = Get-ChildItem $tmp -Directory | Select-Object -First 1
New-Item -ItemType Directory -Force -Path $Dest | Out-Null
Get-ChildItem $Dest -Force | Where-Object { $_.Name -notin '.venv', '.work' } | Remove-Item -Recurse -Force
Copy-Item "$($src.FullName)\*" $Dest -Recurse -Force
Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue
Set-Location $Dest
New-Item -ItemType Directory -Force -Path '.work' | Out-Null

# 4) ffmpeg (copia locale nella cartella dell'app, non tocca il resto del PC)
if (-not (Get-ChildItem '.work\ffmpeg' -Recurse -Filter ffmpeg.exe -ErrorAction SilentlyContinue) -and -not (Get-Command ffmpeg -ErrorAction SilentlyContinue)) {
  Say 'Scarico ffmpeg...'
  $z = Join-Path $env:TEMP 'ffmpeg-win.zip'
  Invoke-WebRequest 'https://github.com/BtbN/FFmpeg-Builds/releases/latest/download/ffmpeg-master-latest-win64-gpl.zip' -OutFile $z
  Expand-Archive $z -DestinationPath '.work\ffmpeg' -Force
  Remove-Item $z -ErrorAction SilentlyContinue
}

# 5) ambiente Python con le versioni testate
$env:PYTHONUTF8 = '1'
if (-not (Test-Path '.venv\Scripts\python.exe')) { Say "Creo l'ambiente Python..."; & $Py312 -m venv .venv }
$Py = Join-Path $Dest '.venv\Scripts\python.exe'
Say 'Installo le librerie (qualche minuto)...'
& $Py -m pip install --no-cache-dir --disable-pip-version-check -q -r requirements-win.txt
if ($LASTEXITCODE -ne 0) { Die 'Installazione delle librerie non riuscita.' }

# 6) modelli AI (l'unico momento in cui serve internet per i modelli)
Say 'Scarico i modelli AI se mancano (~2 GB)...'
Push-Location server; & $Py prefetch.py; Pop-Location
& $Py server\update.py --mark
New-Item -ItemType Directory -Force -Path (Join-Path $env:USERPROFILE 'Videos\ReelFX') | Out-Null

# 7) icona e collegamenti (Desktop + menu Start)
& $Py -c "from PIL import Image; Image.open('logo/reelfx-icona.png').convert('RGBA').save('ReelFX.ico', sizes=[(256,256),(64,64),(48,48),(32,32),(16,16)])"
$sh = New-Object -ComObject WScript.Shell
foreach ($dir in @([Environment]::GetFolderPath('Desktop'), (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs'))) {
  $l = $sh.CreateShortcut((Join-Path $dir 'Reel Syntech.lnk'))
  $l.TargetPath = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"
  $l.Arguments = "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$Dest\ReelFX.ps1`""
  $l.WorkingDirectory = $Dest
  $l.IconLocation = "$Dest\ReelFX.ico"
  $l.WindowStyle = 7
  $l.Save()
}

Say 'Reel Syntech e installato.'
Write-Host "Lo trovi sul Desktop e nel menu Start. Si aggiorna da solo a ogni avvio (serve internet solo per l'aggiornamento)."
if (-not $env:REELFX_NO_OPEN) { Start-Process "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" -ArgumentList '-NoProfile','-WindowStyle','Hidden','-ExecutionPolicy','Bypass','-File',"$Dest\ReelFX.ps1" }
