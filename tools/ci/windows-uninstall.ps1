# Uninstalls Tad silently, as Settings > Apps would, and checks that the
# app, its Start menu shortcut, its entry under Apps and its file types are
# gone. doc/installed-build-tests.md.
#
#   windows-uninstall.ps1              # installed for this user
#   windows-uninstall.ps1 -AllUsers    # installed for all users
param([switch]$AllUsers)
$ErrorActionPreference = "Stop"
. (Join-Path $PSScriptRoot "windows-common.ps1")

$scope = Get-TadScope -AllUsers:$AllUsers
$entry = Get-TadEntry $scope
if (-not $entry) { throw "No entry for Tad under Apps (in $($scope.Hive)), to uninstall" }
$exe = Get-TadExe $entry $scope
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
  if (Test-Path $scope.Shortcut) { $left += $scope.Shortcut }
  if (Get-TadEntry $scope) { $left += "the entry under Apps" }
  foreach ($ext in $TadExtensions) {
    if (Test-TadRegistered $scope $ext $exe) { $left += "the .$ext file type" }
  }
  if ($left.Count -eq 0) { break }
  Start-Sleep -Seconds 2
} while ((Get-Date) -lt $deadline)
if ($left.Count -gt 0) { throw "Uninstalling left: $($left -join ', ')" }
Write-Host "Uninstalled: nothing of Tad is left"
