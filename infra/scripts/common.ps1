

Set-StrictMode -Version 3.0
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$script:RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$script:TfDir = Join-Path $RepoRoot 'infra\terraform'
$script:BuildDir = Join-Path $RepoRoot 'infra\build'

function Get-TerraformBin {
    if ($env:TERRAFORM_BIN) { return $env:TERRAFORM_BIN }
    foreach ($name in @('terraform', 'tofu')) {
        if (Get-Command $name -ErrorAction SilentlyContinue) { return $name }
    }
    throw 'Terraform is not installed (https://developer.hashicorp.com/terraform/install), or set $env:TERRAFORM_BIN.'
}

function Write-Step([string]$Message) {
    Write-Host ''
    Write-Host "==> $Message" -ForegroundColor Cyan
}

function Assert-Command([string[]]$Names) {
    $missing = @($Names | Where-Object { -not (Get-Command $_ -ErrorAction SilentlyContinue) })
    if ($missing.Count -gt 0) {
        throw "Missing tools: $($missing -join ', '). See infra/README.md, section Prerequisites."
    }
}

function Resolve-NativeCommand([string]$Name) {
    if ($Name -notmatch '[\\/]' -and -not [System.IO.Path]::HasExtension($Name)) {
        $cmd = Get-Command "$Name.cmd" -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($cmd) { return $cmd.Path }
    }
    return $Name
}

function Invoke-Native {
    param(
        [Parameter(Mandatory)][string]$FilePath,
        [string[]]$ArgumentList = @(),
        [string]$WorkingDirectory = $null
    )
    Set-StrictMode -Off
    if ($WorkingDirectory) { Push-Location $WorkingDirectory }
    try {
        & (Resolve-NativeCommand $FilePath) @ArgumentList
        if ($LASTEXITCODE -ne 0) {
            throw "'$FilePath $($ArgumentList -join ' ')' failed with exit code $LASTEXITCODE"
        }
    }
    finally {
        if ($WorkingDirectory) { Pop-Location }
    }
}

function Get-NativeOutput {
    param(
        [Parameter(Mandatory)][string]$FilePath,
        [string[]]$ArgumentList = @(),
        [string]$WorkingDirectory = $null
    )
    Set-StrictMode -Off
    if ($WorkingDirectory) { Push-Location $WorkingDirectory }
    try {
        $output = & (Resolve-NativeCommand $FilePath) @ArgumentList
        if ($LASTEXITCODE -ne 0) {
            throw "'$FilePath $($ArgumentList -join ' ')' failed with exit code $LASTEXITCODE"
        }
        return ($output -join "`n")
    }
    finally {
        if ($WorkingDirectory) { Pop-Location }
    }
}

function Invoke-AwsJson([string[]]$ArgumentList) {
    $json = Get-NativeOutput -FilePath 'aws' -ArgumentList ($ArgumentList + @('--output', 'json'))
    if (-not $json) { return $null }
    return $json | ConvertFrom-Json
}

function Get-TfOutputs {
    $tf = Get-TerraformBin
    $json = Get-NativeOutput -FilePath $tf -ArgumentList @('output', '-json') -WorkingDirectory $TfDir
    $raw = $json | ConvertFrom-Json
    if (-not $raw -or @($raw.PSObject.Properties).Count -eq 0) {
        throw 'No Terraform outputs: deploy the infrastructure first (infra/scripts/deploy.ps1).'
    }
    $outputs = [ordered]@{}
    foreach ($p in $raw.PSObject.Properties) { $outputs[$p.Name] = $p.Value.value }
    return [pscustomobject]$outputs
}


function New-ZipFromDirectory([string]$SourceDir, [string]$ZipPath) {
    Add-Type -AssemblyName System.IO.Compression
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    if (Test-Path $ZipPath) { Remove-Item $ZipPath -Force }
    $root = (Resolve-Path $SourceDir).Path.TrimEnd('\', '/')
    $zip = [System.IO.Compression.ZipFile]::Open($ZipPath, [System.IO.Compression.ZipArchiveMode]::Create)
    try {
        foreach ($file in Get-ChildItem -Path $root -Recurse -File) {
            $entry = $file.FullName.Substring($root.Length + 1).Replace('\', '/')
            [void][System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
                $zip, $file.FullName, $entry, [System.IO.Compression.CompressionLevel]::Optimal)
        }
    }
    finally {
        $zip.Dispose()
    }
}

function Get-AwsRegion {
    if ($env:AWS_REGION) { return $env:AWS_REGION }
    if ($env:AWS_DEFAULT_REGION) { return $env:AWS_DEFAULT_REGION }
    return 'eu-north-1'
}
