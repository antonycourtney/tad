# Installs Tad from CI's NSIS installer, silently and for the current user,
# as a user would, and checks what the installer left: Tad.exe, the Start
# menu shortcut, the entry under Apps (with this version), and Tad's file
# types. Then sets the pipeline variables TAD_E2E_APP (the installed
# Tad.exe) and TAD_E2E_PORTABLE (the portable build) for the tests.
# doc/installed-build-tests.md.
param(
  [Parameter(Mandatory = $true)][string]$ArtifactsDir
)
$ErrorActionPreference = "Stop"
$pkg = Get-Content (Join-Path $PSScriptRoot "..\..\packages\tad-app\package.json") -Raw | ConvertFrom-Json
$version = $pkg.version

$setup = Get-ChildItem -Path $ArtifactsDir -Recurse -File -Filter "*Setup*$version.exe" | Select-Object -First 1
if (-not $setup) { throw "No installer for $version under $ArtifactsDir" }
$portable = Get-ChildItem -Path $ArtifactsDir -Recurse -File -Filter "*$version-portable.exe" | Select-Object -First 1
if (-not $portable) { throw "No portable build for $version under $ArtifactsDir" }

Write-Host "Installing $($setup.Name)"
$p = Start-Process -FilePath $setup.FullName -ArgumentList "/S", "/currentuser" -Wait -PassThru
if ($p.ExitCode -ne 0) { throw "The installer exited with $($p.ExitCode)" }

# Its entry under Apps (Settings > Apps, or Add or Remove Programs):
$entry = Get-ChildItem "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall" |
  ForEach-Object { Get-ItemProperty $_.PSPath -ErrorAction SilentlyContinue } |
  Where-Object { $_.DisplayName -like "Tad*" } | Select-Object -First 1
if (-not $entry) { throw "No entry for Tad under Apps" }
Write-Host "Apps lists: $($entry.DisplayName), version $($entry.DisplayVersion), in $($entry.InstallLocation)"
if ($entry.DisplayVersion -ne $version) { throw "Apps lists Tad $($entry.DisplayVersion), not $version" }

# (Per user, by default: %LOCALAPPDATA%\Programs\Tad.)
$installDir = $entry.InstallLocation
if (-not $installDir) { $installDir = Join-Path $env:LOCALAPPDATA "Programs\Tad" }
$exe = Join-Path $installDir "Tad.exe"
if (-not (Test-Path $exe)) { throw "No Tad.exe at $exe" }
$shortcut = Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs\Tad.lnk"
if (-not (Test-Path $shortcut)) { throw "No Start menu shortcut at $shortcut" }

# Tad is registered for each of its file types (whether it's the default
# app for one is the user's choice on Windows, so that isn't checked):
foreach ($ext in $pkg.build.fileAssociations.ext) {
  $key = "HKCU:\Software\Classes\.$ext\OpenWithProgids"
  $registered = $false
  if (Test-Path $key) {
    foreach ($progId in (Get-Item $key).Property) {
      $command = (Get-ItemProperty -Path "HKCU:\Software\Classes\$progId\shell\open\command" -ErrorAction SilentlyContinue).'(default)'
      if ($command -and $command.ToLower().Contains($exe.ToLower())) { $registered = $true }
    }
  }
  if (-not $registered) { throw "Tad isn't registered to open .$ext files" }
  Write-Host "Registered for .$ext"
}

Write-Host "##vso[task.setvariable variable=TAD_E2E_APP]$exe"
Write-Host "##vso[task.setvariable variable=TAD_E2E_PORTABLE]$($portable.FullName)"
