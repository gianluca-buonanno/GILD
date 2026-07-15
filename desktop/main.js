// GILD desktop shell (Electron).
//
// Boots the Python FastAPI backend as a child process on a free loopback port, waits for it to be
// healthy, then loads the FastAPI-served UI in a native window (http://127.0.0.1:<port>, NOT file://,
// so SSE streaming + getDisplayMedia + secure-context APIs keep working exactly as in the browser).
// Wires Electron's screen-capture handler so Screen Sage works; runs in the tray; and (when a
// publish feed is configured) checks for updates.
//
// Backend resolution:
//   packaged  -> the PyInstaller-frozen exe bundled as extraResources (process.resourcesPath)
//   dev       -> backend/dist/gild-backend/gild-backend.exe if frozen, else the repo venv uvicorn

const { app, BrowserWindow, session, desktopCapturer, shell, dialog, Tray, Menu, nativeImage } =
  require("electron");
const { spawn } = require("child_process");
const path = require("path");
const http = require("http");
const net = require("net");
const fs = require("fs");

const isPackaged = app.isPackaged;

const REPO_ROOT = path.resolve(__dirname, "..");
const BACKEND_DIR = path.join(REPO_ROOT, "backend");
const VENV_PY = path.join(BACKEND_DIR, ".venv", "Scripts", "python.exe");
const FROZEN_EXE = isPackaged
  ? path.join(process.resourcesPath, "gild-backend", "gild-backend.exe")
  : path.join(BACKEND_DIR, "dist", "gild-backend", "gild-backend.exe");

const ICON_PNG = path.join(__dirname, "assets", "icon.png");
const TRAY_ICON = path.join(__dirname, "assets", "tray.png");

let backendProc = null;
let backendPort = 0;
let mainWindow = null;
let splash = null;
let tray = null;
let shuttingDown = false;
let isQuitting = false;

/** Ask the OS for a free loopback port so we never collide with a dev server on :8000. */
function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

/** How to launch the backend. Packaged builds always use the frozen sidecar. In dev we PREFER the
 *  live repo venv (so `./tasks.ps1 desktop` reflects your latest backend edits on each relaunch) and
 *  only fall back to a frozen build in backend/dist if the venv isn't set up. Both serve the same
 *  app on the given loopback port. */
function backendCommand(port) {
  const useFrozen = isPackaged || !fs.existsSync(VENV_PY);
  if (useFrozen && fs.existsSync(FROZEN_EXE)) {
    return {
      cmd: FROZEN_EXE,
      args: ["--host", "127.0.0.1", "--port", String(port)],
      cwd: path.dirname(FROZEN_EXE),
    };
  }
  return {
    cmd: VENV_PY,
    args: ["-m", "uvicorn", "gild.main:app", "--host", "127.0.0.1", "--port", String(port)],
    cwd: BACKEND_DIR,
  };
}

function startBackend(port) {
  const { cmd, args, cwd } = backendCommand(port);
  const proc = spawn(cmd, args, {
    cwd,
    env: { ...process.env, PYTHONUTF8: "1", PYTHONIOENCODING: "utf-8" },
    windowsHide: true,
  });
  proc.stdout.on("data", (d) => process.stdout.write(`[backend] ${d}`));
  proc.stderr.on("data", (d) => process.stderr.write(`[backend] ${d}`));
  proc.on("exit", (code) => {
    console.log(`[backend] process exited with code ${code}`);
    if (!shuttingDown && code !== 0 && code !== null) {
      dialog.showErrorBox("GILD backend stopped", `The local engine exited unexpectedly (code ${code}).`);
      app.quit();
    }
  });
  return proc;
}

/** Poll the kernel health endpoint until the backend is ready to serve the UI. */
function waitForHealth(port, timeoutMs = 60000) {
  const url = `http://127.0.0.1:${port}/api/kernel/health`;
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const attempt = () => {
      const req = http.get(url, (res) => {
        res.resume();
        if (res.statusCode === 200) resolve();
        else retry();
      });
      req.on("error", retry);
      req.setTimeout(2500, () => req.destroy());
    };
    const retry = () => {
      if (Date.now() > deadline) reject(new Error("Backend did not become healthy in time."));
      else setTimeout(attempt, 300);
    };
    attempt();
  });
}

function createSplash() {
  splash = new BrowserWindow({
    width: 440,
    height: 280,
    frame: false,
    resizable: false,
    center: true,
    backgroundColor: "#0b0f14",
    show: true,
    icon: ICON_PNG,
  });
  splash.loadFile(path.join(__dirname, "splash.html"));
}

function createMainWindow(port) {
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 900,
    minWidth: 900,
    minHeight: 600,
    show: false,
    backgroundColor: "#0b0f14",
    title: "GILD",
    icon: ICON_PNG,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mainWindow.loadURL(`http://127.0.0.1:${port}`);

  const reveal = () => {
    if (!mainWindow || mainWindow.isVisible()) return;
    if (splash) {
      splash.close();
      splash = null;
    }
    mainWindow.center(); // ensure it's on the primary display, not off-screen / a stale monitor
    mainWindow.show();
    mainWindow.focus();
    mainWindow.moveTop();
    checkOllama();
  };
  mainWindow.once("ready-to-show", reveal);
  // Fallback: never leave an invisible window if ready-to-show is slow or misses.
  setTimeout(reveal, 10000);
  mainWindow.webContents.on("did-fail-load", (_e, code, desc) =>
    console.error(`[window] did-fail-load ${code} ${desc}`),
  );

  // Open external (non-loopback) links in the OS browser; keep app navigation in-window.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith(`http://127.0.0.1:${port}`)) return { action: "allow" };
    shell.openExternal(url);
    return { action: "deny" };
  });

  // Close = minimize to tray (the local engine keeps running for instant reopen). Quit from the
  // tray menu (or the app menu) actually exits and stops the backend.
  mainWindow.on("close", (e) => {
    if (!isQuitting) {
      e.preventDefault();
      mainWindow.hide();
    }
  });

  mainWindow.on("closed", () => {
    mainWindow = null;
  });
}

function showWindow() {
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function createTray() {
  try {
    const img = nativeImage.createFromPath(TRAY_ICON);
    tray = new Tray(img.isEmpty() ? nativeImage.createFromPath(ICON_PNG) : img);
  } catch (_) {
    return; // tray is a nicety; never let it block startup
  }
  tray.setToolTip("GILD — local AI workspace");
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: "Show GILD", click: showWindow },
      { type: "separator" },
      {
        label: "Quit GILD",
        click: () => {
          isQuitting = true;
          app.quit();
        },
      },
    ]),
  );
  tray.on("click", showWindow);
  tray.on("double-click", showWindow);
}

/** One-shot nudge if Ollama (a separate install) isn't running — it powers Chat/Agent/Screen Sage. */
async function checkOllama() {
  const up = await new Promise((resolve) => {
    const req = http.get("http://127.0.0.1:11434/api/tags", (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on("error", () => resolve(false));
    req.setTimeout(1500, () => {
      req.destroy();
      resolve(false);
    });
  });
  if (up || !mainWindow) return;
  const r = await dialog.showMessageBox(mainWindow, {
    type: "info",
    title: "Ollama not detected",
    message: "GILD runs local AI models through Ollama, which doesn't appear to be running.",
    detail:
      "Install Ollama (or start it if it's already installed), then reopen GILD. Chat, Agent, and " +
      "Screen Sage need it; the rest of the app works without it.",
    buttons: ["Get Ollama", "Continue anyway"],
    defaultId: 0,
    cancelId: 1,
    icon: ICON_PNG,
  });
  if (r.response === 0) shell.openExternal("https://ollama.com/download");
}

/** Dormant until a publish feed is configured (an app-update.yml is baked into resources). */
function maybeAutoUpdate() {
  if (!isPackaged) return;
  if (!fs.existsSync(path.join(process.resourcesPath, "app-update.yml"))) return;
  try {
    const { autoUpdater } = require("electron-updater");
    autoUpdater.on("error", () => {});
    autoUpdater.checkForUpdatesAndNotify();
  } catch (_) {
    /* updater is optional */
  }
}

/** Grant screen capture so Screen Sage's navigator.mediaDevices.getDisplayMedia() works. */
function wireScreenCapture() {
  session.defaultSession.setDisplayMediaRequestHandler(
    (request, callback) => {
      desktopCapturer
        .getSources({ types: ["screen", "window"] })
        .then((sources) => callback(sources.length ? { video: sources[0] } : {}))
        .catch(() => callback({}));
    },
    { useSystemPicker: true },
  );
}

function killBackend() {
  if (backendProc && backendProc.pid && !backendProc.killed) {
    try {
      spawn("taskkill", ["/pid", String(backendProc.pid), "/T", "/F"]); // kill the tree on Windows
    } catch (_) {
      try {
        backendProc.kill();
      } catch (_) {}
    }
  }
  backendProc = null;
}

async function boot() {
  wireScreenCapture();
  createTray();
  createSplash();

  if (!fs.existsSync(FROZEN_EXE) && !fs.existsSync(VENV_PY)) {
    dialog.showErrorBox(
      "GILD isn't set up yet",
      "Couldn't find a backend to launch.\n\nBuild the standalone backend with  ./tasks.ps1 freeze  " +
        "(or set up the dev env with  ./tasks.ps1 setup  and  ./tasks.ps1 build ), then relaunch.",
    );
    app.quit();
    return;
  }

  try {
    backendPort = await getFreePort();
    backendProc = startBackend(backendPort);
    await waitForHealth(backendPort);
    createMainWindow(backendPort);
    maybeAutoUpdate();
  } catch (e) {
    dialog.showErrorBox("GILD failed to start", String((e && e.message) || e));
    killBackend();
    app.quit();
  }
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", showWindow);

  app.whenReady().then(boot);

  app.on("activate", showWindow);

  app.on("window-all-closed", () => {
    // Windows are hidden to the tray, not closed, unless we're actually quitting.
    if (isQuitting) app.quit();
  });
  app.on("before-quit", () => {
    isQuitting = true;
    shuttingDown = true;
    killBackend();
  });
  process.on("exit", killBackend);
}
