<#
.SYNOPSIS
#>
[CmdletBinding()]
param()
. "$PSScriptRoot\common.ps1"

Assert-Command @('node', 'npm')
$backend = Join-Path $RepoRoot 'backend'
$out = Join-Path $BuildDir 'backend'

Write-Step 'Backend: install and compile'
Invoke-Native -FilePath 'npm' -ArgumentList @('ci', '--no-audit', '--no-fund') -WorkingDirectory $backend
Invoke-Native -FilePath 'npm' -ArgumentList @('run', 'build') -WorkingDirectory $backend

Write-Step 'Backend: Lambda package'
if (Test-Path $out) { Remove-Item $out -Recurse -Force }
New-Item -ItemType Directory -Path $out -Force | Out-Null
Copy-Item -Path (Join-Path $backend 'dist') -Destination $out -Recurse
Copy-Item -Path (Join-Path $backend 'package.json') -Destination $out
Copy-Item -Path (Join-Path $backend 'package-lock.json') -Destination $out
Invoke-Native -FilePath 'npm' -ArgumentList @('ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund') -WorkingDirectory $out

if (-not (Test-Path (Join-Path $out 'dist\lambda.js'))) {
    throw 'dist/lambda.js is missing: is backend/src/lambda.ts in the repository?'
}
Write-Host "Lambda package ready: $out"
