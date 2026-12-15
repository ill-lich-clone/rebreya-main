$ErrorActionPreference = 'Stop'
$patchRoot = $PSScriptRoot
$moduleRoot = (Resolve-Path (Join-Path $patchRoot '../../../..')).Path
Set-Location (Join-Path $patchRoot '../../..')
$checked = 0
$files = @(git ls-files '*.js' '*.mjs') + @(
  'tools/local-module-patches/2026-12-09-smalltime-day-buttons/day-buttons.test.mjs'
)
foreach ($file in ($files | Sort-Object -Unique)) {
  & node --check $file
  if ($LASTEXITCODE -ne 0) { throw "Syntax failed: $file" }
  $checked++
}
foreach ($file in @(Get-ChildItem (Join-Path $moduleRoot 'smalltime/scripts') -File | Where-Object Extension -In '.js', '.mjs')) {
  & node --check $file.FullName
  if ($LASTEXITCODE -ne 0) { throw "Syntax failed: $($file.FullName)" }
  $checked++
}
Write-Output "JS/MJS syntax: $checked passed, 0 failed"
$jsonFiles = @(git ls-files '*.json') + @('tools/local-module-patches/2026-12-09-smalltime-day-buttons/manifest.json', '../smalltime/module.json')
$jsonCount = 0
foreach ($file in ($jsonFiles | Sort-Object -Unique)) {
  Get-Content -LiteralPath $file -Raw -Encoding UTF8 | ConvertFrom-Json | Out-Null
  $jsonCount++
}
Write-Output "JSON parse: $jsonCount passed, 0 failed"
