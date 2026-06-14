import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { StateStore } from "../src/state-store.js";

test("slot alerts deduplicate until state changes away from slot-open", async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "tls-watcher-"));
  const stateFile = path.join(tempDir, "state.json");
  const store = new StateStore(stateFile);

  await store.load();
  assert.equal(store.shouldAlertSlot("abc"), true);

  await store.markSlotAlerted("abc");
  assert.equal(store.shouldAlertSlot("abc"), false);

  await store.recordObservation("slot-closed", "closed-1");
  assert.equal(store.shouldAlertSlot("abc"), true);
});

test("challenge alerts deduplicate per fingerprint", async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "tls-watcher-"));
  const stateFile = path.join(tempDir, "state.json");
  const store = new StateStore(stateFile);

  await store.load();
  assert.equal(store.shouldAlertChallenge("challenge-1"), true);
  await store.markChallengeAlerted("challenge-1");
  assert.equal(store.shouldAlertChallenge("challenge-1"), false);
});

test("attempt summary counts attempts by status and resets", async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "tls-watcher-"));
  const stateFile = path.join(tempDir, "state.json");
  const store = new StateStore(stateFile);

  await store.load();
  await store.recordAttemptSummary("slot-closed");
  await store.recordAttemptSummary("slot-open");
  await store.recordAttemptSummary("slot-open-other-month");
  await store.recordAttemptSummary("challenge");

  const summary = store.getAttemptSummary();
  assert.equal(summary.totalAttempts, 4);
  assert.equal(summary.appointmentFoundCount, 1);
  assert.equal(summary.otherMonthFoundCount, 1);
  assert.equal(summary.challengeCount, 1);

  await store.resetAttemptSummary();
  const resetSummary = store.getAttemptSummary();
  assert.equal(resetSummary.totalAttempts, 0);
});

test("hourly summaries persist by hour and can be sent after restart", async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "tls-watcher-"));
  const stateFile = path.join(tempDir, "state.json");
  const store = new StateStore(stateFile);

  await store.load();
  store.ensureHourlySummaryBucket("2026-06-10T14:00");
  store.incrementHourlySummary(store.state.hourlySummaries["2026-06-10T14:00"], "slot-closed");
  await store.save();

  const reloaded = new StateStore(stateFile);
  await reloaded.load();
  // "now" is in a later hour bucket (default timezone is UTC), so the 14:00 bucket is due.
  const due = reloaded.getDueHourlySummaries(new Date("2026-06-10T15:05:00.000Z"));
  assert.equal(due.length, 1);
  assert.equal(due[0].bucketKey, "2026-06-10T14:00");

  await reloaded.markHourlySummarySent("2026-06-10T14:00", "2026-06-10T15:05:00.000Z");
  const afterSend = reloaded.getDueHourlySummaries(new Date("2026-06-10T15:06:00.000Z"));
  assert.equal(afterSend.length, 0);
});

test("unhealthy alert interval gates repeated notifications", async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "tls-watcher-"));
  const stateFile = path.join(tempDir, "state.json");
  const store = new StateStore(stateFile);

  await store.load();
  assert.equal(store.shouldSendUnhealthyAlert(900000, Date.parse("2026-06-10T10:00:00.000Z")), true);

  await store.markUnhealthyAlertSent("2026-06-10T10:00:00.000Z");
  assert.equal(store.shouldSendUnhealthyAlert(900000, Date.parse("2026-06-10T10:10:00.000Z")), false);
  assert.equal(store.shouldSendUnhealthyAlert(900000, Date.parse("2026-06-10T10:16:00.000Z")), true);
});
