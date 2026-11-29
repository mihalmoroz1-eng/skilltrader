$ErrorActionPreference = "Stop"

$repoRoot = Split-Path -Parent $PSScriptRoot
Set-Location $repoRoot

function Invoke-Checked {
    param(
        [Parameter(Mandatory = $true)][string]$Executable,
        [Parameter(Mandatory = $true)][string[]]$Arguments
    )
    & $Executable @Arguments
    if ($LASTEXITCODE -ne 0) {
        throw "Command failed ($LASTEXITCODE): $Executable $($Arguments -join ' ')"
    }
}

$node = Get-Command node -ErrorAction Stop
$pnpm = Get-Command pnpm.cmd -ErrorAction SilentlyContinue
if (-not $pnpm) {
    $pnpm = Get-Command pnpm -ErrorAction Stop
}
$python = Get-Command python -ErrorAction Stop

$nodeVersion = (& $node.Source --version).Trim()
if ($nodeVersion -notmatch '^v(22|2[3-9]|[3-9][0-9])\.') {
    throw "Node.js 22 or newer is required. Found: $nodeVersion"
}

$pythonVersion = (& $python.Source --version).Trim()
if ($pythonVersion -notmatch '^Python 3\.(1[2-9]|[2-9][0-9])\.') {
    throw "Python 3.12 or newer is required. Found: $pythonVersion"
}

$venvRoot = Join-Path $env:LOCALAPPDATA "SkillTraderDemoVideo"
$venvPath = Join-Path $venvRoot ".venv"
$venvPython = Join-Path $venvPath "Scripts\python.exe"
New-Item -ItemType Directory -Force -Path $venvRoot | Out-Null

if (-not (Test-Path $venvPython)) {
    Invoke-Checked $python.Source @("-m", "venv", $venvPath)
}

Write-Host "[1/5] Install isolated Playwright runtime" -ForegroundColor Cyan
Invoke-Checked $venvPython @("-m", "pip", "install", "--upgrade", "pip", "playwright")
Invoke-Checked $venvPython @("-m", "playwright", "install", "chromium")

Write-Host "[2/5] Install SkillTrader dependencies" -ForegroundColor Cyan
Invoke-Checked $pnpm.Source @("install", "--frozen-lockfile")

Write-Host "[3/5] Build the actual offline DEMO interface" -ForegroundColor Cyan
Invoke-Checked $pnpm.Source @("build:android-demo")

Write-Host "[4/5] Start local preview and record real browser interactions" -ForegroundColor Cyan
$stdoutLog = Join-Path $env:TEMP "skilltrader-demo-preview.stdout.log"
$stderrLog = Join-Path $env:TEMP "skilltrader-demo-preview.stderr.log"
$preview = Start-Process -FilePath $pnpm.Source -ArgumentList @("exec", "vite", "preview", "--host", "127.0.0.1", "--port", "4173", "--strictPort") -WorkingDirectory $repoRoot -PassThru -WindowStyle Hidden -RedirectStandardOutput $stdoutLog -RedirectStandardError $stderrLog

try {
    $ready = $false
    for ($attempt = 0; $attempt -lt 40; $attempt++) {
        if ($preview.HasExited) {
            throw "Vite preview stopped unexpectedly. See $stderrLog"
        }
        try {
            $response = Invoke-WebRequest -Uri "http://127.0.0.1:4173/" -TimeoutSec 3
            if ($response.StatusCode -eq 200) {
                $ready = $true
                break
            }
        }
        catch {
            Start-Sleep -Seconds 2
        }
    }

    if (-not $ready) {
        throw "Vite preview did not become ready. See $stderrLog"
    }

    Invoke-Checked $venvPython @(
        "scripts/record-demo.py",
        "--url", "http://127.0.0.1:4173",
        "--output", "docs/demo/skilltrader-offline-demo.webm"
    )
}
finally {
    if ($preview -and -not $preview.HasExited) {
        & taskkill.exe /PID $preview.Id /T /F | Out-Null
    }
}

Write-Host "[5/5] Recording created" -ForegroundColor Green
$videoPath = Join-Path $repoRoot "docs\demo\skilltrader-offline-demo.webm"
if (-not (Test-Path $videoPath)) {
    throw "Expected video file was not created: $videoPath"
}
$video = Get-Item $videoPath
Write-Host ("File: {0}" -f $video.FullName)
Write-Host ("Size: {0:N2} MB" -f ($video.Length / 1MB))
Write-Host "The video is an offline DEMO capture: synthetic data, server AI and server PAPER disabled, LIVE off."
