# Foreground launcher for the local, single-origin edition. Stop with Ctrl+C.
[CmdletBinding(DefaultParameterSetName = 'Run')]
param(
    [Parameter(ParameterSetName = 'Status')][switch]$Status,
    [Parameter(ParameterSetName = 'Setup')][switch]$Setup,
    [Parameter(ParameterSetName = 'Check')][switch]$Check,
    [ValidateRange(1024,65535)][Alias('Port','FrontendPort')][int]$BackendPort = 8000,
    [switch]$AllowOffline
)
$ErrorActionPreference = 'Stop'
$action = if ($Status) { 'status' } elseif ($Setup) { 'setup' } elseif ($Check) { 'check' } else { 'serve' }
# AllowOffline remains accepted. The launcher always uses local extraction.
& (Join-Path $PSScriptRoot 'start.bat') $action '--port' $BackendPort
exit $LASTEXITCODE
