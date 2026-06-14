import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { acquireProcessLock } from "../src/process-lock.js";

test("process lock rejects a second live watcher", async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "tls-lock-"));
  const lockFile = path.join(tempDir, "watcher.lock");
  const release = await acquireProcessLock(lockFile);

  await assert.rejects(
    acquireProcessLock(lockFile),
    /already running/
  );

  await release();
});

test("process lock replaces a stale pid file", async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "tls-lock-"));
  const lockFile = path.join(tempDir, "watcher.lock");
  await fs.writeFile(lockFile, "99999999\n", "utf8");

  const release = await acquireProcessLock(lockFile);
  const storedPid = Number.parseInt(await fs.readFile(lockFile, "utf8"), 10);
  assert.equal(storedPid, process.pid);

  await release();
});
