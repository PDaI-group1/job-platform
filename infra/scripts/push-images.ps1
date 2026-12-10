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
$passwordFile = Join-Path ([System.IO.Path]::GetTempPath()) ("ecr-{0}.txt" -f [guid]::NewGuid())
try {
    [System.IO.File]::WriteAllText($passwordFile, $password.Trim(), (New-Object System.Text.UTF8Encoding $false))
    $login = Start-Process -FilePath (Resolve-NativeCommand 'docker') -NoNewWindow -Wait -PassThru `
        -RedirectStandardInput $passwordFile `
        -ArgumentList @('login', '--username', 'AWS', '--password-stdin', $out.ecr_registry)
    if ($login.ExitCode -ne 0) { throw "docker login to ECR failed (exit code $($login.ExitCode)). Is Docker Desktop running?" }
}
finally {
    if (Test-Path $passwordFile) { Remove-Item $passwordFile -Force }
}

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

if ($Job -contains 'matcher' -and $out.PSObject.Properties['worker_service']) {
    Write-Step "Worker: restart $($out.worker_service) with the new image"
    $null = Invoke-AwsJson @('ecs', 'update-service', '--region', $region,
        '--cluster', $out.ecs_cluster, '--service', $out.worker_service, '--force-new-deployment')
}
