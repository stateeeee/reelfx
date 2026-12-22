# Reel Syntech (Windows) — avvia il motore AI locale e apre l'app in una finestra dedicata.
# Controlla da solo gli aggiornamenti a ogni avvio. Chiudi la finestra: anche il motore si ferma.
$ErrorActionPreference = 'Stop'
$env:PYTHONUTF8 = '1'
$env:REELFX_WATCH_PARENT = "$PID"   # se questo script viene chiuso di colpo il motore si spegne da solo
Add-Type -AssemblyName System.Windows.Forms
function Msg($t) { [void][System.Windows.Forms.MessageBox]::Show($t, 'Reel Syntech') }
# ferma il motore e i programmi che ha avviato (Demucs, Whisper, ffmpeg)
function Stop-Tree($p) { try { Start-Process taskkill.exe -ArgumentList '/PID', $p.Id, '/T', '/F' -WindowStyle Hidden -Wait } catch {} }

$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $Root
$Py = Join-Path $Root '.venv\Scripts\python.exe'
$Url = 'http://127.0.0.1:8765'
if (-not (Test-Path $Py)) { Msg "Reel Syntech non è ancora installato. Esegui 'Installa ReelFX.bat'."; exit 1 }
New-Item -ItemType Directory -Force -Path '.work' | Out-Null
function Test-Health {
  try { (Invoke-WebRequest "$Url/api/health" -UseBasicParsing -TimeoutSec 2).Content -match '"ok":\s*true' } catch { $false }
}

# Un avvio alla volta: un secondo doppio clic durante un aggiornamento farebbe partire il motore vecchio.
# Se l'app è già aperta si apre solo un'altra finestra.
$Mutex = New-Object System.Threading.Mutex($false, 'Local\ReelSyntech')
try { $Mine = $Mutex.WaitOne(0) } catch { $Mine = $true }   # eccezione = l'avvio precedente è stato chiuso di colpo: ora è nostro
if (-not $Mine -and -not (Test-Health)) {
  Msg "Reel Syntech si sta già avviando (forse scarica un aggiornamento): la finestra si apre da sola tra poco."; exit
}

# Finché si aggiorna e si avvia non c'è ancora una finestra: avviso vicino all'orologio
$Tray = $null
try {
  Add-Type -AssemblyName System.Drawing
  $Tray = New-Object System.Windows.Forms.NotifyIcon
  $Tray.Icon = New-Object System.Drawing.Icon (Join-Path $Root 'ReelFX.ico')
  $Tray.Text = 'Reel Syntech'
  $Tray.Visible = $true
  $Tray.ShowBalloonTip(4000, 'Reel Syntech', 'Avvio in corso: la finestra si apre tra poco.', [System.Windows.Forms.ToolTipIcon]::Info)
} catch {}

# Aggiornamento automatico (pochi secondi; offline salta senza errori)
if ($Mine -and -not $env:REELFX_NO_UPDATE) {
  try { Start-Process $Py -ArgumentList 'server\update.py' -WorkingDirectory $Root -WindowStyle Hidden -Wait `
          -RedirectStandardOutput '.work\update.log' -RedirectStandardError '.work\update.err.log' } catch {}
}

$Server = $null
if (-not (Test-Health)) {
  if (Get-NetTCPConnection -LocalPort 8765 -State Listen -ErrorAction SilentlyContinue) {
    Msg 'La porta 8765 è occupata da un altro programma: chiudilo e riapri Reel Syntech.'; exit 1
  }
  $Server = Start-Process $Py -ArgumentList 'server\app.py' -WorkingDirectory $Root -WindowStyle Hidden -PassThru `
              -RedirectStandardOutput '.work\server.log' -RedirectStandardError '.work\server.err.log'
  for ($i = 0; $i -lt 120; $i++) { if ((Test-Health) -or $Server.HasExited) { break }; Start-Sleep -Milliseconds 250 }
  if (-not (Test-Health)) {
    $tail = (Get-Content '.work\server.err.log' -Tail 3 -ErrorAction SilentlyContinue) -join ' '
    if (-not $Server.HasExited) { Stop-Tree $Server }
    Msg "Il motore AI non è partito. Ultime righe: $tail"; exit 1
  }
}

# Chrome o, in mancanza, Edge (già presente su Windows): finestra senza barre, profilo separato (i progetti restano lì)
$cands = @("$env:ProgramFiles\Google\Chrome\Application\chrome.exe", "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
           "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe", "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
           "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe")
$Browser = $cands | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
try {
  if ($Tray) { $Tray.Dispose(); $Tray = $null }
  if ($Browser) {
    $profile = Join-Path $env:APPDATA 'ReelFX\finestra'
    New-Item -ItemType Directory -Force -Path $profile | Out-Null
    Start-Process $Browser -Wait -ArgumentList @("--app=$Url", "--user-data-dir=`"$profile`"", '--no-first-run', '--no-default-browser-check',
      '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding',
      '--disable-background-mode', '--autoplay-policy=no-user-gesture-required')
  } else {
    Start-Process $Url
    if ($Server) { Msg 'Reel Syntech è aperto nel browser. Premi OK quando hai finito per fermare il motore.' }
  }
} finally {
  if ($Server -and -not $Server.HasExited) { Stop-Tree $Server }
}
