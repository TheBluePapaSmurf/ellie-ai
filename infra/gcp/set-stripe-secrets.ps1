# Stores the live Stripe key and webhook secret in Secret Manager (asks for both; input stays hidden).
# Run from the repo root:  & .\infra\gcp\set-stripe-secrets.ps1
param([string]$Project = 'ellie-app-production')
# Continue: gcloud prints progress on stderr, which Windows PowerShell would otherwise treat as fatal.
# Failures are detected through $LASTEXITCODE instead.
$ErrorActionPreference = 'Continue'

function Read-Secret([string]$Prompt, [string[]]$Prefixes) {
  while ($true) {
    $secure = Read-Host -AsSecureString $Prompt
    $value = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)).Trim()
    foreach ($p in $Prefixes) { if ($value.StartsWith($p)) { return $value } }
    Write-Host "  That doesn't look right: it should start with $($Prefixes -join ' or '). Try again." -ForegroundColor Yellow
  }
}

function Save-Secret([string]$Name, [string]$Value) {
  $file = [IO.Path]::GetTempFileName()
  try {
    [IO.File]::WriteAllText($file, $Value) # no trailing newline
    # `list` answers empty instead of failing when the secret doesn't exist yet.
    $existing = & gcloud secrets list --project=$Project --filter="name~/secrets/$Name`$" --format='value(name)'
    if ($existing) {
      & gcloud secrets versions add $Name --data-file=$file --project=$Project
    } else {
      & gcloud secrets create $Name --data-file=$file --replication-policy=automatic --project=$Project
    }
    if ($LASTEXITCODE -ne 0) { throw "gcloud could not save $Name" }
    Write-Host "  $Name saved." -ForegroundColor Green
  } finally {
    Remove-Item $file -Force
  }
}

Write-Host "Stripe secrets for project $Project. Paste each value (it stays hidden) and press Enter."
$key = $null
$envFile = Join-Path (Get-Location) '.env'
if (Test-Path $envFile) {
  $line = Get-Content $envFile | Where-Object { $_ -match '^STRIPE_SECRET_KEY=(rk_live_|sk_live_)' } | Select-Object -First 1
  if ($line) {
    $answer = Read-Host '1/2  Found a live Stripe key in .env. Use it? (Y/n)'
    if ($answer -notmatch '^[nN]') { $key = $line.Substring('STRIPE_SECRET_KEY='.Length).Trim() }
  }
}
if (-not $key) { $key = Read-Secret '1/2  Stripe live key (rk_live_... or sk_live_...)' @('rk_live_', 'sk_live_') }
Save-Secret 'STRIPE_SECRET_KEY' $key
$hook = Read-Secret '2/2  Webhook signing secret (whsec_...)' @('whsec_')
Save-Secret 'STRIPE_WEBHOOK_SECRET' $hook
Write-Host 'Done. You can close this tab.' -ForegroundColor Green
