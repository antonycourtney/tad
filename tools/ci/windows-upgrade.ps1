# The upgrade from 0.14 on Windows: installs 0.14.0's installer from its
# GitHub release, silently, for this user, then this build's over it, as a
# user who downloads 1.0 would. Checks that Apps lists Tad once, with this
# version; that Tad.exe is this build's (and for this architecture: on an ARM
# machine, 0.14's Intel build is replaced by the ARM one); and that Tad's
# file types open it. Then uninstalls it. doc/installed-build-tests.md.
#
#   windows-upgrade.ps1 -ArtifactsDir <folder> [-Arch arm64]
param(
  [Parameter(Mandatory = $true)][string]$ArtifactsDir,
  [ValidateSet("x64", "arm64")][string]$Arch = "x64"
)
$ErrorActionPreference = "Stop"
. (Join-Path $PSScriptRoot "windows-common.ps1")

$suffix = if ($Arch -eq "arm64") { "-arm64" } else { "" }
$setup = Get-ChildItem -Path $ArtifactsDir -Recurse -File -Filter "*Setup*$TadVersion$suffix.exe" | Select-Object -First 1
if (-not $setup) { throw "No $Arch installer for $TadVersion under $ArtifactsDir" }
$scope = Get-TadScope

$old = Join-Path ([System.IO.Path]::GetTempPath()) "Tad-Setup-0.14.0.exe"
Invoke-WebRequest -UseBasicParsing -Uri "https://github.com/antonycourtney/tad/releases/download/v0.14.0/Tad-Setup-0.14.0.exe" -OutFile $old
Write-Host "Installing 0.14.0: $old /S /currentuser"
$p = Start-Process -FilePath $old -ArgumentList "/S", "/currentuser" -Wait -PassThru
if ($p.ExitCode -ne 0) { throw "0.14.0's installer exited with $($p.ExitCode)" }
$entry = Get-TadEntry $scope
if (-not $entry -or $entry.DisplayVersion -ne "0.14.0") { throw "Apps doesn't list Tad 0.14.0 after its installer ran" }
$exe = Get-TadExe $entry $scope
Write-Host "Apps lists: $($entry.DisplayName) $($entry.DisplayVersion), in $($entry.InstallLocation); Tad.exe is built for $(Get-ExeArch $exe)"
# The app's code, to tell 0.14.0's from this build's (on master, before a
# release's version change, both are numbered 0.14.0):
$asar = Join-Path (Split-Path $exe) "resources\app.asar"
$oldAsar = (Get-FileHash $asar -Algorithm SHA256).Hash

Write-Host "Installing $($setup.Name) /S /currentuser over it"
$p = Start-Process -FilePath $setup.FullName -ArgumentList "/S", "/currentuser" -Wait -PassThru
if ($p.ExitCode -ne 0) { throw "The installer exited with $($p.ExitCode)" }

$entries = Get-TadEntries
foreach ($e in $entries) { Write-Host "Apps lists: $($e.DisplayName) $($e.DisplayVersion), in $($e.InstallLocation)" }
if ($entries.Count -ne 1) { throw "Apps lists Tad $($entries.Count) times, not once" }
if ($entries[0].DisplayVersion -ne $TadVersion) { throw "Apps lists Tad $($entries[0].DisplayVersion), not $TadVersion" }
$exe = Get-TadExe $entries[0] $scope
if (-not (Test-Path $exe)) { throw "No Tad.exe at $exe" }
$fileVersion = (Get-Item $exe).VersionInfo.ProductVersion
Write-Host "Tad.exe: version $fileVersion, built for $(Get-ExeArch $exe)"
if (-not $fileVersion.StartsWith($TadVersion)) { throw "Tad.exe is version $fileVersion, not $TadVersion" }
if ((Get-ExeArch $exe) -ne $Arch) { throw "Tad.exe is built for $(Get-ExeArch $exe), not $Arch" }
$asar = Join-Path (Split-Path $exe) "resources\app.asar"
$newAsar = (Get-FileHash $asar -Algorithm SHA256).Hash
Write-Host "app.asar: 0.14.0's $($oldAsar.Substring(0, 12)), now $($newAsar.Substring(0, 12))"
if ($newAsar -eq $oldAsar) { throw "app.asar is still 0.14.0's: the new installer didn't replace the app" }
if (-not (Test-Path $scope.Shortcut)) { throw "No Start menu shortcut at $($scope.Shortcut)" }
foreach ($ext in $TadExtensions) {
  if (-not (Test-TadRegistered $scope $ext $exe)) { throw "Tad isn't registered to open .$ext files" }
}
Write-Host "Registered for .$($TadExtensions -join ', .')"

# It runs, and prints its version:
$env:TAD_NO_UPDATE_CHECK = "1"
$env:TAD_USER_DATA_DIR = Join-Path ([System.IO.Path]::GetTempPath()) "tad-upgrade-user-data"
$stdout = Join-Path ([System.IO.Path]::GetTempPath()) "tad-version.txt"
$p = Start-Process -FilePath $exe -ArgumentList "--version" -RedirectStandardOutput $stdout -Wait -PassThru -NoNewWindow
$v = Get-Content $stdout | Where-Object { $_ -match '^\d+\.\d+\.\d+' } | Select-Object -Last 1
if ($p.ExitCode -ne 0) { throw "Tad.exe --version exited with $($p.ExitCode)" }
Write-Host "Tad.exe --version: $v"
if ($v -ne $TadVersion) { throw "Tad.exe --version printed '$v', not $TadVersion" }

& (Join-Path $PSScriptRoot "windows-uninstall.ps1")
