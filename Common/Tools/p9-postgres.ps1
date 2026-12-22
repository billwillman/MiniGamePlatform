# Optional project-local tools. No installer, service, registry or PATH changes.
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..')).Path
$target = Join-Path $root 'node_modules\p9-db'
$tool = Join-Path $target 'pgsql\bin\pg_ctl.exe'
if (Test-Path -LiteralPath $tool) {
    & $tool --version
    exit $LASTEXITCODE
}
if (Test-Path -LiteralPath $target) { throw 'Incomplete p9-db directory. Set P9_PG_BIN instead.' }
$zip = Join-Path ([IO.Path]::GetTempPath()) ('flipplay-pg-' + [guid]::NewGuid() + '.zip')
try {
    $ProgressPreference = 'SilentlyContinue'
    Invoke-WebRequest -UseBasicParsing -Uri 'https://get.enterprisedb.com/postgresql/postgresql-17.12-1-windows-x64-binaries.zip' -OutFile $zip
    $hash = (Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash
    if ($hash -ne 'A2CD8A774389347B70BE7748AC4A37EF43CB6EE539C5FC3E85AE264B15E4A04C') { throw 'Archive checksum mismatch' }
    New-Item -ItemType Directory -Path $target | Out-Null
    & tar.exe -xf $zip -C $target pgsql/bin pgsql/lib pgsql/share
    if ($LASTEXITCODE -ne 0) { throw 'PostgreSQL extraction failed' }
    & $tool --version
} finally {
    if (Test-Path -LiteralPath $zip) { Remove-Item -LiteralPath $zip }
}
