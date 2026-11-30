<#
.SYNOPSIS
.EXAMPLE
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory, Position = 0)]
    [ValidateSet('crawler', 'matcher', 'migrate')]
    [string]$Job,

    [string[]]$Command,

    [switch]$Wait,

    [int]$PollSeconds = 15
)
. "$PSScriptRoot\common.ps1"

Assert-Command @('aws')
$out = Get-TfOutputs
$region = $out.region
$jobName = "$Job-manual-$(Get-Date -Format 'yyyyMMdd-HHmmss')"

$submit = @('batch', 'submit-job', '--region', $region,
    '--job-name', $jobName,
    '--job-queue', $out.batch_job_queue,
    '--job-definition', $out.batch_job_definitions.$Job)

$overrides = $null
if ($Command) {
    $overrides = Join-Path ([System.IO.Path]::GetTempPath()) "$jobName-overrides.json"
    $json = ConvertTo-Json -InputObject @{ command = @($Command) } -Compress
    [System.IO.File]::WriteAllText($overrides, $json, (New-Object System.Text.UTF8Encoding $false))
    $submit += @('--container-overrides', "file://$overrides")
}

try {
    Write-Step "Submitting $Job ($jobName)"
    $result = Invoke-AwsJson $submit
}
finally {
    if ($overrides -and (Test-Path $overrides)) { Remove-Item $overrides -Force }
}
$jobId = $result.jobId
Write-Host "Job id: $jobId"
Write-Host "Console: https://$region.console.aws.amazon.com/batch/home?region=$region#jobs/fargate/detail/$jobId"

if (-not $Wait) {
    Write-Host "Logs:    aws logs tail $($out.batch_log_group) --follow --log-stream-name-prefix $Job --region $region"
    return
}

$final = @('SUCCEEDED', 'FAILED')
$last = ''
do {
    Start-Sleep -Seconds $PollSeconds
    $batchJob = (Invoke-AwsJson @('batch', 'describe-jobs', '--region', $region, '--jobs', $jobId)).jobs[0]
    if ($batchJob.status -ne $last) {
        Write-Host ("{0:HH:mm:ss}  {1}" -f (Get-Date), $batchJob.status)
        $last = $batchJob.status
    }
} while ($final -notcontains $batchJob.status)

$stream = $null
if ($batchJob.PSObject.Properties['container'] -and $batchJob.container.PSObject.Properties['logStreamName']) {
    $stream = $batchJob.container.logStreamName
}
if ($stream) {
    Write-Step 'Last log lines'
    $events = Invoke-AwsJson @('logs', 'get-log-events', '--region', $region,
        '--log-group-name', $out.batch_log_group, '--log-stream-name', $stream,
        '--limit', '40')
    foreach ($e in $events.events) { Write-Host $e.message }
}

if ($batchJob.status -eq 'FAILED') {
    $reason = ''
    if ($batchJob.PSObject.Properties['statusReason']) { $reason = $batchJob.statusReason }
    throw "Job $Job failed: $reason"
}
Write-Host "Job $Job succeeded." -ForegroundColor Green
