<#
.SYNOPSIS
    Automatically rebuilds and publishes the static /atlas/demo bundle to the LifeScribe
    website repo (and pushes to origin/master to trigger Vercel auto-deploy) whenever
    demo-relevant commits are pushed to LifeScribe Atlas's main branch.

    Invoked by .git/hooks/pre-push (installed via scripts/install_demo_sync_hook.ps1).
    Set $env:LIFESCRIBE_SKIP_DEMO_SYNC = "1" to bypass for a single push.
#>
param(
    [string]$WebsiteRepo = "D:\My Data\My Apps\LifeScribe",
    [string[]]$RefLines = @(),
    [switch]$Force
)

$ErrorActionPreference = "Stop"

if (-not $Force -and $env:LIFESCRIBE_SKIP_DEMO_SYNC -eq "1") {
    Write-Host "[demo-sync] Skipped (LIFESCRIBE_SKIP_DEMO_SYNC=1)." -ForegroundColor Yellow
    exit 0
}

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$ZeroSha = "0000000000000000000000000000000000000000"

$WatchPrefixes = @(
    "web/src/",
    "web/public/",
    "web/index.html",
    "web/package.json",
    "web/vite.config.ts",
    "backend/src/lifescribe/demo/",
    "backend/src/lifescribe/api/",
    "backend/src/lifescribe/db/repositories/",
    "scripts/export_demo_data.py"
)

function Test-DemoRelevantPath([string]$RelPath) {
    $norm = $RelPath.Replace("\", "/")
    foreach ($prefix in $WatchPrefixes) {
        if ($norm.StartsWith($prefix, [System.StringComparison]::OrdinalIgnoreCase)) {
            return $true
        }
    }
    return $false
}

$shouldSync = $Force.IsPresent
$pushedSha = $null

if (-not $shouldSync) {
    if ($RefLines.Count -eq 0) {
        if ([Console]::IsInputRedirected) {
            $rawIn = [Console]::In.ReadToEnd()
            if (-not [string]::IsNullOrWhiteSpace($rawIn)) {
                $RefLines = $rawIn -split "`r?`n"
            }
        } else {
            # Manual invocation without stdin -> default to checking HEAD vs origin/main
            $remoteHead = (git -C $RepoRoot rev-parse origin/main 2>$null)
            if ($remoteHead) {
                $RefLines = @("refs/heads/main $(git -C $RepoRoot rev-parse HEAD) refs/heads/main $remoteHead")
            }
        }
    }

    foreach ($line in $RefLines) {
        if ([string]::IsNullOrWhiteSpace($line)) { continue }
        $parts = $line.Trim() -split "\s+"
        if ($parts.Length -lt 4) { continue }
        $localRef = $parts[0]
        $localSha = $parts[1]
        $remoteRef = $parts[2]
        $remoteSha = $parts[3]

        if ($remoteRef -ne "refs/heads/main" -and $localRef -ne "refs/heads/main") {
            continue
        }
        if ($localSha -eq $ZeroSha) {
            continue
        }

        $pushedSha = $localSha
        if ($remoteSha -eq $ZeroSha -or [string]::IsNullOrWhiteSpace($remoteSha)) {
            $changedFiles = git -C $RepoRoot diff-tree --no-commit-id --name-only -r $localSha
        } else {
            $changedFiles = git -C $RepoRoot diff --name-only "$remoteSha..$localSha"
        }

        foreach ($f in $changedFiles) {
            if (Test-DemoRelevantPath $f) {
                $shouldSync = $true
                break
            }
        }
        if ($shouldSync) { break }
    }
}

if (-not $shouldSync) {
    Write-Host "[demo-sync] No demo-relevant changes on main; skipping /atlas/demo rebuild." -ForegroundColor DarkGray
    exit 0
}

if (-not (Test-Path (Join-Path $WebsiteRepo ".git"))) {
    Write-Host "[demo-sync] Website repo not found at '$WebsiteRepo'; skipping local sync (GitHub Actions will handle it if configured)." -ForegroundColor Yellow
    exit 0
}

$websiteBranch = (git -C $WebsiteRepo rev-parse --abbrev-ref HEAD).Trim()
if ($websiteBranch -ne "master") {
    Write-Host "[demo-sync] Warning: $WebsiteRepo is on branch '$websiteBranch' (not 'master'). Skipping auto-commit/push to avoid touching that branch." -ForegroundColor Yellow
    exit 0
}

$shortSha = if ($pushedSha) { $pushedSha.Substring(0, [Math]::Min(7, $pushedSha.Length)) } else { (git -C $RepoRoot rev-parse --short HEAD).Trim() }
Write-Host "[demo-sync] Demo-relevant changes detected on main ($shortSha). Rebuilding /atlas/demo..." -ForegroundColor Cyan

$demoTarget = Join-Path $WebsiteRepo "apps\web\public\atlas\demo"
& (Join-Path $PSScriptRoot "publish_demo.ps1") -WebsiteDemoTarget $demoTarget
if ($LASTEXITCODE -ne 0) {
    throw "[demo-sync] publish_demo.ps1 failed."
}

$status = git -C $WebsiteRepo status --porcelain -- apps/web/public/atlas/demo
if (-not $status) {
    Write-Host "[demo-sync] /atlas/demo output is unchanged; nothing to push to LifeScribe." -ForegroundColor Green
    exit 0
}

Write-Host "[demo-sync] Committing and pushing updated /atlas/demo to LifeScribe (master -> Vercel)..." -ForegroundColor Cyan
git -C $WebsiteRepo add -A -- apps/web/public/atlas/demo
if ($LASTEXITCODE -ne 0) { throw "[demo-sync] git add failed in $WebsiteRepo" }

git -C $WebsiteRepo commit -m "chore(atlas): sync /atlas/demo from LifeScribe-Atlas@$shortSha" -- apps/web/public/atlas/demo
if ($LASTEXITCODE -ne 0) { throw "[demo-sync] git commit failed in $WebsiteRepo" }

git -C $WebsiteRepo push origin master
if ($LASTEXITCODE -ne 0) { throw "[demo-sync] git push failed in $WebsiteRepo" }

Write-Host "[demo-sync] Deployed updated /atlas/demo to LifeScribe master (Vercel auto-deploy triggered)." -ForegroundColor Green
