// Minimal, safe bridge. The renderer is a locked-down web context (contextIsolation on,
// nodeIntegration off) that talks to the backend over HTTP — it needs no Node access.
// We only expose a tiny flag so the web app can tell it's running inside the desktop shell.
const { contextBridge } = require("electron");

contextBridge.exposeInMainWorld("gildDesktop", {
  isDesktop: true,
  platform: process.platform,
});
