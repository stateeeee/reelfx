# Apre la versione di prova (branch qui sotto) senza toccare ReelFX installato. Windows, in PowerShell:
#   irm https://raw.githubusercontent.com/stateeeee/reelfx/claude/tender-cori-titkqh/prova.ps1 | iex
# File in %LOCALAPPDATA%\ReelFX-prova: per toglierla basta cancellare quella cartella. Solo ASCII, come installa.ps1.
& {
  $ErrorActionPreference = 'Stop'; $ProgressPreference = 'SilentlyContinue'
  $Branch = 'claude/tender-cori-titkqh'
  $Main = Join-Path $env:LOCALAPPDATA 'ReelFX'; $Dest = Join-Path $env:LOCALAPPDATA 'ReelFX-prova'
  $Py = Join-Path $Main '.venv\Scripts\python.exe'; $Port = '8766'; $Url = "http://127.0.0.1:$Port"
  if (-not (Test-Path $Py)) { Write-Host 'Non trovo ReelFX installato: installalo e aprilo una volta, poi rilancia.'; return }
  function Test-Health { try { (Invoke-WebRequest "$Url/api/health" -UseBasicParsing -TimeoutSec 2).Content -match '"ok":\s*true' } catch { $false } }
  if (Test-Health) { Write-Host 'La versione di prova e'' gia'' aperta: chiudila e rilancia il comando.'; return }
  Write-Host 'Scarico la versione di prova...'
  $Tmp = Join-Path $env:TEMP ('reelfx-prova-' + [guid]::NewGuid().ToString('N')); New-Item -ItemType Directory -Force -Path $Tmp | Out-Null
  $Server = $null
  $Old = @{}; foreach ($k in 'REELFX_PY', 'REELFX_PORT', 'REELFX_WATCH_PARENT', 'PYTHONUTF8', 'PATH') { $Old[$k] = [Environment]::GetEnvironmentVariable($k, 'Process') }
  try {
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
    Invoke-WebRequest "https://codeload.github.com/stateeeee/reelfx/zip/refs/heads/$Branch" -OutFile "$Tmp\prova.zip" -UseBasicParsing
    Expand-Archive "$Tmp\prova.zip" "$Tmp\zip" -Force
    $Src = (Get-ChildItem "$Tmp\zip" -Directory | Select-Object -First 1).FullName
    New-Item -ItemType Directory -Force -Path "$Dest\.work" | Out-Null
    foreach ($d in 'web', 'server') { if (Test-Path "$Dest\$d") { Remove-Item "$Dest\$d" -Recurse -Force }; Move-Item "$Src\$d" "$Dest\$d" }
    $ff = Get-ChildItem "$Main\.work\ffmpeg" -Recurse -Filter ffmpeg.exe -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($ff) { $env:PATH = $ff.DirectoryName + ';' + $env:PATH }
    $env:REELFX_PY = $Py; $env:REELFX_PORT = $Port; $env:REELFX_WATCH_PARENT = "$PID"; $env:PYTHONUTF8 = '1'
    $Server = Start-Process $Py -ArgumentList 'server\app.py' -WorkingDirectory $Dest -WindowStyle Hidden -PassThru -RedirectStandardOutput "$Dest\.work\server.log" -RedirectStandardError "$Dest\.work\server.err.log"
    for ($i = 0; $i -lt 120; $i++) { if ((Test-Health) -or $Server.HasExited) { break }; Start-Sleep -Milliseconds 250 }
    if (-not (Test-Health)) { Write-Host 'Il motore non e'' partito:'; Get-Content "$Dest\.work\server.err.log" -Tail 5; return }
    $Browser = @("$env:ProgramFiles\Google\Chrome\Application\chrome.exe", "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
      "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe", "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
      "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
    Write-Host 'Pronta. Quando hai finito chiudi la finestra. Per riaprirla rilancia lo stesso comando.'
    if ($Browser) {
      $prof = Join-Path $env:APPDATA 'ReelFX\finestra-prova'; New-Item -ItemType Directory -Force -Path $prof | Out-Null
      Start-Process $Browser -Wait -ArgumentList @("--app=$Url", "--user-data-dir=`"$prof`"", '--no-first-run', '--no-default-browser-check', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-background-mode', '--autoplay-policy=no-user-gesture-required')
    } else { Start-Process $Url; Read-Host 'Premi Invio quando hai finito' | Out-Null }
  } finally {
    if ($Server -and -not $Server.HasExited) { try { Start-Process taskkill.exe -ArgumentList '/PID', $Server.Id, '/T', '/F' -WindowStyle Hidden -Wait } catch {} }
    foreach ($k in $Old.Keys) { [Environment]::SetEnvironmentVariable($k, $Old[$k], 'Process') }
    Remove-Item $Tmp -Recurse -Force -ErrorAction SilentlyContinue
  }
}
