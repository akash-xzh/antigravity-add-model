# Close Antigravity first. Builds dist/ when applying and forwards all arguments to scripts/deploy.mjs.
$ErrorActionPreference = 'Stop'
$skipBuild = $false
foreach ($a in $args) {
  if ($a -eq '--check' -or $a -eq '--restore' -or $a -eq '--help' -or $a -eq '-h') {
    $skipBuild = $true
    break
  }
}
if (-not $skipBuild) {
  Push-Location $PSScriptRoot
  try {
    & npm run build
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  } finally {
    Pop-Location
  }
}
& node (Join-Path $PSScriptRoot 'scripts/deploy.mjs') @args
exit $LASTEXITCODE
