import fs from "node:fs/promises";
import path from "node:path";
import { ensureDir, ensureParentDir, nowIso, slugify } from "./utils.js";

export class Logger {
  constructor(artifactsDir) {
    this.artifactsDir = artifactsDir;
    this.eventsFile = path.join(artifactsDir, "events.jsonl");
  }

  async init() {
    await ensureDir(this.artifactsDir);
    await ensureParentDir(this.eventsFile);
  }

  log(level, message, extra = {}) {
    const payload = {
      at: nowIso(),
      level,
      message,
      ...extra
    };

    const line = `[${payload.at}] ${level.toUpperCase()} ${message}`;
    const details = Object.keys(extra).length ? ` ${JSON.stringify(extra)}` : "";
    console.log(`${line}${details}`);
    return payload;
  }

  async appendEvent(type, payload) {
    const entry = {
      at: nowIso(),
      type,
      payload
    };

    await fs.appendFile(this.eventsFile, `${JSON.stringify(entry)}\n`, "utf8");
    return entry;
  }

  buildScreenshotPath(label) {
    const timestamp = nowIso().replace(/[:.]/g, "-");
    return path.join(this.artifactsDir, `${timestamp}-${slugify(label)}.png`);
  }
}
