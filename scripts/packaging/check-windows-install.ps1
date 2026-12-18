# A disposable Windows runner with a fresh Velopack install. Never print the local key or pairing link.
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_OS -ne 'Windows') {
  throw 'This diagnostic requires a disposable Windows runner.'
}
$exe = Join-Path $env:LOCALAPPDATA 'LifeApp/current/life.exe'
$env:LOCALAPPDATA = Join-Path $env:RUNNER_TEMP 'Life Setup Proof'
$env:LIFE_OWNER_DATA_DIR = Join-Path $env:LOCALAPPDATA 'fixture-data'
$env:LIFE_STATE_DIR = Join-Path $env:LOCALAPPDATA 'fixture-state'
$env:LIFE_MACHINE_DIR = Join-Path $env:LOCALAPPDATA 'fixture-machine'
$env:LIFE_PORT = '46320'
$address = Join-Path $env:LOCALAPPDATA 'Life/setup.url'
$keyFile = Join-Path $env:LIFE_STATE_DIR 'mac-link.key'
if (Test-Path $env:LOCALAPPDATA) { throw 'Expected an empty first install' }
New-Item -ItemType Directory -Path $env:LOCALAPPDATA | Out-Null
$life = Start-Process -FilePath $exe -PassThru
try {
  $until = (Get-Date).AddSeconds(45)
  while (!(Test-Path $address) -and (Get-Date) -lt $until -and !$life.HasExited) { Start-Sleep -Milliseconds 250 }
  if (!(Test-Path $address)) { throw 'Life did not start setup' }
  $url = [uri]((Get-Content -LiteralPath $address -Raw).Trim())
  if ($url.Host -ne '127.0.0.1' -or !$url.Fragment) { throw 'Invalid setup address' }
  $base = $url.GetLeftPart([System.UriPartial]::Authority)
  $headers = @{ Authorization = 'Bearer ' + $url.Fragment.Substring(1); Origin = $base }
  $denied = Invoke-WebRequest "$base/app" -SkipHttpErrorCheck -TimeoutSec 10
  if ($denied.StatusCode -ne 401) { throw 'Unkeyed setup allowed' }
  $app = Invoke-RestMethod "$base/app" -Headers $headers -TimeoutSec 30
  if ($app.started -or $app.phonePairProblem -or (Test-Path $keyFile)) { throw 'Unexpected fresh setup state' }
  function Invoke-SetupCommand([string[]]$Command) {
    $payload = @{args=$Command} | ConvertTo-Json -Compress
    $response = Invoke-RestMethod "$base/run" -Method Post -Headers $headers -ContentType 'application/json' -Body $payload -TimeoutSec 60
    if ($response -notmatch 'exit: 0\s*$') { throw 'Setup command failed' }
    return $response
  }
  $null = Invoke-SetupCommand @('init','--name','Sample','--engine','codex','--language','English')
  $reply = Invoke-SetupCommand @('pair','--link')
  if ($reply -notmatch 'life://pair\?code=' -or $reply -notmatch '&mac=[0-9a-f]{64}' -or $reply -notmatch '&phoneProof=' -or $reply -notmatch '&relay=') {
    throw 'Missing encrypted pairing credentials'
  }
  $until = (Get-Date).AddSeconds(60)
  do {
    $gateway = Get-NetTCPConnection -LocalPort $env:LIFE_PORT -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($gateway -and (Get-NetUDPEndpoint -OwningProcess $gateway.OwningProcess -ErrorAction SilentlyContinue)) {
      Write-Host 'Installed setup, authorization, synthetic init, phone link and gateway UDP bind passed'
      return
    }
    Start-Sleep -Seconds 1
  } while ((Get-Date) -lt $until)
  throw 'Gateway did not bind after pairing'
} finally {
  if (!$life.HasExited) { $life.Kill($true); $life.WaitForExit(10000) | Out-Null }
}
