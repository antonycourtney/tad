# Runs the portable Windows build on a CSV, with nothing installed, and
# checks that a Tad window shows the file. Its first start unpacks the app,
# so it's given time. Then checks that it installed nothing: no entry under
# Apps, no Start menu shortcut. doc/installed-build-tests.md.
#
# (Playwright can't drive the portable build: the launcher doesn't pass on
# the app's output, where Playwright finds its connection. So this checks
# the window's title, which Tad sets once it has found the file.)
param(
  [Parameter(Mandatory = $true)][string]$Portable,
  [Parameter(Mandatory = $true)][string]$Csv
)
$ErrorActionPreference = "Stop"
$pkg = Get-Content (Join-Path $PSScriptRoot "..\..\packages\tad-app\package.json") -Raw | ConvertFrom-Json
$version = $pkg.version

# A user data folder of its own, with the first-run marker, so the Quick
# Start stays shut (app/setup.ts):
$userData = Join-Path ([System.IO.Path]::GetTempPath()) "tad-portable-$([guid]::NewGuid())"
New-Item -ItemType Directory -Path $userData | Out-Null
New-Item -ItemType File -Path (Join-Path $userData "install-marker-$($version -replace '\.', '_').txt") | Out-Null
$env:TAD_USER_DATA_DIR = $userData
$env:TAD_NO_UPDATE_CHECK = "1"

# ("Tad - movie_metadata.csv", or the table's name):
$title = "Tad - $([System.IO.Path]::GetFileNameWithoutExtension($Csv))*"
Write-Host "Starting $Portable on $Csv"
$launcher = Start-Process -FilePath $Portable -ArgumentList "`"$Csv`"" -PassThru
$started = Get-Date
$window = $null
while (-not $window -and ((Get-Date) - $started).TotalSeconds -lt 180) {
  Start-Sleep -Seconds 2
  $window = Get-Process -Name "Tad" -ErrorAction SilentlyContinue |
    Where-Object { $_.MainWindowTitle -like $title } | Select-Object -First 1
  if (-not $window -and $launcher.HasExited) { throw "The portable build exited with $($launcher.ExitCode), with no window" }
}
if (-not $window) {
  $shown = (Get-Process -Name "Tad" -ErrorAction SilentlyContinue | ForEach-Object { "'$($_.MainWindowTitle)'" }) -join ", "
  throw "No window titled '$title' after 3 minutes (Tad's windows: $shown)"
}
Write-Host "'$($window.MainWindowTitle)' shown after $([int]((Get-Date) - $started).TotalSeconds) s, by $($window.Path)"

Get-Process -Name "Tad" -ErrorAction SilentlyContinue | Stop-Process -Force
$launcher.WaitForExit(60000) | Out-Null

$entry = Get-ChildItem "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall", "HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall" |
  ForEach-Object { Get-ItemProperty $_.PSPath -ErrorAction SilentlyContinue } | Where-Object { $_.DisplayName -like "Tad*" }
if ($entry) { throw "The portable build left an entry under Apps: $($entry.DisplayName)" }
if (Test-Path (Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs\Tad.lnk")) { throw "The portable build left a Start menu shortcut" }
Write-Host "Nothing installed"
