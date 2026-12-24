<#
.SYNOPSIS
    Installs the local Git pre-push hook in LifeScribe Atlas so pushing demo-relevant
    changes to `main` automatically rebuilds, commits, and pushes `/atlas/demo` to the
    LifeScribe website repo (triggering Vercel auto-deploy).
#>
$ErrorActionPreference = "Stop"
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$HooksDir = Join-Path $RepoRoot ".git\hooks"
$HookPath = Join-Path $HooksDir "pre-push"

if (-not (Test-Path $HooksDir)) {
    throw "Git hooks directory not found at $HooksDir"
}

$hookContent = @'
#!/bin/sh
# Auto-installed by scripts/install_demo_sync_hook.ps1
# Rebuilds and deploys /atlas/demo to the LifeScribe website repo when main changes.
# Bypass for one push with: LIFESCRIBE_SKIP_DEMO_SYNC=1 git push

if [ "${LIFESCRIBE_SKIP_DEMO_SYNC:-0}" = "1" ]; then
  echo "[demo-sync] Skipped (LIFESCRIBE_SKIP_DEMO_SYNC=1)."
  exit 0
fi

REPO_ROOT="$(git rev-parse --show-toplevel)"

if command -v powershell.exe >/dev/null 2>&1; then
  powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$REPO_ROOT/scripts/sync_demo_on_push.ps1"
  exit $?
fi

exit 0
'@

# Ensure LF line endings for Git Bash sh
$hookLf = $hookContent -replace "`r`n", "`n"
[System.IO.File]::WriteAllText($HookPath, $hookLf, [System.Text.UTF8Encoding]::new($false))
Write-Host "Installed pre-push demo sync hook at $HookPath" -ForegroundColor Green
