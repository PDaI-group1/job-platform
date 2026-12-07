<#
.SYNOPSIS
#>
[CmdletBinding()]
param(
    [int]$PollSeconds = 5
)
. "$PSScriptRoot\common.ps1"

Assert-Command @('aws', 'node', 'npm')
$out = Get-TfOutputs
$region = $out.region

$pkg = Get-ChildItem -Path (Join-Path $RepoRoot 'frontend') -Filter 'package.json' -Recurse -Depth 2 |
    Where-Object { $_.FullName -notmatch 'node_modules' } | Select-Object -First 1
if (-not $pkg) { throw 'No package.json under frontend/' }
$frontend = $pkg.DirectoryName

$apiVariables = @('VITE_API_BASE_URL', 'VITE_API_URL')
Write-Step "Frontend: build ($frontend) with $($apiVariables -join ' = ')=$($out.api_url)"
Invoke-Native -FilePath 'npm' -ArgumentList @('ci', '--no-audit', '--no-fund') -WorkingDirectory $frontend
$previous = @{}
foreach ($name in $apiVariables) {
    $previous[$name] = [Environment]::GetEnvironmentVariable($name, 'Process')
    [Environment]::SetEnvironmentVariable($name, $out.api_url, 'Process')
}
try {
    Invoke-Native -FilePath 'npm' -ArgumentList @('run', 'build') -WorkingDirectory $frontend
}
finally {
    foreach ($name in $apiVariables) { [Environment]::SetEnvironmentVariable($name, $previous[$name], 'Process') }
}

$dist = Join-Path $frontend 'dist'
if (-not (Test-Path (Join-Path $dist 'index.html'))) { throw "No index.html in $dist after the build" }
New-Item -ItemType Directory -Path $BuildDir -Force | Out-Null
$zip = Join-Path $BuildDir 'frontend.zip'
New-ZipFromDirectory -SourceDir $dist -ZipPath $zip

Write-Step 'Frontend: upload to Amplify'
$appId = $out.amplify_app_id
$branch = $out.amplify_branch
$deployment = Invoke-AwsJson @('amplify', 'create-deployment', '--region', $region, '--app-id', $appId, '--branch-name', $branch)
Invoke-WebRequest -Uri $deployment.zipUploadUrl -Method Put -InFile $zip -ContentType 'application/zip' -UseBasicParsing | Out-Null
$null = Invoke-AwsJson @('amplify', 'start-deployment', '--region', $region, '--app-id', $appId, '--branch-name', $branch, '--job-id', $deployment.jobId)

$final = @('SUCCEED', 'FAILED', 'CANCELLED')
do {
    Start-Sleep -Seconds $PollSeconds
    $status = (Invoke-AwsJson @('amplify', 'get-job', '--region', $region, '--app-id', $appId, '--branch-name', $branch, '--job-id', $deployment.jobId)).job.summary.status
    Write-Host ("{0:HH:mm:ss}  {1}" -f (Get-Date), $status)
} while ($final -notcontains $status)

if ($status -ne 'SUCCEED') { throw "Amplify deployment $($deployment.jobId) ended with $status" }
Write-Host "Frontend deployed: $($out.frontend_url)" -ForegroundColor Green
