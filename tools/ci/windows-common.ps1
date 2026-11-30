# What the Windows install scripts share: where Tad's installer puts things,
# for one user (/currentuser, the default) or for all users (/allusers).
# doc/installed-build-tests.md.
$pkg = Get-Content (Join-Path $PSScriptRoot "..\..\packages\tad-app\package.json") -Raw | ConvertFrom-Json
$TadVersion = $pkg.version
$TadExtensions = $pkg.build.fileAssociations.ext

function Get-TadScope([switch]$AllUsers) {
  if ($AllUsers) {
    [pscustomobject]@{
      Flag       = "/allusers"
      Hive       = "HKLM:"
      DefaultDir = Join-Path $env:ProgramFiles "Tad"
      Shortcut   = Join-Path $env:ProgramData "Microsoft\Windows\Start Menu\Programs\Tad.lnk"
    }
  } else {
    [pscustomobject]@{
      Flag       = "/currentuser"
      Hive       = "HKCU:"
      DefaultDir = Join-Path $env:LOCALAPPDATA "Programs\Tad"
      Shortcut   = Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs\Tad.lnk"
    }
  }
}

# Tad's entry under Apps (Settings > Apps, or Add or Remove Programs):
function Get-TadEntry($scope) {
  $keys = @("$($scope.Hive)\Software\Microsoft\Windows\CurrentVersion\Uninstall")
  if ($scope.Hive -eq "HKLM:") { $keys += "HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall" }
  Get-ChildItem $keys -ErrorAction SilentlyContinue |
    ForEach-Object { Get-ItemProperty $_.PSPath -ErrorAction SilentlyContinue } |
    Where-Object { $_.DisplayName -like "Tad*" } | Select-Object -First 1
}

function Get-TadExe($entry, $scope) {
  $dir = $entry.InstallLocation
  if (-not $dir) { $dir = $scope.DefaultDir }
  Join-Path $dir "Tad.exe"
}

# Whether Tad is registered to open .ext files: one of the extension's
# OpenWithProgids opens them with Tad.exe.
function Test-TadRegistered($scope, $ext, $exe) {
  $key = "$($scope.Hive)\Software\Classes\.$ext\OpenWithProgids"
  if (-not (Test-Path $key)) { return $false }
  foreach ($progId in (Get-Item $key).Property) {
    $command = (Get-ItemProperty -Path "$($scope.Hive)\Software\Classes\$progId\shell\open\command" -ErrorAction SilentlyContinue).'(default)'
    if ($command -and $command.ToLower().Contains($exe.ToLower())) { return $true }
  }
  return $false
}

# Every entry for Tad under Apps, for this user and for all users:
function Get-TadEntries {
  $keys = @(
    "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall",
    "HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall",
    "HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall"
  )
  @(Get-ChildItem $keys -ErrorAction SilentlyContinue |
    ForEach-Object { Get-ItemProperty $_.PSPath -ErrorAction SilentlyContinue } |
    Where-Object { $_.DisplayName -like "Tad*" })
}

# The architecture a program is built for, from its PE header: x64 or arm64.
function Get-ExeArch([string]$path) {
  $bytes = [System.IO.File]::ReadAllBytes($path)
  $pe = [BitConverter]::ToInt32($bytes, 0x3C)
  switch ([BitConverter]::ToUInt16($bytes, $pe + 4)) {
    0x8664 { "x64" }
    0xAA64 { "arm64" }
    0x014C { "x86" }
    default { "unknown" }
  }
}

# A variable for the job's later steps, on Azure Pipelines or GitHub Actions.
function Set-CiVariable([string]$name, [string]$value) {
  if ($env:GITHUB_ENV) {
    Add-Content -Path $env:GITHUB_ENV -Value "$name=$value"
  } else {
    Write-Host "##vso[task.setvariable variable=$name]$value"
  }
}
