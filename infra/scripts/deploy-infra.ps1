<#
.SYNOPSIS
.EXAMPLE
#>
[CmdletBinding()]
param(
    [switch]$AutoApprove,
    [switch]$SkipBackendBuild
)
. "$PSScriptRoot\common.ps1"

Assert-Command @('aws')
$tf = Get-TerraformBin

if (-not $SkipBackendBuild) {
    & (Join-Path $PSScriptRoot 'build-backend.ps1')
}
elseif (-not (Test-Path (Join-Path $BuildDir 'backend\dist\lambda.js'))) {
    throw 'No backend package in infra/build/backend: run without -SkipBackendBuild.'
}

Write-Step "Infrastructure: $tf apply"
Invoke-Native -FilePath $tf -ArgumentList @('init', '-input=false') -WorkingDirectory $TfDir
$applyArgs = @('apply', '-input=false')
if ($AutoApprove) { $applyArgs += '-auto-approve' }
Invoke-Native -FilePath $tf -ArgumentList $applyArgs -WorkingDirectory $TfDir
