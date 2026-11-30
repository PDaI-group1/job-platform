<#
.SYNOPSIS
.EXAMPLE
#>
[CmdletBinding()]
param(
    [ValidateSet('crawler', 'matcher', 'migrate')]
    [string[]]$Job = @('crawler', 'matcher', 'migrate')
)
. "$PSScriptRoot\common.ps1"

Assert-Command @('aws', 'docker')
$out = Get-TfOutputs
$region = $out.region

Write-Step "Docker login to $($out.ecr_registry)"
$password = Get-NativeOutput -FilePath 'aws' -ArgumentList @('ecr', 'get-login-password', '--region', $region)
$password | & docker login --username AWS --password-stdin $out.ecr_registry
if ($LASTEXITCODE -ne 0) { throw 'docker login to ECR failed (is Docker Desktop running?)' }

$commit = $null
try {
    $commit = Get-NativeOutput -FilePath 'git' -ArgumentList @('-C', $RepoRoot, 'rev-parse', '--short', 'HEAD')
}
catch {
    $commit = $null
}

foreach ($name in $Job) {
    $repo = $out.ecr_repositories.$name
    Write-Step "Image $name -> $repo"
    $tags = @('-t', "${repo}:latest")
    if ($commit) { $tags += @('-t', "${repo}:$commit") }
    Invoke-Native -FilePath 'docker' -ArgumentList (@('build', '--platform', 'linux/amd64', '-f', "infra/docker/$name.Dockerfile") + $tags + @('.')) -WorkingDirectory $RepoRoot
    Invoke-Native -FilePath 'docker' -ArgumentList @('push', "${repo}:latest")
    if ($commit) { Invoke-Native -FilePath 'docker' -ArgumentList @('push', "${repo}:$commit") }
}
