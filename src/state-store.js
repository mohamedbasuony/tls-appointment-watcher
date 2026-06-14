import fs from "node:fs/promises";
import { ensureParentDir, getCairoHourKey, nowIso } from "./utils.js";

const defaultState = {
  lastObservedStatus: null,
  lastObservedFingerprint: null,
  lastAlertedSlotFingerprint: null,
  lastChallengeFingerprint: null,
  lastSessionFingerprint: null,
  lastTelegramUpdateId: null,
  lastUnhealthyAlertAt: null,
  hourlySummaries: {},
  updatedAt: null
};

export class StateStore {
  constructor(filePath) {
    this.filePath = filePath;
    this.state = structuredClone(defaultState);
  }

  async load() {
    try {
      const raw = await fs.readFile(this.filePath, "utf8");
      this.state = { ...defaultState, ...JSON.parse(raw) };
      for (const summary of Object.values(this.state.hourlySummaries || {})) {
        summary.appointmentFoundCount ??= summary.augustFoundCount ?? 0;
      }
    } catch (error) {
      if (error.code !== "ENOENT") {
        throw error;
      }
      await this.save();
    }
  }

  async save() {
    await ensureParentDir(this.filePath);
    this.state.updatedAt = nowIso();
    await fs.writeFile(this.filePath, JSON.stringify(this.state, null, 2), "utf8");
  }

  shouldAlertSlot(fingerprint) {
    return this.state.lastAlertedSlotFingerprint !== fingerprint;
  }

  shouldAlertChallenge(fingerprint) {
    return this.state.lastChallengeFingerprint !== fingerprint;
  }

  shouldAlertSession(fingerprint) {
    return this.state.lastSessionFingerprint !== fingerprint;
  }

  async recordObservation(status, fingerprint) {
    this.state.lastObservedStatus = status;
    this.state.lastObservedFingerprint = fingerprint;

    if (status !== "slot-open") {
      this.state.lastAlertedSlotFingerprint = null;
    }

    if (status !== "challenge") {
      this.state.lastChallengeFingerprint = null;
    }

    if (status !== "session-expired") {
      this.state.lastSessionFingerprint = null;
    }

    await this.save();
  }

  async markSlotAlerted(fingerprint) {
    this.state.lastAlertedSlotFingerprint = fingerprint;
    await this.save();
  }

  async markChallengeAlerted(fingerprint) {
    this.state.lastChallengeFingerprint = fingerprint;
    await this.save();
  }

  async markSessionAlerted(fingerprint) {
    this.state.lastSessionFingerprint = fingerprint;
    await this.save();
  }

  getLastTelegramUpdateId() {
    return this.state.lastTelegramUpdateId;
  }

  async setLastTelegramUpdateId(updateId) {
    this.state.lastTelegramUpdateId = updateId;
    await this.save();
  }

  shouldSendUnhealthyAlert(intervalMs, now = Date.now()) {
    if (!this.state.lastUnhealthyAlertAt) {
      return true;
    }

    return now - Date.parse(this.state.lastUnhealthyAlertAt) >= intervalMs;
  }

  async markUnhealthyAlertSent(at = nowIso()) {
    this.state.lastUnhealthyAlertAt = at;
    await this.save();
  }

  async recordAttemptSummary(status) {
    const bucketKey = getCairoHourKey();
    this.ensureHourlySummaryBucket(bucketKey);
    this.incrementHourlySummary(this.state.hourlySummaries[bucketKey], status);
    await this.save();
  }

  ensureHourlySummaryBucket(bucketKey) {
    if (!this.state.hourlySummaries[bucketKey]) {
      this.state.hourlySummaries[bucketKey] = {
        bucketKey,
        startedAt: nowIso(),
        totalAttempts: 0,
        appointmentFoundCount: 0,
        otherMonthFoundCount: 0,
        challengeCount: 0,
        sessionExpiredCount: 0,
        lastStatus: null,
        sentAt: null
      };
    }
  }

  incrementHourlySummary(summary, status) {
    summary.totalAttempts += 1;
    summary.lastStatus = status;

    if (status === "slot-open") {
      summary.appointmentFoundCount = (summary.appointmentFoundCount ?? 0) + 1;
    }

    if (status === "slot-open-other-month") {
      summary.otherMonthFoundCount += 1;
    }

    if (status === "challenge") {
      summary.challengeCount += 1;
    }

    if (status === "session-expired") {
      summary.sessionExpiredCount += 1;
    }
  }

  getAttemptSummary(date = new Date()) {
    const bucketKey = getCairoHourKey(date);
    this.ensureHourlySummaryBucket(bucketKey);
    return this.state.hourlySummaries[bucketKey];
  }

  getDueHourlySummaries(date = new Date()) {
    const currentBucketKey = getCairoHourKey(date);
    return Object.values(this.state.hourlySummaries)
      .filter((summary) => summary.bucketKey < currentBucketKey && !summary.sentAt)
      .sort((left, right) => left.bucketKey.localeCompare(right.bucketKey));
  }

  async markHourlySummarySent(bucketKey, sentAt = nowIso()) {
    this.ensureHourlySummaryBucket(bucketKey);
    this.state.hourlySummaries[bucketKey].sentAt = sentAt;
    await this.save();
  }

  async resetAttemptSummary() {
    const bucketKey = getCairoHourKey();
    this.state.hourlySummaries[bucketKey] = {
      bucketKey,
      startedAt: nowIso(),
      totalAttempts: 0,
      appointmentFoundCount: 0,
      otherMonthFoundCount: 0,
      challengeCount: 0,
      sessionExpiredCount: 0,
      lastStatus: this.state.lastObservedStatus,
      sentAt: null
    };
    await this.save();
  }
}
