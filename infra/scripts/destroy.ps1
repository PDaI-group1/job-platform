<#
.SYNOPSIS
#>
[CmdletBinding()]
param(
    [switch]$DeleteSecrets
)
. "$PSScriptRoot\common.ps1"

$tf = Get-TerraformBin
$answer = Read-Host 'This deletes the database, all jobs and the website. Type "destroy" to continue'
if ($answer -ne 'destroy') {
    Write-Host 'Cancelled.'
    return
}

$pkg = Join-Path $BuildDir 'backend'
if (-not (Test-Path $pkg)) { New-Item -ItemType Directory -Path $pkg -Force | Out-Null }

Write-Step "$tf destroy (deleting the Lambda network interfaces can take 20+ minutes)"
Invoke-Native -FilePath $tf -ArgumentList @('destroy', '-input=false', '-auto-approve') -WorkingDirectory $TfDir

if ($DeleteSecrets) {
    Write-Step 'Deleting the Gemini API key parameter'
    Invoke-Native -FilePath 'aws' -ArgumentList @('ssm', 'delete-parameter', '--region', (Get-AwsRegion), '--name', '/job-platform/gemini-api-key')
}
Write-Host 'All project resources are deleted.' -ForegroundColor Green
