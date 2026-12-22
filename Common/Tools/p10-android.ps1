# Use only with an already authorized local Android test device.
param(
    [string]$Device,
    [ValidateRange(1024,65430)][int]$Port = $(if ($env:P10_PORT) { [int]$env:P10_PORT } else { 5300 }),
    [switch]$Disconnect
)
$ErrorActionPreference = 'Stop'
$command = Get-Command adb.exe -ErrorAction SilentlyContinue
$adb = if ($command) { $command.Source } else { Join-Path $env:LOCALAPPDATA 'Android\Sdk\platform-tools\adb.exe' }
if (-not (Test-Path -LiteralPath $adb)) { throw 'Android SDK platform-tools are required.' }
$select = @()
if ($Device) { $select = @('-s', $Device) }
$state = & $adb @select get-state
if ($LASTEXITCODE -ne 0 -or $state -ne 'device') { throw 'Select a connected, authorized test phone with -Device.' }
$player = "http://127.0.0.1:$Port"
if (-not $Disconnect) {
    $ready = Invoke-WebRequest -UseBasicParsing -Uri "$player/readyz" -TimeoutSec 6
    if ($ready.Headers['X-FlipPlay-Lab'] -notcontains 'P10') { throw 'Start the local P10 environment first.' }
}
$routes = & $adb @select reverse --list
if ($LASTEXITCODE -ne 0) { throw 'Cannot read device port mappings.' }
# No operator port on the phone. Never rebind an existing mapping.
foreach ($n in @($Port, ($Port+2))) {
    $address = "tcp:$n"
    $mapped = $routes | Where-Object { $_ -match "\s$address\s+$address\s*$" }
    if ($Disconnect) {
        if ($mapped) { & $adb @select reverse --remove $address }
    } elseif (-not $mapped) {
        & $adb @select reverse --no-rebind $address $address
        if ($LASTEXITCODE -ne 0) { throw "Cannot map $address" }
    }
}
if (-not $Disconnect) { Write-Output "$player/?game=webgl&qa=1" }
