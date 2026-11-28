<#
.SYNOPSIS
    Builds Mimic Local and packages it as a zip for a GitHub release, with Node.js bundled.

.DESCRIPTION
    1. Builds the phone app (web), the local server (rift) and Conduit in Release mode.
    2. Copies only what is needed to run into release\Mimic-Local-<version>\:
         Conduit.exe, Conduit.exe.config, rift\dist, rift production libraries, web\dist,
         node\node.exe, LICENSE and a short README.txt.
    3. Zips it as release\Mimic-Local-<version>.zip.

    The version comes from Program.VERSION in conduit\Program.cs.

.PARAMETER NodeExe
    The node.exe to bundle. Defaults to the node.exe on PATH.

.PARAMETER NodeVersion
    Instead of NodeExe, download this official Node.js version (for example 24.14.1) for
    Windows x64 from nodejs.org and check it against the published SHA-256 checksum. Use the same
    major version as the Node.js installed here: the database driver is compiled for it.

.PARAMETER SkipBuild
    Package the existing build output without rebuilding.

.EXAMPLE
    .\scripts\release.ps1
.EXAMPLE
    .\scripts\release.ps1 -NodeVersion 22.12.0
#>
param(
    [string]$NodeExe,
    [string]$NodeVersion,
    [switch]$SkipBuild
)

$ErrorActionPreference = "Stop"
$repo = Split-Path -Parent $PSScriptRoot

function Invoke-Step([string]$Name, [scriptblock]$Action) {
    Write-Host "==> $Name" -ForegroundColor Cyan
    $global:LASTEXITCODE = 0
    & $Action
    if ($LASTEXITCODE -and $LASTEXITCODE -ne 0) { throw "$Name failed (exit code $LASTEXITCODE)." }
}

# Version, from the one the app shows.
$programSource = Get-Content -Raw (Join-Path $repo "conduit\Program.cs")
$versionMatch = [regex]::Match($programSource, 'VERSION\s*=\s*"([^"]+)"')
if (-not $versionMatch.Success) { throw "Could not read Program.VERSION from conduit\Program.cs." }
$version = $versionMatch.Groups[1].Value
$name = "Mimic-Local-$version"
$releaseDir = Join-Path $repo "release"
$stage = Join-Path $releaseDir $name
$zip = Join-Path $releaseDir "$name.zip"
Write-Host "Packaging $name" -ForegroundColor Green

# 1. Build.
if (-not $SkipBuild) {
    Invoke-Step "Building the phone app" {
        Push-Location (Join-Path $repo "web")
        try {
            $env:NODE_OPTIONS = "--openssl-legacy-provider" # webpack 4 on Node 17+
            # Only install when needed, and never rewrite yarn.lock during a release.
            if (-not (Test-Path "node_modules")) { yarn install --pure-lockfile --non-interactive }
            if ($LASTEXITCODE -eq 0) { yarn build }
        } finally { Remove-Item Env:NODE_OPTIONS -ErrorAction SilentlyContinue; Pop-Location }
    }

    Invoke-Step "Installing the local server's build tools" {
        Push-Location (Join-Path $repo "rift")
        try { if (-not (Test-Path "node_modules")) { yarn install --pure-lockfile --non-interactive } } finally { Pop-Location }
    }

    $vswhere = Join-Path ${env:ProgramFiles(x86)} "Microsoft Visual Studio\Installer\vswhere.exe"
    if (-not (Test-Path $vswhere)) { throw "Visual Studio was not found (vswhere.exe is missing)." }
    $msbuild = & $vswhere -latest -requires Microsoft.Component.MSBuild -find "MSBuild\**\Bin\MSBuild.exe" | Select-Object -First 1
    if (-not $msbuild) { throw "MSBuild was not found. Install the .NET desktop development workload." }

    # Conduit's build also compiles the local server (yarn bundle).
    Invoke-Step "Building Conduit" {
        & $msbuild (Join-Path $repo "conduit\Conduit.sln") -p:Configuration=Release -v:minimal -nologo
    }
}

$conduitOut = Join-Path $repo "conduit\bin\Release"
foreach ($required in @(
    (Join-Path $conduitOut "Conduit.exe"),
    (Join-Path $repo "rift\dist\index.js"),
    (Join-Path $repo "web\dist\index.html"),
    (Join-Path $repo "rift\node_modules\sqlite\package.json"))) {
    if (-not (Test-Path $required)) { throw "Missing build output: $required. Run without -SkipBuild." }
}

# 2. Stage a clean folder.
Invoke-Step "Staging $stage" {
    if (Test-Path $stage) { Remove-Item -Recurse -Force $stage }
    New-Item -ItemType Directory -Force (Join-Path $stage "rift") | Out-Null
    New-Item -ItemType Directory -Force (Join-Path $stage "web") | Out-Null
    New-Item -ItemType Directory -Force (Join-Path $stage "node") | Out-Null

    Copy-Item (Join-Path $conduitOut "Conduit.exe") $stage
    Copy-Item (Join-Path $conduitOut "Conduit.exe.config") $stage
    Copy-Item -Recurse (Join-Path $repo "rift\dist") (Join-Path $stage "rift\dist")
    Copy-Item (Join-Path $repo "rift\package.json") (Join-Path $stage "rift")
    Copy-Item (Join-Path $repo "rift\yarn.lock") (Join-Path $stage "rift")
    Copy-Item -Recurse (Join-Path $repo "web\dist") (Join-Path $stage "web\dist")
    if (Test-Path (Join-Path $repo "LICENSE")) { Copy-Item (Join-Path $repo "LICENSE") $stage }
}

# Runtime libraries only, copied from the working install rather than reinstalled (a fresh install
# from rift\yarn.lock gets an sqlite3 with no driver for current Node.js). See copy-runtime-modules.js.
# The sqlite3 driver is compiled for one Node.js major version, so bundle the same major version
# that is installed on this PC; the check below fails if they don't match.
Invoke-Step "Copying the local server's runtime libraries" {
    node (Join-Path $PSScriptRoot "copy-runtime-modules.js") (Join-Path $repo "rift") (Join-Path $stage "rift\node_modules")
    Remove-Item (Join-Path $stage "rift\yarn.lock")
}

# Node.js.
Invoke-Step "Bundling Node.js" {
    $target = Join-Path $stage "node\node.exe"
    if ($NodeVersion) {
        $base = "https://nodejs.org/dist/v$NodeVersion"
        $temp = Join-Path ([IO.Path]::GetTempPath()) ("mimic-node-" + [Guid]::NewGuid())
        New-Item -ItemType Directory $temp | Out-Null
        try {
            Invoke-WebRequest "$base/win-x64/node.exe" -OutFile (Join-Path $temp "node.exe") -UseBasicParsing
            $sums = (Invoke-WebRequest "$base/SHASUMS256.txt" -UseBasicParsing).Content
            $expected = ([regex]::Match($sums, '([a-f0-9]{64})\s+win-x64/node\.exe')).Groups[1].Value
            $actual = (Get-FileHash (Join-Path $temp "node.exe") -Algorithm SHA256).Hash.ToLowerInvariant()
            if (-not $expected -or $expected -ne $actual) { throw "node.exe checksum does not match nodejs.org's SHASUMS256.txt." }
            Copy-Item (Join-Path $temp "node.exe") $target
        } finally { Remove-Item -Recurse -Force $temp }
    } else {
        if (-not $NodeExe) {
            $command = Get-Command node -ErrorAction SilentlyContinue
            if (-not $command) { throw "Node.js was not found on PATH. Pass -NodeExe or -NodeVersion." }
            $NodeExe = $command.Source
        }
        Copy-Item $NodeExe $target
    }
    $bundledVersion = & $target -v
    if ($LASTEXITCODE -ne 0) { throw "The bundled node.exe does not run." }
    Write-Host "    Node.js $bundledVersion"
}

# Check that the packaged server loads with the bundled Node.js and its own libraries.
Invoke-Step "Checking the packaged server" {
    Push-Location (Join-Path $stage "rift")
    try {
        & (Join-Path $stage "node\node.exe") -e "require('express'); require('ws'); require('uuid'); require('body-parser'); require('sqlite'); console.log('    libraries load')"
    } finally { Pop-Location }
}

Invoke-Step "Writing README.txt" {
    @"
Mimic Local $version

Control your League of Legends client from your phone over your own Wi-Fi.

How to run
1. Unzip this folder somewhere you can write to, for example Documents\Mimic-Local.
   Mimic keeps its server data next to it, so Program Files will not work.
2. Run Conduit.exe and start League of Legends.
3. Scan the QR code with your phone (same Wi-Fi as the PC) and approve the phone on the PC.

Node.js is included in the node folder; nothing else needs to be installed.
If Windows Firewall asks, allow Node.js on private networks so your phone can connect.

Source and help: https://github.com/M4vm/Mimic-Local
"@ | Set-Content -Encoding UTF8 (Join-Path $stage "README.txt")
}

# 3. Zip.
Invoke-Step "Creating $zip" {
    if (Test-Path $zip) { Remove-Item -Force $zip }
    Compress-Archive -Path $stage -DestinationPath $zip -CompressionLevel Optimal
}

$size = [math]::Round((Get-Item $zip).Length / 1MB, 1)
Write-Host "Done: $zip ($size MB)" -ForegroundColor Green
