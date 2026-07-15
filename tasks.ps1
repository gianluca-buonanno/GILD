<#
  GILD task runner.  Usage:  ./tasks.ps1 <command>
  Commands: setup | dev | backend | frontend | build | run | desktop | freeze | dist | test | lint
#>
param(
  [Parameter(Position = 0)]
  [ValidateSet('setup', 'dev', 'backend', 'frontend', 'build', 'run', 'desktop', 'freeze', 'dist', 'test', 'lint')]
  [string]$cmd = 'dev'
)

$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$backend = Join-Path $root 'backend'
$frontend = Join-Path $root 'frontend'
$desktop = Join-Path $root 'desktop'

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

function Invoke-Freeze {
  # Phase 2: freeze the backend into a standalone onedir bundle (no Python needed to run it).
  # Output: backend/dist/gild-backend/gild-backend.exe  (the desktop app auto-detects + prefers it).
  $static = Join-Path $backend 'gild/static/index.html'
  if (-not (Test-Path $static)) {
    Write-Host 'No built UI found — running ./tasks.ps1 build first...' -ForegroundColor Yellow
    Invoke-Build
  }
  Push-Location $backend
  uv pip install pyinstaller
  uv run pyinstaller --noconfirm gild-backend.spec
  Pop-Location
  Write-Host "Frozen backend at $backend\dist\gild-backend\gild-backend.exe" -ForegroundColor Green
}

function Repair-WinCodeSign {
  # Windows workaround: electron-builder's winCodeSign archive contains macOS symlinks (.dylib)
  # whose extraction needs the symbolic-link privilege (Developer Mode / admin). We build UNSIGNED
  # for Windows, so we pre-extract it into the cache EXCLUDING the darwin folder — then electron-
  # builder finds the cache populated and skips its own symlink-creating extraction. No-op until the
  # archive has been downloaded (electron-builder fetches the .7z before extracting, so a first run
  # that fails still leaves the .7z cached for the retry). Returns $true if it extracted anything.
  $wcs = Join-Path $env:LOCALAPPDATA 'electron-builder\Cache\winCodeSign'
  $sevenzip = Join-Path $desktop 'node_modules\7zip-bin\win\x64\7za.exe'
  if (-not (Test-Path $wcs) -or -not (Test-Path $sevenzip)) { return $false }
  $did = $false
  foreach ($z in Get-ChildItem $wcs -Filter *.7z -ErrorAction SilentlyContinue) {
    $dir = Join-Path $wcs $z.BaseName
    if (Test-Path $dir) { Remove-Item -Recurse -Force $dir -ErrorAction SilentlyContinue }
    New-Item -ItemType Directory -Force -Path $dir | Out-Null
    & $sevenzip x $z.FullName "-o$dir" '-xr!darwin' '-y' -bso0 -bsp0 2>$null | Out-Null
    $did = $true
  }
  return $did
}

function Invoke-Dist {
  # Phase 3: build the distributable Windows installer (electron-builder -> NSIS).
  # Bundles the frozen backend (extraResources) + the Electron shell into GILD-Setup-<ver>.exe.
  $frozen = Join-Path $backend 'dist/gild-backend/gild-backend.exe'
  if (-not (Test-Path $frozen)) {
    Write-Host 'Frozen backend not found — running ./tasks.ps1 freeze first...' -ForegroundColor Yellow
    Invoke-Freeze
  }
  Push-Location $desktop
  if (-not (Test-Path (Join-Path $desktop 'node_modules'))) {
    Write-Host '== Installing desktop deps (Electron + builder) ==' -ForegroundColor Cyan
    npm install
  }
  $env:CSC_IDENTITY_AUTO_DISCOVERY = 'false'  # unsigned local build — don't hunt for a signing cert
  Repair-WinCodeSign | Out-Null               # pre-fix if the archive is already cached
  npm run dist
  if ($LASTEXITCODE -ne 0) {
    Write-Host 'First pass failed (likely winCodeSign extraction) — repairing cache and retrying...' -ForegroundColor Yellow
    Repair-WinCodeSign | Out-Null
    npm run dist
  }
  Pop-Location
  Write-Host "Installer written to $desktop\dist-installer" -ForegroundColor Green
}

function Invoke-Desktop {
  # Native Electron shell (Phase 1): spawns the venv backend + renders it in a window.
  # Needs the static UI built once:  ./tasks.ps1 build
  $static = Join-Path $backend 'gild/static/index.html'
  if (-not (Test-Path $static)) {
    Write-Host 'No built UI found — running ./tasks.ps1 build first...' -ForegroundColor Yellow
    Invoke-Build
  }
  Push-Location $desktop
  if (-not (Test-Path (Join-Path $desktop 'node_modules'))) {
    Write-Host '== Installing Electron (first run, ~200 MB) ==' -ForegroundColor Cyan
    npm install
  }
  Write-Host 'Launching GILD desktop app...' -ForegroundColor Green
  npm start
  Pop-Location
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
  'desktop' { Invoke-Desktop }
  'freeze' { Invoke-Freeze }
  'dist' { Invoke-Dist }
  'test' { Invoke-Test }
  'lint' { Invoke-Lint }
}
