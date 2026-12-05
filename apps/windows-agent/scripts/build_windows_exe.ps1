# Build standalone KIGLY Windows Background Agent executable
# Requires PyInstaller installed in an online Python 3.13 environment:
#   pip install pyinstaller==6.11.1

$ErrorActionPreference = "Stop"

$AgentRoot = Split-Path -Parent $PSScriptRoot
$Entry = Join-Path $AgentRoot "src\kigly_agent\__main__.py"
$DistDir = Join-Path $AgentRoot "dist"
$BuildDir = Join-Path $AgentRoot "build"

Write-Host "Building kigly-agent.exe from $Entry ..."
pyinstaller `
  --noconfirm `
  --clean `
  --onefile `
  --windowed `
  --name "kigly-agent" `
  --paths (Join-Path $AgentRoot "src") `
  --distpath $DistDir `
  --workpath $BuildDir `
  $Entry

if ($LASTEXITCODE -ne 0) {
  throw "PyInstaller build failed with exit code $LASTEXITCODE"
}

$ExePath = Join-Path $DistDir "kigly-agent.exe"
$Hash = Get-FileHash -Path $ExePath -Algorithm SHA256
"$($Hash.Hash)  kigly-agent.exe" | Set-Content -Path (Join-Path $DistDir "kigly-agent.exe.sha256") -Encoding utf8
Write-Host "Built $ExePath (SHA-256: $($Hash.Hash))"
