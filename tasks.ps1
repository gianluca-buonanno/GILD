<#
  GILD task runner.  Usage:  ./tasks.ps1 <command>
  Commands: setup | dev | backend | frontend | build | run | test | lint
#>
param(
  [Parameter(Position = 0)]
  [ValidateSet('setup', 'dev', 'backend', 'frontend', 'build', 'run', 'test', 'lint')]
  [string]$cmd = 'dev'
)

$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$backend = Join-Path $root 'backend'
$frontend = Join-Path $root 'frontend'

function Invoke-Setup {
  Write-Host '== Provisioning Python 3.12 (uv standalone) ==' -ForegroundColor Cyan
  uv python install 3.12
  Write-Host '== Backend venv + deps ==' -ForegroundColor Cyan
  Push-Location $backend
  uv venv --python 3.12
  uv pip install -e ".[dev]"
  Pop-Location
  Write-Host '== Frontend deps ==' -ForegroundColor Cyan
  Push-Location $frontend
  npm install
  Pop-Location
  Write-Host 'Setup complete.' -ForegroundColor Green
}

function Start-Backend {
  param([switch]$Reload)
  Push-Location $backend
  if ($Reload) {
    uv run uvicorn gild.main:app --host 127.0.0.1 --port 8000 --reload
  }
  else {
    uv run uvicorn gild.main:app --host 127.0.0.1 --port 8000
  }
  Pop-Location
}

function Invoke-Dev {
  Write-Host 'Starting FastAPI (:8000) and Next dev (:3000) in separate windows...' -ForegroundColor Cyan
  Start-Process powershell -ArgumentList @(
    '-NoExit', '-Command',
    "Set-Location '$backend'; uv run uvicorn gild.main:app --host 127.0.0.1 --port 8000 --reload"
  )
  Start-Process powershell -ArgumentList @(
    '-NoExit', '-Command',
    "Set-Location '$frontend'; npm run dev"
  )
  Write-Host 'Backend: http://127.0.0.1:8000   Frontend: http://127.0.0.1:3000' -ForegroundColor Green
}

function Invoke-Build {
  Write-Host '== Building frontend static export ==' -ForegroundColor Cyan
  Push-Location $frontend
  npm run build
  Pop-Location
  $static = Join-Path $backend 'gild/static'
  if (Test-Path $static) { Remove-Item -Recurse -Force "$static/*" -ErrorAction SilentlyContinue }
  else { New-Item -ItemType Directory -Force -Path $static | Out-Null }
  Copy-Item -Recurse -Force (Join-Path $frontend 'out/*') $static
  Write-Host "Static export copied to $static" -ForegroundColor Green
}

function Invoke-Run {
  Write-Host 'Serving UI + API on http://127.0.0.1:8000' -ForegroundColor Green
  $env:GILD_DEV = 'false'
  Start-Process 'http://127.0.0.1:8000'
  Start-Backend
}

function Invoke-Test {
  Push-Location $backend
  uv run pytest -q
  Pop-Location
}

function Invoke-Lint {
  Push-Location $backend
  uv run ruff check .
  Pop-Location
  Push-Location $frontend
  npm run lint
  npx tsc --noEmit
  Pop-Location
}

switch ($cmd) {
  'setup' { Invoke-Setup }
  'dev' { Invoke-Dev }
  'backend' { Start-Backend -Reload }
  'frontend' { Push-Location $frontend; npm run dev; Pop-Location }
  'build' { Invoke-Build }
  'run' { Invoke-Run }
  'test' { Invoke-Test }
  'lint' { Invoke-Lint }
}
