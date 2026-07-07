// Launches your REAL Google Chrome with remote debugging enabled, on a dedicated profile,
// so the watcher can attach to it (see TLS_CDP_URL). Crucially this is a *normal* Chrome
// launch — no --no-sandbox, no automation flags — so YOU can pass a Cloudflare / "verify you
// are human" check as a human. Log in + clear the check in this window, then run the watcher.
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig } from "../src/config.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, "..");
const profileDir = path.join(projectRoot, "chrome-profile");

const PORT = Number.parseInt(process.env.CHROME_DEBUG_PORT || "9222", 10);

const CHROME_PATHS = {
  darwin: [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Google Chrome Beta.app/Contents/MacOS/Google Chrome Beta"
  ],
  win32: [
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    `${process.env.LOCALAPPDATA || ""}\\Google\\Chrome\\Application\\chrome.exe`
  ],
  linux: ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium-browser", "/usr/bin/chromium"]
};

const chromeBin = (CHROME_PATHS[process.platform] || []).find((candidate) => candidate && fs.existsSync(candidate));
if (!chromeBin) {
  console.error("Could not find Google Chrome on this computer. Install it from https://google.com/chrome and try again.");
  process.exit(1);
}

const config = loadConfig();
const startUrl =
  config.tls.appointmentUrl && /appointment-booking/.test(config.tls.appointmentUrl)
    ? config.tls.appointmentUrl
    : "https://visas-de.tlscontact.com/";

console.log("\n========================================");
console.log("  Opening your real Chrome (debug port " + PORT + ")");
console.log("========================================\n");
console.log("  1. In THIS Chrome window: log in and clear the 'verify you are human' check.");
console.log("  2. Leave this window open.");
console.log("  3. In another terminal, run:  npm run watch");
console.log("\n  (Close this Chrome window to stop.)\n");

const child = spawn(
  chromeBin,
  [
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${profileDir}`,
    "--no-first-run",
    "--no-default-browser-check",
    startUrl
  ],
  { stdio: "ignore", detached: false }
);

child.on("error", (error) => {
  console.error("Failed to launch Chrome:", error.message);
  process.exit(1);
});
child.on("exit", (code) => process.exit(code ?? 0));
