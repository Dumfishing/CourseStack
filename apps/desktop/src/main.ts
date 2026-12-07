import { app, BrowserWindow } from "electron";
import { spawn, type ChildProcess } from "node:child_process";
import net from "node:net";
import path from "node:path";

let apiProcess: ChildProcess | null = null;

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

async function waitForApi(port: number, timeoutMs = 20000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/health`);
      if (res.ok) return true;
    } catch {
      // 还没起来，继续等
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  return false;
}

async function startApi(): Promise<number> {
  const port = await getFreePort();

  const entry = app.isPackaged
    ? path.join(process.resourcesPath, "api", "index.js")
    : path.join(__dirname, "..", "..", "api", "dist", "index.js");

  // 数据目录：打包后放用户目录（%APPDATA%），重装/换目录都不丢
  const dataDir = app.getPath("userData");

  apiProcess = spawn(process.execPath, [entry], {
    cwd: path.dirname(entry),
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: "1",
      PORT: String(port),
      XUEQI_DATA_DIR: dataDir,
    },
    stdio: "inherit",
  });

  apiProcess.on("exit", (code) => console.log("[api] 退出，code =", code));

  const ok = await waitForApi(port);
  if (!ok) throw new Error("后端启动超时（看上面 [api] 的输出）");
  return port;
}

async function createWindow() {
  const port = await startApi();

  const win = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 1100,
    minHeight: 700,
    title: "有谱",
    webPreferences: { contextIsolation: true, nodeIntegration: false },
  });

  win.loadURL(`http://127.0.0.1:${port}`);

  if (!app.isPackaged) {
    win.webContents.openDevTools({ mode: "detach" });
  }
}

app.whenReady().then(createWindow);

app.on("window-all-closed", () => {
  app.quit();
});

app.on("before-quit", () => {
  apiProcess?.kill();
});
