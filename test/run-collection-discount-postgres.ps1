param([string]$PgBin = 'C:\Program Files\PostgreSQL\15\bin')
$ErrorActionPreference = 'Stop'
$root = Join-Path ([IO.Path]::GetTempPath()) ('collection-discount-' + [guid]::NewGuid().ToString('N'))
$data = Join-Path $root 'data'
$started = $false
function Invoke-Pg([string]$exe, [string[]]$arguments) {
  # Windows PowerShell promotes harmless native stderr NOTICEs to errors when
  # its output is redirected. Native exit status is the authoritative signal.
  $ErrorActionPreference = 'Continue'
  & (Join-Path $PgBin $exe) @arguments
  if ($LASTEXITCODE -ne 0) { throw "$exe failed: $LASTEXITCODE" }
}
try {
  New-Item -ItemType Directory $root | Out-Null
  Invoke-Pg 'initdb.exe' @('-D', $data, '-U', 'postgres', '-A', 'trust', '--no-locale', '-E', 'UTF8')
  # New isolated loopback cluster only. Never uses project credentials.
  # Detached server handles must not keep PowerShell's redirected output open.
  $start = Start-Process -FilePath (Join-Path $PgBin 'pg_ctl.exe') -ArgumentList @('-D', "`"$data`"", '-l', "`"$(Join-Path $root 'server.log')`"", '-o', '"-h 127.0.0.1 -p 55447"', '-w', 'start') -PassThru -NoNewWindow -RedirectStandardOutput (Join-Path $root 'start.log') -RedirectStandardError (Join-Path $root 'start-error.log')
  # Start-Process -Wait waits for descendants too (including the DB server).
  $start.WaitForExit()
  $start.Refresh()
  & (Join-Path $PgBin 'pg_isready.exe') -h 127.0.0.1 -p 55447 -U postgres
  if ($LASTEXITCODE -ne 0) { throw 'Isolated PostgreSQL start failed' }
  $started = $true
  $conn = @('-X','-h','127.0.0.1','-p','55447','-U','postgres','-d','postgres','-v','ON_ERROR_STOP=1')
  Invoke-Pg 'psql.exe' ($conn + @('-f', (Join-Path $PSScriptRoot 'collection-discount-schema.sql')))
  Invoke-Pg 'psql.exe' ($conn + @('-f', (Join-Path $PSScriptRoot 'collection-discount-postgres.sql')))
} finally {
  if ($started) { & (Join-Path $PgBin 'pg_ctl.exe') -D $data -m immediate -w stop }
  # Deliberately retain the isolated temporary directory for failure inspection.
  Write-Host "Isolated PostgreSQL artifacts: $root"
}