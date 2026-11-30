# Uninstalls Tad silently, as Settings > Apps would, and checks that the
# app, its Start menu shortcut, its entry under Apps and its file types are
# gone. doc/installed-build-tests.md.
$ErrorActionPreference = "Stop"
$pkg = Get-Content (Join-Path $PSScriptRoot "..\..\packages\tad-app\package.json") -Raw | ConvertFrom-Json

function Get-TadEntry {
  Get-ChildItem "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall" |
    ForEach-Object { Get-ItemProperty $_.PSPath -ErrorAction SilentlyContinue } |
    Where-Object { $_.DisplayName -like "Tad*" } | Select-Object -First 1
}

$entry = Get-TadEntry
if (-not $entry) { throw "No entry for Tad under Apps, to uninstall" }
# (Per user, by default: %LOCALAPPDATA%\Programs\Tad.)
$installDir = $entry.InstallLocation
if (-not $installDir) { $installDir = Join-Path $env:LOCALAPPDATA "Programs\Tad" }
$exe = Join-Path $installDir "Tad.exe"
$shortcut = Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs\Tad.lnk"
# ("C:\...\Uninstall Tad.exe" /currentuser, say:)
if ($entry.UninstallString -notmatch '^"([^"]+)"\s*(.*)$') { throw "Can't read the uninstall command: $($entry.UninstallString)" }
$uninstaller = $Matches[1]
$arguments = @($Matches[2] -split '\s+' | Where-Object { $_ }) + "/S"
Write-Host "Running: $uninstaller $($arguments -join ' ')"
$p = Start-Process -FilePath $uninstaller -ArgumentList $arguments -Wait -PassThru
if ($p.ExitCode -ne 0) { throw "The uninstaller exited with $($p.ExitCode)" }

# The uninstaller copies itself elsewhere and carries on from there, so wait
# for it to finish:
$deadline = (Get-Date).AddSeconds(90)
do {
  $left = @()
  if (Test-Path $exe) { $left += $exe }
  if (Test-Path $shortcut) { $left += $shortcut }
  if (Get-TadEntry) { $left += "the entry under Apps" }
  foreach ($ext in $pkg.build.fileAssociations.ext) {
    $key = "HKCU:\Software\Classes\.$ext\OpenWithProgids"
    if (Test-Path $key) {
      foreach ($progId in (Get-Item $key).Property) {
        $command = (Get-ItemProperty -Path "HKCU:\Software\Classes\$progId\shell\open\command" -ErrorAction SilentlyContinue).'(default)'
        if ($command -and $command.ToLower().Contains($exe.ToLower())) { $left += "the .$ext file type" }
      }
    }
  }
  if ($left.Count -eq 0) { break }
  Start-Sleep -Seconds 2
} while ((Get-Date) -lt $deadline)
if ($left.Count -gt 0) { throw "Uninstalling left: $($left -join ', ')" }
Write-Host "Uninstalled: nothing of Tad is left"
