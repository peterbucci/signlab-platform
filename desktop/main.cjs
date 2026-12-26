const {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  protocol,
  screen,
  session,
  shell,
} = require("electron");
const { readFile } = require("node:fs/promises");
const path = require("node:path");
const { connect, control, monitor } = require("./transport.cjs");
const { createCameraTools } = require("./camera.cjs");

const origin = "signlab://studio/";
const root = path.resolve(__dirname, "../apps/studio/dist");
const security =
  "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";
let win,
  closing = false,
  ready = false,
  busy = false;
protocol.registerSchemesAsPrivileged([
  {
    scheme: "signlab",
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
]);
const profile = path.join(app.getPath("appData"), "SignLab Studio");
require("node:fs").mkdirSync(profile, { recursive: true });
app.setPath("userData", profile);
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", () => {
    if (win?.isMinimized()) win.restore();
    win?.focus();
  });
  app.on("window-all-closed", () => app.quit());
  app
    .whenReady()
    .then(openStudio)
    .catch(() => {
      dialog.showErrorBox(
        "SignLab Studio",
        "Cannot load the local application. Check the installed runtime and production build.",
      );
      app.quit();
    });
}

async function handle(req) {
  try {
    const url = new URL(req.url);
    if (!req.url.startsWith(origin)) return new Response(null, { status: 403 });
    if (url.pathname.startsWith("/monitor/")) return await monitor(req, url);
    const file = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
    if (
      req.method !== "GET" ||
      !/^(index\.html|assets\/[\w.-]+\.(js|css))$/.test(file)
    )
      return new Response(null, { status: 404 });
    return new Response(await readFile(path.join(root, file)), {
      headers: {
        "Content-Type": file.endsWith(".js")
          ? "text/javascript"
          : file.endsWith(".css")
            ? "text/css"
            : "text/html; charset=utf-8",
        "Content-Security-Policy": security,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "no-store",
      },
    });
  } catch {
    return new Response(null, { status: 503 });
  }
}

async function confirm(message, action) {
  const { response } = await dialog.showMessageBox(win, {
    message,
    buttons: ["Cancel", action],
    cancelId: 0,
    defaultId: 0,
  });
  return response === 1;
}
async function start(action) {
  if (busy)
    return { error: "Another setup action is running. Wait for it to finish." };
  busy = true;
  try {
    if (
      action === "install" &&
      !(await confirm(
        "Download and build the local service images? This first installation needs internet, several GB and may take several minutes.",
        "Install",
      ))
    )
      return { error: "Installation cancelled." };
    if (action === "sample") return await control("sample");
    const result = await connect(action);
    ready = !result.error;
    return result;
  } catch {
    return {
      error:
        "Cannot reach the local service manager. Check Docker Desktop and retry.",
    };
  } finally {
    busy = false;
  }
}

async function close(event) {
  if (!ready && !busy) return;
  event.preventDefault();
  if (closing) return;
  closing = true;
  try {
    const { response } = await dialog.showMessageBox(win, {
      message: "Close SignLab Studio?",
      detail:
        "Keeping services running lets jobs continue. Stop only when nobody else is using Studio. Saved experiments and artifacts stay on disk.",
      buttons: ["Keep services running", "Stop services and exit", "Cancel"],
      cancelId: 2,
      defaultId: 0,
    });
    if (response === 2) return;
    if (response === 1) {
      if (busy) throw Error();
      const result = await control("stop");
      if (result.error) {
        dialog.showErrorBox("Studio is still open", result.error);
        return;
      }
    }
    win.destroy();
  } catch {
    dialog.showErrorBox(
      "Studio is still open",
      "Setup is busy or Docker is unavailable. Retry when idle.",
    );
  } finally {
    closing = false;
  }
}

async function openStudio() {
  if (process.versions.electron !== "45.8.2") throw Error();
  const ses = session.fromPartition("persist:studio");
  ses.protocol.handle("signlab", handle);
  ses.setPermissionRequestHandler((_contents, _permission, answer) =>
    answer(false),
  );
  ses.setPermissionCheckHandler(() => false);
  ses.webRequest.onBeforeRequest((details, done) =>
    done({
      cancel:
        !details.url.startsWith(origin) &&
        !details.url.startsWith("blob:signlab://studio/"),
    }),
  );
  win = new BrowserWindow({
    width: 1360,
    height: 900,
    minWidth: 390,
    minHeight: 540,
    backgroundColor: "#f5f7f6",
    webPreferences: {
      session: ses,
      preload: path.join(__dirname, "preload.cjs"),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      devTools: false,
    },
  });
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.webContents.on("will-attach-webview", (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  const camera = createCameraTools((url) => shell.openExternal(url));
  app.once("will-quit", camera.stop);
  for (const action of ["start", "install", "sample", "camera"]) {
    ipcMain.handle(action, (event, mode) => {
      if (
        event.sender !== win.webContents ||
        event.senderFrame !== win.webContents.mainFrame ||
        !event.senderFrame.url.startsWith(origin) ||
        (action === "sample" && !ready)
      )
        throw Error("Denied");
      if (action === "camera") return camera.run(mode);
      return start(action);
    });
  }
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: "Studio",
        submenu: [
          {
            label: "Reconnect to services",
            accelerator: "Ctrl+R",
            click: () => win.reload(),
          },
          {
            label: "Check local dependencies",
            click: async () => {
              const result = await start("start");
              if (result.error) {
                dialog.showErrorBox("Studio", result.error);
                return;
              }
              if (result.assets) {
                dialog.showMessageBox(win, {
                  message:
                    "Services healthy. Worker runtimes and hand and pose detectors verified.",
                });
                return;
              }
              if (
                await confirm(
                  "Video detectors are unavailable. The generated sample works offline without them. Download and verify pinned hand and pose detectors now?",
                  "Install detectors",
                )
              ) {
                const installed = await start("assets");
                if (!installed.assets)
                  dialog.showErrorBox(
                    "Detector setup",
                    installed.error || "Check storage and retry.",
                  );
                else
                  dialog.showMessageBox(win, {
                    message: "Hand and pose detector files verified.",
                  });
              }
            },
          },
          {
            label: "Developer tools",
            submenu: [
              {
                label: "Create sample experiment",
                click: async () => {
                  if (!ready || busy) {
                    dialog.showErrorBox("Studio", "Wait for Studio to connect and finish setup.");
                    return;
                  }
                  if (
                    await confirm(
                      "Create a generated experiment to test the workflow? Save any unfinished edits first. Studio will open the sample; no training starts automatically. Generated scores do not measure sign recognition.",
                      "Create sample",
                    )
                  ) win.webContents.send("create-sample-experiment");
                },
              },
            ],
          },
          { role: "close" },
        ],
      },
      { role: "editMenu" },
      {
        label: "View",
        submenu: [
          { role: "resetZoom" },
          { role: "zoomIn" },
          { role: "zoomOut" },
          {
            label: "Workspace size",
            submenu: [
              [1024, 768],
              [1280, 800],
              [1440, 900],
              [1920, 1080],
            ].map(([width, height]) => ({
              label: width + " × " + height,
              click: () => {
                // Fit the requested workspace into the usable display at Windows' current DPI.
                const resize = () => {
                  const area = screen.getDisplayMatching(
                    win.getBounds(),
                  ).workAreaSize;
                  const [outerWidth, outerHeight] = win.getSize();
                  const [innerWidth, innerHeight] = win.getContentSize();
                  const factor = Math.max(
                    0.5,
                    Math.min(
                      1,
                      (area.width - outerWidth + innerWidth - 20) / width,
                      (area.height - outerHeight + innerHeight - 20) / height,
                    ),
                  );
                  win.setContentSize(
                    Math.round(width * factor),
                    Math.round(height * factor),
                  );
                  win.webContents.setZoomFactor(factor);
                  win.center();
                };
                if (win.isMaximized()) {
                  win.once("unmaximize", resize);
                  win.unmaximize();
                } else resize();
              },
            })),
          },
        ],
      },
    ]),
  );
  win.on("close", close);
  await win.loadURL(origin);
}
