# Builds the store packages:
#   dist/Rold-<version>-chromium.zip  Chrome Web Store, Edge Add-ons, and any Chromium browser
#   dist/Rold-<version>-firefox.zip   Firefox Add-ons (AMO), with a manifest rewritten for Firefox
# Usage: powershell -ExecutionPolicy Bypass -File store\build.ps1

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem

$root = Split-Path -Parent $PSScriptRoot
$manifestText = Get-Content (Join-Path $root 'manifest.json') -Raw -Encoding UTF8
$version = ($manifestText | ConvertFrom-Json).version
# The Chrome Web Store refuses a manifest description over 132 characters.
$description = ($manifestText | ConvertFrom-Json).description
if ($description.Length -gt 132) { throw "manifest.json description is $($description.Length) characters; the Chrome Web Store allows 132." }
# What's new (js/news.js) has to be about this version: Rold shows it after the update.
$news = [regex]::Match((Get-Content (Join-Path $root 'js/news.js') -Raw), "version: '([\d.]+)'").Groups[1].Value
if ($news -ne $version) { throw "js/news.js is about $news, not $version. Write what's new in this version first." }
$dist = Join-Path $root 'dist'
New-Item -ItemType Directory -Force $dist | Out-Null

# Only what the extension needs at runtime.
$items = @('manifest.json', 'background.js', 'newtab.html', 'focus.html', 'routine.html', 'visual.html', 'LICENSE', 'css', 'js', 'icons', 'lib', 'news')
$allFiles = foreach ($item in $items) {
  $p = Join-Path $root $item
  if (Test-Path $p -PathType Container) { Get-ChildItem $p -Recurse -File } else { Get-Item $p }
}

function Get-EntryName($file) { $file.FullName.Substring($root.Length + 1).Replace('\', '/') }

# Writes a zip. $manifest replaces manifest.json; $skip lists entry names to leave out.
# Entry names use forward slashes, as the stores require.
function New-Package($name, $manifest, $skip = @()) {
  $zip = Join-Path $dist $name
  if (Test-Path $zip) { Remove-Item $zip -Force }
  $archive = [IO.Compression.ZipFile]::Open($zip, 'Create')
  $count = 0
  try {
    foreach ($f in $allFiles) {
      $entry = Get-EntryName $f
      if ($skip -contains $entry) { continue }
      if ($entry -eq 'manifest.json') {
        $e = $archive.CreateEntry($entry, 'Optimal')
        $w = New-Object IO.StreamWriter($e.Open(), (New-Object Text.UTF8Encoding($false)))
        try { $w.Write($manifest) } finally { $w.Dispose() }
      } else {
        [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, $f.FullName, $entry, 'Optimal') | Out-Null
      }
      $count++
    }
  } finally {
    $archive.Dispose()
  }
  $size = [math]::Round((Get-Item $zip).Length / 1KB)
  Write-Host "Built $zip ($size KB, $count files)"
}

# Chromium: the manifest as it is.
New-Package "Rold-$version-chromium.zip" $manifestText

# Firefox: no sandbox pages (visuals are drawn without scripts there), no debugger (no computer
# use) and no favicon service. Background scripts instead of a service worker.
$m = $manifestText | ConvertFrom-Json
foreach ($key in 'minimum_chrome_version', 'sandbox', 'content_security_policy') { $m.PSObject.Properties.Remove($key) }
$m.permissions = @($m.permissions | Where-Object { $_ -notin 'favicon', 'debugger' })
$m.background = [ordered]@{ scripts = @('background.js'); type = 'module' }
$m | Add-Member -NotePropertyName browser_specific_settings -NotePropertyValue ([ordered]@{
  gecko = [ordered]@{
    id = 'rold@federicoroldos'
    strict_min_version = '142.0'
    # What leaves the browser: everything the user sends to their AI provider, through the CLI they use.
    data_collection_permissions = [ordered]@{
      required = @('authenticationInfo', 'personallyIdentifyingInfo', 'personalCommunications', 'websiteContent', 'searchTerms', 'browsingActivity')
    }
  }
})
$firefoxManifest = $m | ConvertTo-Json -Depth 20
New-Package "Rold-$version-firefox.zip" $firefoxManifest @('visual.html', 'focus.html')
