# Keep Windows command lines usable when the inherited PATH exceeds cmd.exe's limit.
param(
  [ValidateSet('install','dev','build','preview','typecheck','browsers','test','test:stress','check','p1','build:p1','build:admin','test:p1','start:p1','p2','build:p2','test:p2','start:p2','p3','build:p3','test:p3','start:p3','p4','build:p4','test:p4','start:p4','probe:p4','p5','build:p5','start:p5','test:p5','probe:p5','p6','build:p6','start:p6','test:p6','probe:p6','p7','build:p7','start:p7','test:p7','probe:p7','p8','build:p8','start:p8','test:p8','probe:p8','p9','build:p9','start:p9','test:p9','probe:p9','p10','build:p10','start:p10','test:p10','probe:p10','load:p10','mobile:p10','review:p10','p18','start:p18','test:p18','build:p18','p19','build:p19','start:p19','test:p19','review:p19','p20','build:p20','start:p20','test:p20','review:p20','p27','build:p27','start:p27','test:p27','review:p27','demo:p27','p28','build:p28','test:p28','test:p28:full','test:p28:checks','review:p28','p39','build:p39','start:p39','test:p39','test:p39:full','load:p39','test:p39:cold','test:p39:scale','test:p29','demo:p39','p50','demo:p50','start:p50','build:p50','test:p50','test:p40','load:p50','tools:parts')]
  [string]$Task = 'dev'
)
$ErrorActionPreference = 'Stop'
$originalPath = $env:Path
$nodeDir = Split-Path -Parent (Get-Command node.exe -ErrorAction Stop).Source
$pnpm = (Get-Command pnpm.cmd -ErrorAction Stop).Source
$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..')).Path
Push-Location -LiteralPath $root
try {
  $paths = @($nodeDir, (Split-Path -Parent $pnpm), "$env:SystemRoot\System32", $env:SystemRoot, $PSHOME)
  $git = Get-Command git.exe -ErrorAction SilentlyContinue
  if ($git) { $paths += Split-Path -Parent $git.Source }
  $env:Path = ($paths | Select-Object -Unique) -join ';'
  switch ($Task) {
    'install'  { & $pnpm install --frozen-lockfile }
    'browsers' { & $pnpm exec playwright install chromium }
    default    { & $pnpm run $Task }
  }
  $code = $LASTEXITCODE
} finally {
  $env:Path = $originalPath
  Pop-Location
}
if ($code -ne 0) { exit $code }
