import fs from "node:fs/promises";
import { ensureParentDir } from "./utils.js";

function isProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) {
    return false;
  }

  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
}

export async function acquireProcessLock(filePath) {
  await ensureParentDir(filePath);

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const handle = await fs.open(filePath, "wx");
      await handle.writeFile(`${process.pid}\n`, "utf8");
      return async () => {
        await handle.close().catch(() => {});
        await fs.unlink(filePath).catch((error) => {
          if (error.code !== "ENOENT") {
            throw error;
          }
        });
      };
    } catch (error) {
      if (error.code !== "EEXIST") {
        throw error;
      }

      const existingPid = Number.parseInt(
        await fs.readFile(filePath, "utf8").catch(() => ""),
        10
      );
      if (isProcessAlive(existingPid)) {
        throw new Error(`Watcher is already running with PID ${existingPid}.`);
      }

      await fs.unlink(filePath).catch(() => {});
    }
  }

  throw new Error("Could not acquire watcher process lock.");
}
