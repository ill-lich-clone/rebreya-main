$ErrorActionPreference = 'Stop'
$manifest = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'manifest.json') -Raw | ConvertFrom-Json
$patch = Join-Path $PSScriptRoot $manifest.patch
$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '../../..')).Path
$testRoot = Join-Path $repoRoot '.superpowers/sdd/2026-12-09-smalltime-template-fix/roundtrip'
if (Test-Path -LiteralPath $testRoot) { throw "Disposable test directory already exists: $testRoot" }

function Assert-Hash($path, $expected) {
  if ($null -eq $expected) {
    if (Test-Path -LiteralPath $path) { throw "Expected absent file: $path" }
  } else {
    $actual = (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($actual -ne $expected) { throw "SHA-256 mismatch: $path" }
  }
}

# Fail on changed installed files or backups before writing even the disposable copy.
foreach ($file in $manifest.files) {
  Assert-Hash (Join-Path $manifest.moduleRoot $file.path) $file.afterSha256
  Assert-Hash (Join-Path $manifest.backupRoot $file.path) $file.beforeSha256
}
New-Item -ItemType Directory -Path $testRoot | Out-Null
foreach ($file in $manifest.files) {
  if ($null -eq $file.beforeSha256) { continue }
  $destination = Join-Path $testRoot "smalltime/$($file.path)"
  New-Item -ItemType Directory -Force (Split-Path $destination) | Out-Null
  Copy-Item -LiteralPath (Join-Path $manifest.backupRoot $file.path) -Destination $destination
}
& git -C $testRoot init -b lich_branch --quiet
if ($LASTEXITCODE -ne 0) { throw 'Cannot initialize disposable repository' }
foreach ($reverse in @($false, $true)) {
  $arguments = @('-C', $testRoot, '-c', 'core.autocrlf=false', 'apply')
  if ($reverse) { $arguments += '--reverse' }
  & git @arguments --check $patch
  if ($LASTEXITCODE -ne 0) { throw "Patch check failed (reverse=$reverse)" }
  & git @arguments $patch
  if ($LASTEXITCODE -ne 0) { throw "Patch apply failed (reverse=$reverse)" }
  foreach ($file in $manifest.files) {
    $expected = if ($reverse) { $file.beforeSha256 } else { $file.afterSha256 }
    Assert-Hash (Join-Path $testRoot "smalltime/$($file.path)") $expected
  }
}
$beforeCount = @($manifest.files | Where-Object { $null -ne $_.beforeSha256 }).Count
Write-Output "Installed hashes and backups verified; forward/reverse patch: $($manifest.files.Count) after / $beforeCount before SHA-256 matches; new files removed by reverse."
