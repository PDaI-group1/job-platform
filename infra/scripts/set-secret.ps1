<#
.SYNOPSIS
.EXAMPLE
#>
[CmdletBinding()]
param(
    [string]$Name = '/job-platform/gemini-api-key'
)
. "$PSScriptRoot\common.ps1"

Assert-Command @('aws')
$secure = Read-Host -Prompt "Value for $Name (input hidden)" -AsSecureString
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
$file = Join-Path ([System.IO.Path]::GetTempPath()) ("secret-{0}.txt" -f [guid]::NewGuid())
try {
    $plain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
    if (-not $plain.Trim()) { throw 'Empty value, nothing saved.' }
    [System.IO.File]::WriteAllText($file, $plain.Trim(), (New-Object System.Text.UTF8Encoding $false))
    $null = Invoke-AwsJson @('ssm', 'put-parameter', '--region', (Get-AwsRegion),
        '--name', $Name, '--type', 'SecureString', '--overwrite', '--value', "file://$file")
    Write-Host "Saved $Name" -ForegroundColor Green
}
finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
    if (Test-Path $file) { Remove-Item $file -Force }
}
