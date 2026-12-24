<#
.SYNOPSIS
    Builds the static interactive LifeScribe Atlas demo (Alicia Smith) and publishes it
    to the LifeScribe website repo at apps/web/public/atlas/demo/.
#>
param(
    [string]$WebsiteDemoTarget = "D:\My Data\My Apps\LifeScribe\apps\web\public\atlas\demo",
    [switch]$SkipCopy
)

$ErrorActionPreference = "Stop"
$RepoRoot = Resolve-Path (Join-Path $PSScriptRoot "..")
$Python = Join-Path $RepoRoot ".venv\Scripts\python.exe"
$WebDir = Join-Path $RepoRoot "web"
$DistDemo = Join-Path $WebDir "dist-demo"

Write-Host "==> 1/3 Exporting Alicia Smith static JSON snapshots & media..." -ForegroundColor Cyan
& $Python (Join-Path $RepoRoot "scripts\export_demo_data.py")
if ($LASTEXITCODE -ne 0) { throw "export_demo_data.py failed with exit code $LASTEXITCODE" }

Write-Host "==> 2/3 Building static Vite demo bundle (web/dist-demo)..." -ForegroundColor Cyan
Push-Location $WebDir
try {
    npm run build:demo
    if ($LASTEXITCODE -ne 0) { throw "npm run build:demo failed with exit code $LASTEXITCODE" }
} finally {
    Pop-Location
}

if (-not $SkipCopy) {
    Write-Host "==> 3/3 Publishing static demo to $WebsiteDemoTarget ..." -ForegroundColor Cyan
    if (Test-Path $WebsiteDemoTarget) {
        Remove-Item -Path $WebsiteDemoTarget -Recurse -Force
    }
    New-Item -ItemType Directory -Force -Path $WebsiteDemoTarget | Out-Null
    Copy-Item -Path (Join-Path $DistDemo "*") -Destination $WebsiteDemoTarget -Recurse -Force
    $sizeMb = [Math]::Round(((Get-ChildItem -Path $WebsiteDemoTarget -Recurse -File | Measure-Object -Property Length -Sum).Sum / 1MB), 2)
    Write-Host "Published /atlas/demo ($sizeMb MB) to $WebsiteDemoTarget" -ForegroundColor Green
}
