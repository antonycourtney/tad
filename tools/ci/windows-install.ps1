# Installs Tad from CI's NSIS installer, silently, as a user or IT would,
# and checks what the installer left: Tad.exe, the Start menu shortcut, the
# entry under Apps (with this version), and Tad's file types. Then sets the
# pipeline variables TAD_E2E_APP (the installed Tad.exe) and
# TAD_E2E_PORTABLE (the portable build) for the tests.
# doc/installed-build-tests.md.
#
#   windows-install.ps1 -ArtifactsDir <folder>               # Setup.exe /S /currentuser
#   windows-install.ps1 -ArtifactsDir <folder> -AllUsers     # Setup.exe /S /allusers (as administrator)
#   windows-install.ps1 -ArtifactsDir <folder> -Arch arm64   # the ARM installer (Setup <version>-arm64.exe)
param(
  [Parameter(Mandatory = $true)][string]$ArtifactsDir,
  [switch]$AllUsers,
  [ValidateSet("x64", "arm64")][string]$Arch = "x64"
)
$ErrorActionPreference = "Stop"
. (Join-Path $PSScriptRoot "windows-common.ps1")

# (The Intel installer's name has no architecture; the ARM one's ends in -arm64.)
$suffix = if ($Arch -eq "arm64") { "-arm64" } else { "" }
$setup = Get-ChildItem -Path $ArtifactsDir -Recurse -File -Filter "*Setup*$TadVersion$suffix.exe" | Select-Object -First 1
if (-not $setup) { throw "No $Arch installer for $TadVersion under $ArtifactsDir" }
# (The portable build is Intel only.)
$portable = Get-ChildItem -Path $ArtifactsDir -Recurse -File -Filter "*$TadVersion-portable.exe" | Select-Object -First 1
if (-not $portable -and $Arch -eq "x64") { throw "No portable build for $TadVersion under $ArtifactsDir" }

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
$exeArch = Get-ExeArch $exe
Write-Host "Tad.exe is built for $exeArch"
if ($exeArch -ne $Arch) { throw "Tad.exe is built for $exeArch, not $Arch" }
if (-not (Test-Path $scope.Shortcut)) { throw "No Start menu shortcut at $($scope.Shortcut)" }

# Tad is registered for each of its file types (whether it's the default
# app for one is the user's choice on Windows, so that isn't checked):
foreach ($ext in $TadExtensions) {
  if (-not (Test-TadRegistered $scope $ext $exe)) { throw "Tad isn't registered to open .$ext files" }
  Write-Host "Registered for .$ext"
}

Set-CiVariable TAD_E2E_APP $exe
if ($portable) { Set-CiVariable TAD_E2E_PORTABLE $portable.FullName }
