# Sets up Rold's bridge to Claude Code, for the current Windows user (no admin needed).
# Run it from the Rold folder: right-click native\install.ps1 > Run with PowerShell, or
#   powershell -ExecutionPolicy Bypass -File native\install.ps1 [-ExtensionId <id>] [-Uninstall]
# It copies the bridge to %LOCALAPPDATA%\Rold\claude-host (so Rold updates don't remove it) and
# registers it with Edge, Chrome, Brave and Chromium for the Rold copies it finds (or -ExtensionId).
param(
  [string[]]$ExtensionId = @(),
  [switch]$Uninstall
)
$ErrorActionPreference = 'Stop'
$Name = 'com.rold.claude'
$Dest = Join-Path $env:LOCALAPPDATA 'Rold\claude-host'
$Keys = @(
  'HKCU:\Software\Microsoft\Edge\NativeMessagingHosts',
  'HKCU:\Software\Google\Chrome\NativeMessagingHosts',
  'HKCU:\Software\BraveSoftware\Brave-Browser\NativeMessagingHosts',
  'HKCU:\Software\Chromium\NativeMessagingHosts'
)

function Done($text) { Write-Host $text; if ($Host.Name -eq 'ConsoleHost' -and -not $env:ROLD_NO_PAUSE) { Read-Host 'Press Enter to close' | Out-Null } }

if ($Uninstall) {
  foreach ($k in $Keys) { if (Test-Path "$k\$Name") { Remove-Item "$k\$Name" -Force } }
  if (Test-Path $Dest) { Remove-Item $Dest -Recurse -Force }
  Done 'Removed the Claude Code bridge for Rold.'
  exit 0
}

$Here = Split-Path -Parent $MyInvocation.MyCommand.Path
$RoldDir = (Resolve-Path (Join-Path $Here '..')).Path

$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) { Done 'Node.js is needed for the bridge. Install it from https://nodejs.org and run this again.'; exit 1 }
$claude = Get-Command claude -ErrorAction SilentlyContinue
if (-not $claude) { Done 'Claude Code was not found. Install it (https://claude.com/claude-code), run "claude" once to sign in, then run this again.'; exit 1 }

# Rold's id in each browser profile that loads it from this folder.
$ids = @($ExtensionId | Where-Object { $_ })
$roots = @('Microsoft\Edge', 'Google\Chrome', 'BraveSoftware\Brave-Browser', 'Chromium') | ForEach-Object { Join-Path $env:LOCALAPPDATA "$_\User Data" }
foreach ($root in $roots) {
  if (-not (Test-Path $root)) { continue }
  foreach ($f in Get-ChildItem $root -Recurse -Depth 1 -File -Include 'Secure Preferences', 'Preferences' -ErrorAction SilentlyContinue) {
    try { $prefs = Get-Content $f.FullName -Raw -Encoding UTF8 | ConvertFrom-Json } catch { continue }
    $exts = $prefs.extensions.settings
    if (-not $exts) { continue }
    foreach ($p in $exts.PSObject.Properties) {
      $path = $p.Value.path
      if ($path -and [System.IO.Path]::IsPathRooted($path)) {
        try { $full = (Resolve-Path $path -ErrorAction Stop).Path } catch { continue }
        if ($full.TrimEnd('\') -ieq $RoldDir.TrimEnd('\')) { $ids += $p.Name }
      }
    }
  }
}

# Keep ids registered before (another browser, an earlier folder).
$manifestPath = Join-Path $Dest "$Name.json"
if (Test-Path $manifestPath) {
  try { (Get-Content $manifestPath -Raw | ConvertFrom-Json).allowed_origins | ForEach-Object { if ($_ -match '^chrome-extension://([a-p]{32})/$') { $ids += $Matches[1] } } } catch {}
}
$ids = @($ids | Where-Object { $_ -match '^[a-p]{32}$' } | Sort-Object -Unique)
if (-not $ids.Count) { Done "Couldn't find Rold loaded from $RoldDir. Open Rold's Settings > Claude Code and run the command shown there (it has Rold's id)."; exit 1 }

New-Item -ItemType Directory -Force $Dest | Out-Null
Copy-Item (Join-Path $Here 'host.mjs') (Join-Path $Dest 'host.mjs') -Force
# UTF-8 without a byte order mark: the browser and Node read these files as plain JSON.
$utf8 = New-Object System.Text.UTF8Encoding $false
[System.IO.File]::WriteAllText((Join-Path $Dest 'config.json'), (@{ claude = $claude.Source } | ConvertTo-Json), $utf8)
$cmd = Join-Path $Dest 'rold-host.cmd'
Set-Content $cmd "@echo off`r`n`"$($node.Source)`" `"%~dp0host.mjs`" %*" -Encoding ASCII
$manifest = [ordered]@{
  name = $Name
  description = "Rold's bridge to Claude Code"
  path = $cmd
  type = 'stdio'
  allowed_origins = @($ids | ForEach-Object { "chrome-extension://$_/" })
} | ConvertTo-Json
[System.IO.File]::WriteAllText($manifestPath, $manifest, $utf8)

foreach ($k in $Keys) {
  New-Item -Path "$k\$Name" -Force | Out-Null
  Set-ItemProperty -Path "$k\$Name" -Name '(default)' -Value $manifestPath
}
Done "Done. Rold ($($ids -join ', ')) can now use Claude Code ($($claude.Source)). In Rold, open Settings > Claude Code and press Connect."
