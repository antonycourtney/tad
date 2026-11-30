# Installs Tad from CI's NSIS installer, silently, as a user or IT would,
# and checks what the installer left: Tad.exe, the Start menu shortcut, the
# entry under Apps (with this version), and Tad's file types. Then sets the
# pipeline variables TAD_E2E_APP (the installed Tad.exe) and
# TAD_E2E_PORTABLE (the portable build) for the tests.
# doc/installed-build-tests.md.
#
#   windows-install.ps1 -ArtifactsDir <folder>             # Setup.exe /S /currentuser
#   windows-install.ps1 -ArtifactsDir <folder> -AllUsers   # Setup.exe /S /allusers (as administrator)
param(
  [Parameter(Mandatory = $true)][string]$ArtifactsDir,
  [switch]$AllUsers
)
$ErrorActionPreference = "Stop"
. (Join-Path $PSScriptRoot "windows-common.ps1")

$setup = Get-ChildItem -Path $ArtifactsDir -Recurse -File -Filter "*Setup*$TadVersion.exe" | Select-Object -First 1
if (-not $setup) { throw "No installer for $TadVersion under $ArtifactsDir" }
$portable = Get-ChildItem -Path $ArtifactsDir -Recurse -File -Filter "*$TadVersion-portable.exe" | Select-Object -First 1
if (-not $portable) { throw "No portable build for $TadVersion under $ArtifactsDir" }

$scope = Get-TadScope -AllUsers:$AllUsers
Write-Host "Installing $($setup.Name) /S $($scope.Flag)"
$p = Start-Process -FilePath $setup.FullName -ArgumentList "/S", $scope.Flag -Wait -PassThru
if ($p.ExitCode -ne 0) { throw "The installer exited with $($p.ExitCode)" }

$entry = Get-TadEntry $scope
if (-not $entry) { throw "No entry for Tad under Apps (in $($scope.Hive))" }
Write-Host "Apps lists: $($entry.DisplayName), version $($entry.DisplayVersion), in $($entry.InstallLocation)"
if ($entry.DisplayVersion -ne $TadVersion) { throw "Apps lists Tad $($entry.DisplayVersion), not $TadVersion" }

$exe = Get-TadExe $entry $scope
if (-not (Test-Path $exe)) { throw "No Tad.exe at $exe" }
if (-not (Test-Path $scope.Shortcut)) { throw "No Start menu shortcut at $($scope.Shortcut)" }

# Tad is registered for each of its file types (whether it's the default
# app for one is the user's choice on Windows, so that isn't checked):
foreach ($ext in $TadExtensions) {
  if (-not (Test-TadRegistered $scope $ext $exe)) { throw "Tad isn't registered to open .$ext files" }
  Write-Host "Registered for .$ext"
}

Write-Host "##vso[task.setvariable variable=TAD_E2E_APP]$exe"
Write-Host "##vso[task.setvariable variable=TAD_E2E_PORTABLE]$($portable.FullName)"
