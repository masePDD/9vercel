// lightpanda.js — Lightpanda browser engine (experimental).
//
// Lightpanda (https://github.com/lightpanda-io/browser) is a headless
// browser written in Zig: V8 for JavaScript, its own DOM, no rendering or
// layout, and a Chrome DevTools Protocol server Playwright can drive via
// connectOverCDP. It is far lighter than Chromium (~75MB binary, tens of MB
// RAM), which makes it a candidate engine for serverless hosts that ship no
// browser — at the cost of partial Web API coverage: complex SPAs may fail
// where Chromium succeeds.
//
// Opt-in only, so existing hosts keep their current engine order:
//   LIGHTPANDA_CDP_ENDPOINT  use an already-running Lightpanda serve
//   LIGHTPANDA_BIN           path to a lightpanda binary to spawn
//   NINEROUTER_LIGHTPANDA=1  download the nightly binary into
//                            <DATA_DIR>/runtime on first use, then spawn it
// Disabled entirely when NINEROUTER_BROWSER_POOL=off.

import { spawn } from "node:child_process";
import { createServer } from "node:net";
import fs from "node:fs";
import path from "node:path";
import { loadRuntimeDep } from "./lazyRuntime.js";
import { getWritableDataDir } from "../utils/writableDataDir.js";

let shared = null;
let starting = null;
let lastError = null;

/** Last Lightpanda start/connect failure, for surfacing in provider errors. */
export function getLastLightpandaError() {
  return lastError;
}

export function isLightpandaEnabled() {
  const pool = process.env.NINEROUTER_BROWSER_POOL;
  if (pool === "off" || pool === "0" || pool === "false") return false;
  return Boolean(
    process.env.LIGHTPANDA_CDP_ENDPOINT ||
    process.env.LIGHTPANDA_BIN ||
    process.env.NINEROUTER_LIGHTPANDA === "1"
  );
}

function findFreePort() {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const address = srv.address();
      srv.close(() => {
        if (address && typeof address === "object") resolve(address.port);
        else reject(new Error("lightpanda: could not allocate a free port"));
      });
    });
  });
}

function releaseAssetName() {
  const arch = process.arch === "arm64" ? "aarch64" : "x86_64";
  if (process.platform === "linux") return `lightpanda-${arch}-linux`;
  if (process.platform === "darwin") return `lightpanda-${arch}-macos`;
  return null;
}

/** Resolve the binary: env path → PATH → downloaded runtime copy. */
async function lightpandaBinaryPath() {
  if (process.env.LIGHTPANDA_BIN) return process.env.LIGHTPANDA_BIN;
  for (const dir of (process.env.PATH || "").split(":")) {
    const candidate = path.resolve(dir, "lightpanda");
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      return candidate;
    } catch { /* keep looking */ }
  }
  if (process.env.NINEROUTER_LIGHTPANDA !== "1") return null;
  const asset = releaseAssetName();
  if (!asset) return null;
  const runtimeDir = path.join(getWritableDataDir(), "runtime");
  const dest = path.join(runtimeDir, "lightpanda");
  try {
    fs.accessSync(dest, fs.constants.X_OK);
    return dest;
  } catch { /* not downloaded yet */ }
  const url = process.env.LIGHTPANDA_DOWNLOAD_URL ||
    `https://github.com/lightpanda-io/browser/releases/download/nightly/${asset}`;
  const res = await fetch(url, { redirect: "follow" });
  if (!res.ok || !res.body) {
    throw new Error(`lightpanda download failed: HTTP ${res.status}`);
  }
  fs.mkdirSync(runtimeDir, { recursive: true });
  const tmp = `${dest}.tmp-${process.pid}`;
  const file = fs.createWriteStream(tmp, { mode: 0o755 });
  for await (const chunk of res.body) file.write(chunk);
  await new Promise((resolve, reject) => {
    file.end(resolve);
    file.once("error", reject);
  });
  fs.renameSync(tmp, dest);
  fs.chmodSync(dest, 0o755);
  return dest;
}

async function waitForCdpEndpoint(endpoint, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 1500);
      const probe = endpoint.replace(/^ws/, "http").replace(/\/$/, "") + "/json/version";
      const res = await fetch(probe, { signal: controller.signal });
      clearTimeout(timer);
      if (res.ok) return true;
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

/** Ensure the shared Lightpanda server is up; returns {child, endpoint} or null. */
export async function ensureLightpandaServer() {
  if (!isLightpandaEnabled()) return null;
  if (shared) return shared;
  if (starting) return starting;
  starting = (async () => {
    const endpoint = process.env.LIGHTPANDA_CDP_ENDPOINT;
    if (endpoint) {
      shared = { child: null, endpoint };
      return shared;
    }
    let bin;
    try {
      bin = await lightpandaBinaryPath();
    } catch (error) {
      lastError = `binary resolution failed: ${error?.message || error}`;
      console.error("[lightpanda]", lastError);
      return null;
    }
    if (!bin) {
      lastError = "no binary available (download disabled or unsupported platform)";
      console.error("[lightpanda]", lastError);
      return null;
    }
    const port = Number(process.env.LIGHTPANDA_PORT) || (await findFreePort());
    const child = spawn(bin, ["serve", "--host", "127.0.0.1", "--port", String(port)], {
      stdio: ["ignore", "ignore", "pipe"],
    });
    let stderrTail = "";
    child.stderr?.on("data", (chunk) => {
      stderrTail = (stderrTail + chunk.toString()).slice(-500);
    });
    const endpointForServer = `http://127.0.0.1:${port}`;
    let exitInfo = "";
    const died = new Promise((resolve) => {
      child.once("exit", (code, signal) => {
        exitInfo = `exit code=${code} signal=${signal}`;
        resolve(true);
      });
      child.once("error", (error) => {
        exitInfo = `spawn error: ${error.message}`;
        resolve(true);
      });
    });
    const ready = await Promise.race([
      waitForCdpEndpoint(endpointForServer, 30_000),
      died.then(() => false),
    ]);
    if (ready !== true) {
      lastError = `server did not become ready on ${endpointForServer}` +
        (exitInfo ? ` (${exitInfo})` : " (still running, probe timed out)") +
        (stderrTail.trim() ? ` stderr: ${stderrTail.trim().slice(-300)}` : "");
      console.error("[lightpanda]", lastError);
      child.kill("SIGKILL");
      return null;
    }
    shared = { child, endpoint: endpointForServer };
    return shared;
  })();
  try {
    return await starting;
  } finally {
    starting = null;
  }
}

/**
 * Connect Playwright to the shared Lightpanda server. Returns null when
 * Lightpanda is not enabled, not installed, or could not start (callers fall
 * back to their previous engine strategy).
 */
export async function connectLightpandaBrowser() {
  const server = await ensureLightpandaServer();
  if (!server) return null;
  try {
    const { chromium } = await loadRuntimeDep("playwright-core");
    const browser = await chromium.connectOverCDP(server.endpoint);
    return { browser, child: server.child };
  } catch (error) {
    lastError = `connectOverCDP failed: ${error?.message || error}`;
    console.error("[lightpanda]", lastError);
    return null;
  }
}

/** Caution: this terminates the shared `lightpanda serve` process. */
export function killSharedLightpandaServer() {
  if (shared?.child) {
    try { shared.child.kill("SIGKILL"); } catch { /* ignore */ }
  }
  shared = null;
}
