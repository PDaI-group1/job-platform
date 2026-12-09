<#
.SYNOPSIS
.EXAMPLE
#>
[CmdletBinding()]
param(
    [switch]$AutoApprove,
    [switch]$SkipImages,
    [switch]$SkipMigrations,
    [switch]$SkipFrontend
)
. "$PSScriptRoot\common.ps1"

$tools = @('aws', 'node', 'npm')
if (-not $SkipImages) { $tools += 'docker' }
Assert-Command $tools
$null = Get-TerraformBin

Write-Step 'AWS account'
$identity = Invoke-AwsJson @('sts', 'get-caller-identity')
Write-Host "Account $($identity.Account) as $($identity.Arn), region $(Get-AwsRegion)"

& (Join-Path $PSScriptRoot 'deploy-infra.ps1') -AutoApprove:$AutoApprove
$out = Get-TfOutputs

if (-not $SkipImages) {
    & (Join-Path $PSScriptRoot 'push-images.ps1')
}
if (-not $SkipMigrations) {
    & (Join-Path $PSScriptRoot 'run-job.ps1') -Job migrate -Wait
}
if (-not $SkipFrontend) {
    & (Join-Path $PSScriptRoot 'deploy-frontend.ps1')
}

$geminiSet = $true
try {
    $found = Invoke-AwsJson @('ssm', 'describe-parameters', '--region', $out.region,
        '--parameter-filters', "Key=Name,Values=$($out.gemini_api_key_parameter)")
    $geminiSet = @($found.Parameters).Count -gt 0
}
catch {
    $geminiSet = $false
}

Write-Step 'Done'
Write-Host "Frontend: $($out.frontend_url)"
Write-Host "API:      $($out.api_url)/health"
Write-Host 'First data: .\infra\scripts\run-job.ps1 crawler -Wait; then .\infra\scripts\run-job.ps1 matcher -Wait'
Write-Host "CV worker: aws logs tail $($out.batch_log_group) --follow --log-stream-name-prefix worker --region $($out.region)"
if (-not $geminiSet) {
    Write-Warning "Gemini API key is not set; the matcher job and the CV worker will fail. Run .\infra\scripts\set-secret.ps1"
}
