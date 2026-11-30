<#
.SYNOPSIS
#>
[CmdletBinding()]
param()
. "$PSScriptRoot\common.ps1"

Assert-Command @('aws')
$out = Get-TfOutputs
$param = Invoke-AwsJson @('ssm', 'get-parameter', '--region', $out.region, '--name', $out.database_url_parameter, '--with-decryption')
Write-Output $param.Parameter.Value
