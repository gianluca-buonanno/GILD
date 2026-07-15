# GILD desktop shell (Electron)

Runs GILD as a native desktop app instead of a browser tab. The shell spawns the existing Python
FastAPI backend as a child process on a free loopback port, waits for it to be healthy, then renders
the FastAPI-served UI in a window (`http://127.0.0.1:<port>` — never `file://`, so SSE streaming and
Screen Sage's `getDisplayMedia` keep working). Electron's screen-capture handler is wired so Screen
Sage works in the app.

## Run (Phase 1 — over the repo venv backend)

Prereqs (once): `./tasks.ps1 setup` then `./tasks.ps1 build` (the desktop window loads the built
static UI that the backend serves).

```
./tasks.ps1 desktop
```

or directly:

```
cd desktop
npm install     # first time — pulls Electron (~200 MB)
npm start
```

## Build the installer (Phase 3)

```
./tasks.ps1 freeze     # once: build the standalone backend (backend/dist/gild-backend)
./tasks.ps1 dist       # -> desktop/dist-installer/GILD-Setup-<version>.exe
```

`dist` runs electron-builder (NSIS), bundling the frozen backend as `extraResources`. Output:
- `dist-installer/GILD-Setup-<version>.exe` — the per-user installer (desktop + Start-Menu shortcuts).
- `dist-installer/win-unpacked/GILD.exe` — the same app, unpacked/portable (no install needed).

### winCodeSign / symlink gotcha (Windows)

electron-builder downloads a `winCodeSign` helper whose archive contains macOS symlinks; extracting
them needs the symbolic-link privilege, which a normal user shell lacks — you'll see
*"Cannot create symbolic link: A required privilege is not held by the client."* We mitigate this by:
- `win.signAndEditExecutable: false` (we ship UNSIGNED) — skips the app-exe signing path, and
- `CSC_IDENTITY_AUTO_DISCOVERY=false` + a `Repair-WinCodeSign` step in `tasks.ps1` that pre-extracts
  the cached archive excluding the `darwin` folder.

If a fresh machine still trips on it, the clean one-time fix is to **enable Windows Developer Mode**
(Settings → System → For developers) or run the build from an **Administrator** terminal, which grants
the symlink privilege; then re-enable `signAndEditExecutable` if you want the icon embedded in the raw
`GILD.exe` too (the running app + shortcuts already show the GILD icon regardless).

## Roadmap — done

- **Phase 1:** native window over the venv backend + Screen Sage screen capture.
- **Phase 2:** PyInstaller-frozen standalone backend (`./tasks.ps1 freeze`).
- **Phase 3:** electron-builder NSIS installer + app icon + system tray (close-to-tray) + first-run
  Ollama check + dormant `electron-updater` wiring (activates when a publish feed is configured).

Deferred (optional): code-signing (needs a cert), a live update feed, and a custom in-app
screen-source picker for Screen Sage.
