param([int]$WaitPid, [string]$Target, [string]$Source, [string]$Relaunch = '1')
$ErrorActionPreference = 'Stop'
$log = Join-Path $env:TEMP 'planwerk-update.log'
function Log($m) { try { Add-Content -LiteralPath $log -Value ("{0:s} {1}" -f (Get-Date), $m) } catch {} }
try {
  Log "Update: warte auf Prozess $WaitPid"
  try { Wait-Process -Id $WaitPid -Timeout 90 -ErrorAction SilentlyContinue } catch {}
  $backup = "$Target.old"
  $moved = $false
  for ($i = 0; $i -lt 180; $i++) {
    try {
      if (Test-Path -LiteralPath $backup) { Remove-Item -LiteralPath $backup -Force }
      Move-Item -LiteralPath $Target -Destination $backup -Force
      $moved = $true
      break
    } catch { Start-Sleep -Milliseconds 500 }
  }
  if (-not $moved) { throw "Datei ist gesperrt: $Target" }
  try {
    Move-Item -LiteralPath $Source -Destination $Target -Force
  } catch {
    Log "Neue Version konnte nicht abgelegt werden, stelle alte wieder her"
    Move-Item -LiteralPath $backup -Destination $Target -Force
    throw
  }
  Unblock-File -LiteralPath $Target -ErrorAction SilentlyContinue
  Log "Update installiert: $Target"
  if ($Relaunch -eq '1') { Start-Process -FilePath $Target }
  Start-Sleep -Seconds 8
  Remove-Item -LiteralPath $backup -Force -ErrorAction SilentlyContinue
} catch {
  Log "Fehler: $_"
  if ($Relaunch -eq '1' -and (Test-Path -LiteralPath $Target)) { Start-Process -FilePath $Target }
}
