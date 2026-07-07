import {
  closeStrayBlankPages,
  getOrCreatePage,
  guardPrimaryPage,
  launchPersistentTlsBrowser
} from "./browser.js";
import { classifyBookingConfirmation, pickBestSlotCandidate } from "./booking.js";
import { revealMonth, scanEmbeddedAvailability } from "./availability.js";
import { analyzePage } from "./detector.js";
import { checkTelegramStopSignal, sendAlert } from "./notifications/index.js";
import { fingerprint, getCairoHourKey, msUntilNextCairoHour, normalizeWhitespace, sleep } from "./utils.js";

function targetMonthLabel(config) {
  const month = config.tls.targetMonthTextPatterns[0] || "august";
  return month.charAt(0).toUpperCase() + month.slice(1);
}

function monitoringScopeLabel(config) {
  return config.tls.monitorAllMonths ? "all enabled months" : targetMonthLabel(config);
}

async function navigateToTargetMonth(page, config, logger) {
  const targetMonth = targetMonthLabel(config);
  const bodyText = normalizeWhitespace(await page.locator("body").innerText().catch(() => ""));

  if (!bodyText.toLowerCase().includes("book your appointment")) {
    return { attempted: false, targetMonth, reason: "not-appointment-page" };
  }

  if (bodyText.toLowerCase().includes(targetMonth.toLowerCase())) {
    const monthButton = page.getByRole("button", { name: `${targetMonth} 2026`, exact: true });
    const buttonCount = await monthButton.count().catch(() => 0);
    if (buttonCount === 1) {
      await monthButton.click({ timeoutMs: config.tls.timeoutMs }).catch(() => monthButton.click({ timeout: config.tls.timeoutMs }));
      await page.waitForTimeout(1500);
      return { attempted: true, targetMonth, reason: "clicked-target-month" };
    }
    return { attempted: false, targetMonth, reason: "target-month-already-visible" };
  }

  const visibleMonthButtons = [
    `${targetMonth} 2026`,
    "July 2026",
    "June 2026",
    "May 2026"
  ];

  for (const label of visibleMonthButtons) {
    const locator = page.getByRole("button", { name: label, exact: true });
    const count = await locator.count().catch(() => 0);
    if (count === 1) {
      await locator.click({ timeoutMs: config.tls.timeoutMs }).catch(() => locator.click({ timeout: config.tls.timeoutMs }));
      await page.waitForTimeout(2000);
      const updatedText = normalizeWhitespace(await page.locator("body").innerText().catch(() => ""));
      if (updatedText.toLowerCase().includes(targetMonth.toLowerCase())) {
        const targetLocator = page.getByRole("button", { name: `${targetMonth} 2026`, exact: true });
        const targetCount = await targetLocator.count().catch(() => 0);
        if (targetCount === 1) {
          await targetLocator.click({ timeoutMs: config.tls.timeoutMs }).catch(() => targetLocator.click({ timeout: config.tls.timeoutMs }));
          await page.waitForTimeout(1500);
        }
        return { attempted: true, targetMonth, reason: `shifted-via-${label}` };
      }
    }
  }

  return { attempted: false, targetMonth, reason: "target-month-not-reached" };
}

async function selectedMonthLabel(page) {
  const selected = page.locator('[data-testid="btn-current-month-available"]');
  if (await selected.count().catch(() => 0)) {
    return normalizeWhitespace(await selected.first().innerText().catch(() => ""));
  }

  const fallback = page.locator('[class*="month-selector"][class*="selected"]');
  if (await fallback.count().catch(() => 0)) {
    return normalizeWhitespace(await fallback.first().innerText().catch(() => ""));
  }

  return "";
}

function allMonthsDetectionConfig(config) {
  return {
    ...config.tls,
    targetMonthTextPatterns: [],
    targetMonthSelectors: []
  };
}

export async function scanAllEnabledMonths(page, config, analyze = analyzePage) {
  const scannedMonths = [];
  const observations = [];
  const detectionConfig = allMonthsDetectionConfig(config);

  for (let step = 0; step < config.tls.maxMonthScanSteps; step += 1) {
    const month = await selectedMonthLabel(page);
    if (!month || scannedMonths.includes(month)) {
      break;
    }

    scannedMonths.push(month);
    const observation = await analyze(page, detectionConfig);
    const result = {
      ...observation,
      monitoredMonth: month,
      monitoredMonths: [...scannedMonths],
      fingerprint: fingerprint(`${observation.fingerprint}|${month}`)
    };
    observations.push(result);

    if (["slot-open", "challenge", "session-expired", "payment"].includes(result.status)) {
      return {
        result,
        navigation: {
          attempted: scannedMonths.length > 1,
          targetMonth: "all enabled months",
          scannedMonths,
          reason: result.status === "slot-open"
            ? "slot-found-during-month-scan"
            : `month-scan-stopped-${result.status}`
        }
      };
    }

    const nextMonth = page.locator('button[data-testid="btn-next-month-available"]');
    const nextCount = await nextMonth.count().catch(() => 0);
    if (nextCount !== 1 || !await nextMonth.isEnabled().catch(() => false)) {
      break;
    }

    await nextMonth.click({ timeout: config.tls.timeoutMs });
    await page.waitForTimeout(800);
  }

  const lastObservation = observations.at(-1) || await analyze(page, detectionConfig);
  const statuses = observations.map((observation) => observation.status);
  const status = statuses.length > 0 && statuses.every((value) => value === "slot-closed")
    ? "slot-closed"
    : lastObservation.status;

  return {
    result: {
      ...lastObservation,
      status,
      monitoredMonth: lastObservation.monitoredMonth || null,
      monitoredMonths: scannedMonths,
      matchedText: status === "slot-closed"
        ? `No slots in enabled months: ${scannedMonths.join(", ")}`
        : lastObservation.matchedText,
      fingerprint: fingerprint(
        JSON.stringify(observations.map(({ monitoredMonth, status: observedStatus, fingerprint: observedFingerprint }) => ({
          monitoredMonth,
          status: observedStatus,
          fingerprint: observedFingerprint
        })))
      )
    },
    navigation: {
      attempted: scannedMonths.length > 1,
      targetMonth: "all enabled months",
      scannedMonths,
      reason: scannedMonths.length > 0
        ? "scanned-all-enabled-months"
        : "month-controls-not-found"
    }
  };
}

function buildSummaryMessage(summary, config) {
  const scope = monitoringScopeLabel(config);
  const [date, hour] = summary.bucketKey.split("T");
  const found = summary.appointmentFoundCount ?? summary.augustFoundCount ?? 0;
  const nextHour = String((Number.parseInt(hour.slice(0, 2), 10) + 1) % 24).padStart(2, "0");
  return [
    `📊 Hourly summary — watching ${scope}`,
    `🕐 ${date} ${hour}:00–${nextHour}:00`,
    `Checks: ${summary.totalAttempts} · Slots found: ${found}`,
    summary.challengeCount ? `Login prompts: ${summary.challengeCount}` : null,
    `Status: ${summary.lastStatus || "unknown"}`
  ].filter(Boolean).join("\n");
}

async function sendDueHourlySummaries(config, logger, stateStore) {
  const dueSummaries = stateStore.getDueHourlySummaries(new Date());
  for (const summary of dueSummaries) {
    logger.log("info", "Sending due hourly summary", {
      bucketKey: summary.bucketKey,
      totalAttempts: summary.totalAttempts
    });
    await sendAlert(config, buildSummaryMessage(summary, config));
    await stateStore.markHourlySummarySent(summary.bucketKey);
  }
}

async function runHourlySummaryLoop(config, logger, stateStore, stopSignal) {
  await sendDueHourlySummaries(config, logger, stateStore);

  while (!stopSignal.stopped) {
    const delay = msUntilNextCairoHour(new Date());
    await sleep(delay);
    if (stopSignal.stopped) {
      break;
    }
    await sendDueHourlySummaries(config, logger, stateStore);
  }
}

function buildUnhealthyMessage(result, monthNavigation, config) {
  const lines = [
    config.alerts.unhealthyMessage,
    `Status: ${result.status}`,
    `URL: ${result.url}`
  ];

  if (monthNavigation?.reason) {
    lines.push(`Navigation state: ${monthNavigation.reason}`);
  }

  return lines.join("\n");
}

async function spamFoundAlert(config, logger, stateStore, detail = "") {
  const spamMessage = detail
    ? `${config.alerts.foundSpamMessage}\n${detail}`
    : config.alerts.foundSpamMessage;

  logger.log("warn", "Appointment detected; entering urgent alert loop", {
    intervalMs: config.alerts.foundSpamIntervalMs,
    provider: config.alerts.provider,
    detail
  });

    if (config.alerts.provider === "telegram") {
      const signalRecipients = Array.from(
        new Set(
          [config.alerts.telegram.chatId, ...(config.alerts.telegram.chatIds || [])]
            .map((value) => String(value || "").trim())
            .filter(Boolean)
        )
      );
      let maxUpdateId = stateStore.getLastTelegramUpdateId();
      for (const recipientChatId of signalRecipients) {
        const initialSignal = await checkTelegramStopSignal(
          config,
          recipientChatId,
          maxUpdateId
        );
        if (initialSignal.maxUpdateId != null) {
          maxUpdateId = initialSignal.maxUpdateId;
        }
      }
      if (maxUpdateId != null) {
        await stateStore.setLastTelegramUpdateId(maxUpdateId);
      }
    }

  while (true) {
    await sendAlert(config, spamMessage);

    if (config.alerts.provider === "telegram") {
      const signalRecipients = Array.from(
        new Set(
          [config.alerts.telegram.chatId, ...(config.alerts.telegram.chatIds || [])]
            .map((value) => String(value || "").trim())
            .filter(Boolean)
        )
      );
      let stopRequested = false;
      let maxUpdateId = stateStore.getLastTelegramUpdateId();
      for (const recipientChatId of signalRecipients) {
        const signal = await checkTelegramStopSignal(
          config,
          recipientChatId,
          maxUpdateId
        );
        if (signal.maxUpdateId != null) {
          maxUpdateId = signal.maxUpdateId;
        }
        if (signal.stopRequested) {
          stopRequested = true;
        }
      }
      if (maxUpdateId != null) {
        await stateStore.setLastTelegramUpdateId(maxUpdateId);
      }
      if (stopRequested) {
        logger.log("warn", "Urgent alert loop stopped by Telegram command", {
          chatIds: signalRecipients
        });
        break;
      }
    }

    await sleep(config.alerts.foundSpamIntervalMs);
  }
}

async function attemptCredentialLogin(page, config, logger) {
  if (!config.tls.email || !config.tls.password) {
    return { attempted: false, reason: "missing-credentials" };
  }

  await page.goto(config.tls.loginUrl, {
    waitUntil: "domcontentloaded",
    timeout: config.tls.timeoutMs
  });
  await page.waitForTimeout(1000);

  const emailField = page.locator('input[type="email"], input[name="username"], input[name="email"]');
  const passwordField = page.locator('input[type="password"]');
  const loginButton = page.locator('button[type="submit"], button:has-text("Login")');

  const emailCount = await emailField.count().catch(() => 0);
  const passwordCount = await passwordField.count().catch(() => 0);
  const loginCount = await loginButton.count().catch(() => 0);

  if (emailCount !== 1 || passwordCount !== 1 || loginCount < 1) {
    return {
      attempted: false,
      reason: "login-form-not-usable",
      emailCount,
      passwordCount,
      loginCount
    };
  }

  logger.log("info", "Attempting credentialed login");
  await emailField.fill(config.tls.email, { timeout: config.tls.timeoutMs }).catch(() => emailField.fill(config.tls.email, { timeoutMs: config.tls.timeoutMs }));
  await passwordField.fill(config.tls.password, { timeout: config.tls.timeoutMs }).catch(() => passwordField.fill(config.tls.password, { timeoutMs: config.tls.timeoutMs }));
  await loginButton.click({ timeout: config.tls.timeoutMs }).catch(() => loginButton.click({ timeoutMs: config.tls.timeoutMs }));
  await page.waitForLoadState("domcontentloaded").catch(() => {});
  await page.waitForTimeout(3000);

  return {
    attempted: true,
    reason: "submitted",
    resultingUrl: page.url()
  };
}

function isAppointmentPage(result, config) {
  let currentPath = "";

  try {
    currentPath = new URL(result.url).pathname;
  } catch {
    return false;
  }

  const expectedPath = new URL(config.tls.appointmentUrl).pathname;
  return (
    currentPath === expectedPath ||
    result.pageText.toLowerCase().includes("book your appointment")
  );
}

function isLoginUrl(url) {
  try {
    const parsed = new URL(url);
    return (
      parsed.pathname.includes("/login") ||
      parsed.pathname.includes("/protocol/openid-connect/auth") ||
      parsed.hostname.startsWith("auth.")
    );
  } catch {
    return false;
  }
}

async function ensureAuthenticatedPage(page, config, logger) {
  let lastResult = null;
  const maximumAttempts = Math.max(1, config.tls.maxNavigationAttempts);

  for (let attempt = 0; attempt < maximumAttempts; attempt += 1) {
    await page.goto(config.tls.appointmentUrl, {
      waitUntil: "domcontentloaded",
      timeout: config.tls.timeoutMs
    });
    await page.waitForTimeout(3000);

    lastResult = await analyzePage(page, config.tls);
    if (lastResult.status === "challenge" || lastResult.status === "payment") {
      return lastResult;
    }

    if (isAppointmentPage(lastResult, config)) {
      return lastResult;
    }

    // Only run the credentialed login when we are genuinely on a login page. A transient
    // redirect to home happens even with a VALID session; submitting credentials there
    // trips the login CAPTCHA and blinds the watcher — so just retry the navigation.
    const onLoginPage =
      isLoginUrl(lastResult.url) ||
      (await page.locator('input[type="password"]').count().catch(() => 0)) > 0;

    if (!onLoginPage) {
      logger.log("warn", "Booking page redirected (not a login page); retrying navigation", {
        attempt: attempt + 1,
        url: lastResult.url,
        status: lastResult.status
      });
      await page.waitForTimeout(1500);
      continue;
    }

    // Genuinely logged out (on a login page). By default we do NOT auto-submit
    // credentials — that fights the user's manual login and trips the login CAPTCHA. Pause
    // and let the user log in (the polling loop's manual-login wait handles this).
    if (!config.tls.autoLogin) {
      logger.log("warn", "Logged out; pausing for manual login (auto-login disabled)", {
        url: lastResult.url
      });
      return { ...lastResult, status: "session-expired" };
    }

    logger.log("warn", "On login page; attempting credentialed login", {
      attempt: attempt + 1,
      url: lastResult.url,
      status: lastResult.status
    });

    const loginAttempt = await attemptCredentialLogin(page, config, logger);
    await logger.appendEvent("login-attempt", loginAttempt);
    if (!loginAttempt.attempted) {
      return {
        ...lastResult,
        status: "session-expired"
      };
    }

    if (isLoginUrl(loginAttempt.resultingUrl)) {
      const loginResult = await analyzePage(page, config.tls);
      logger.log("warn", "TLS did not accept the credentialed login", {
        resultingUrl: loginAttempt.resultingUrl
      });
      return loginResult;
    }

    await page.goto(config.tls.appointmentUrl, {
      waitUntil: "domcontentloaded",
      timeout: config.tls.timeoutMs
    });
    await page.waitForTimeout(3000);
    lastResult = await analyzePage(page, config.tls);
    if (lastResult.status === "challenge" || lastResult.status === "payment") {
      return lastResult;
    }

    if (isAppointmentPage(lastResult, config)) {
      logger.log("info", "TLS login recovery succeeded", {
        url: lastResult.url
      });
      return lastResult;
    }

    await sleep(config.tls.loginRetryBackoffMs);
  }

  return {
    ...lastResult,
    status: "session-expired"
  };
}

async function captureScreenshot(page, logger, label) {
  const screenshotPath = logger.buildScreenshotPath(label);
  await page.screenshot({ path: screenshotPath, fullPage: true });
  return screenshotPath;
}

function shouldCaptureNetworkResponse(response) {
  const request = response.request();
  const resourceType = request.resourceType();
  const url = response.url();
  let hostname = "";

  try {
    hostname = new URL(url).hostname;
  } catch {
    return false;
  }

  return (
    hostname.endsWith("tlscontact.com") &&
    (
      ["document", "fetch", "xhr"].includes(resourceType) ||
      /appointment|availability|booking|slot|calendar/i.test(url)
    )
  );
}

function redactNetworkPayload(value) {
  return String(value || "")
    .replace(
      /("(?:access_?token|refresh_?token|authorization|password|email)"\s*:\s*")[^"]*"/gi,
      "$1[REDACTED]\""
    )
    .slice(0, 8000);
}

function extractAppointmentSignals(value) {
  const text = String(value || "");
  const terms = [
    "availableAppointments",
    "currentDate",
    "initialSlot",
    "maxDate",
    "appointmentProcess"
  ];

  return terms.flatMap((term) => {
    const signals = [];
    let startIndex = 0;

    while (signals.length < 3) {
      const index = text.indexOf(term, startIndex);
      if (index < 0) {
        break;
      }

      signals.push(
        redactNetworkPayload(
          text.slice(Math.max(0, index - 120), Math.min(text.length, index + 2500))
        )
      );
      startIndex = index + term.length;
    }

    return signals.map((snippet) => ({ term, snippet }));
  });
}

function attachNetworkDiagnostics(page, config, logger) {
  if (!config.tls.networkDiagnostics) {
    return;
  }

  page.on("response", async (response) => {
    if (!shouldCaptureNetworkResponse(response)) {
      return;
    }

    const request = response.request();
    const contentType = response.headers()["content-type"] || "";
    let responseBody = "";

    if (/json|text|javascript|rsc/i.test(contentType)) {
      responseBody = await response.text().catch(() => "");
    }

    await logger.appendEvent("network-response", {
      method: request.method(),
      resourceType: request.resourceType(),
      status: response.status(),
      url: response.url(),
      contentType,
      requestBody: redactNetworkPayload(request.postData()),
      responseBody: redactNetworkPayload(responseBody),
      appointmentSignals: extractAppointmentSignals(responseBody)
    });
  });
}

async function locatorCount(locator) {
  return locator.count().catch(() => 0);
}

async function isLocatorActionable(locator) {
  if (!(await locatorCount(locator))) {
    return false;
  }

  const candidate = typeof locator.first === "function" ? locator.first() : locator;

  if (typeof candidate.isVisible === "function") {
    const visible = await candidate.isVisible().catch(() => false);
    if (!visible) {
      return false;
    }
  }

  if (typeof candidate.isEnabled === "function") {
    return candidate.isEnabled().catch(() => false);
  }

  return true;
}

async function clickLocator(locator, timeoutMs) {
  const candidate = typeof locator.first === "function" ? locator.first() : locator;
  try {
    await candidate.click({ timeout: timeoutMs });
  } catch (primaryError) {
    await candidate.click({ timeoutMs });
  }
}

async function markSlotCandidates(page) {
  return page.evaluate(() => {
    const textOf = (element) =>
      String(element.innerText || element.textContent || "")
        .replace(/\s+/g, " ")
        .trim();
    const isVisible = (element) => {
      const style = window.getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      return style.display !== "none" &&
        style.visibility !== "hidden" &&
        rect.width > 0 &&
        rect.height > 0;
    };
    const isDisabled = (element) =>
      element.matches(":disabled") ||
      element.getAttribute("aria-disabled") === "true" ||
      Boolean(element.closest('[aria-disabled="true"]'));

    document
      .querySelectorAll("[data-codex-slot-candidate-id]")
      .forEach((element) => element.removeAttribute("data-codex-slot-candidate-id"));

    const roots = Array.from(document.querySelectorAll("section,div,form,main,article"))
      .filter((element) => /select a slot/i.test(textOf(element)))
      .sort((left, right) => textOf(left).length - textOf(right).length);

    const root = roots[0] || document.body;
    const candidates = Array.from(
      root.querySelectorAll('input[type="radio"], [role="radio"], button, [role="button"], label')
    );

    return candidates.map((element, index) => {
      const candidateId = `slot-${index}`;
      element.setAttribute("data-codex-slot-candidate-id", candidateId);
      return {
        candidateId,
        domIndex: index,
        tagName: element.tagName,
        role: element.getAttribute("role") || "",
        type: element.getAttribute("type") || "",
        id: element.id || "",
        className: typeof element.className === "string" ? element.className : "",
        dataTestId: element.getAttribute("data-testid") || "",
        text: textOf(element),
        ariaLabel: element.getAttribute("aria-label") || "",
        visible: isVisible(element),
        disabled: isDisabled(element)
      };
    });
  });
}

async function findSlotLocator(page, config) {
  const triedSelectors = [];
  const tlsSlotSelector = 'button[data-testid^="btn-available-slot-"]:not([disabled])';
  triedSelectors.push(tlsSlotSelector);
  const tlsSlotLocator = page.locator(tlsSlotSelector);
  const tlsSlotCount = await locatorCount(tlsSlotLocator);

  if (tlsSlotCount > 0) {
    const earliestSlot = tlsSlotLocator.first();
    if (await isLocatorActionable(earliestSlot)) {
      return {
        locator: earliestSlot,
        source: "tls-stable-selector",
        selector: `${tlsSlotSelector} >> first`,
        metadata: {
          strategy: "earliest-enabled-slot-in-dom-order",
          availableSlotCount: tlsSlotCount,
          text: await earliestSlot.innerText().catch(() => "")
        },
        triedSelectors
      };
    }
  }

  for (const selector of config.tls.slotSelectors) {
    triedSelectors.push(selector);
    const locator = page.locator(selector).first();
    if (!(await isLocatorActionable(locator))) {
      continue;
    }

    return {
      locator,
      source: "configured-selector",
      selector,
      metadata: { text: await locator.innerText().catch(() => "") },
      triedSelectors
    };
  }

  const candidates = await markSlotCandidates(page);
  const bestCandidate = pickBestSlotCandidate(candidates);
  if (!bestCandidate) {
    return {
      locator: null,
      source: "heuristic",
      selector: null,
      metadata: null,
      triedSelectors
    };
  }

  return {
    locator: page.locator(`[data-codex-slot-candidate-id="${bestCandidate.candidateId}"]`).first(),
    source: "heuristic",
    selector: `[data-codex-slot-candidate-id="${bestCandidate.candidateId}"]`,
    metadata: bestCandidate,
    triedSelectors
  };
}

async function findBookButtonLocator(page, config) {
  const triedSelectors = [];

  for (const selector of config.tls.bookButtonSelectors) {
    triedSelectors.push(selector);
    const locator = page.locator(selector).first();
    if (!(await locatorCount(locator))) {
      continue;
    }

    return {
      locator,
      source: "configured-selector",
      selector,
      triedSelectors
    };
  }

  const roleLocator = page.getByRole("button", { name: /book your appointment/i });
  if (await locatorCount(roleLocator)) {
    return {
      locator: roleLocator.first(),
      source: "role-fallback",
      selector: 'role=button[name=/book your appointment/i]',
      triedSelectors
    };
  }

  const textLocator = page.locator('button:has-text("Book your appointment")').first();
  if (await locatorCount(textLocator)) {
    return {
      locator: textLocator,
      source: "text-fallback",
      selector: 'button:has-text("Book your appointment")',
      triedSelectors
    };
  }

  return {
    locator: null,
    source: "not-found",
    selector: null,
    triedSelectors
  };
}

async function waitForActionableBookButton(page, config) {
  const deadline = Date.now() + Math.min(config.tls.timeoutMs, 10000);
  let lastCandidate = null;

  while (Date.now() < deadline) {
    lastCandidate = await findBookButtonLocator(page, config);
    if (lastCandidate.locator && await isLocatorActionable(lastCandidate.locator)) {
      return lastCandidate;
    }

    await page.waitForTimeout(250);
  }

  return lastCandidate;
}

// C2: click the earliest available slot and CONFIRM the click registered by checking
// the booking form's hidden date/time fields populated. Retries once on a dropped click.
async function selectSlotAndConfirm(page, config, logger) {
  let lastSlotText = "";

  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const candidate = await findSlotLocator(page, config);
    if (!candidate.locator) {
      return { selected: false, outcome: "slot-not-found", lastSlotText, triedSelectors: candidate.triedSelectors };
    }

    lastSlotText =
      (candidate.metadata && candidate.metadata.text) ||
      (await candidate.locator.innerText().catch(() => "")) ||
      lastSlotText;

    try {
      await clickLocator(candidate.locator, config.tls.timeoutMs);
    } catch (error) {
      logger.log("warn", "Slot click threw; retrying", { attempt, error: error.message });
      await page.waitForTimeout(400);
      continue;
    }

    const populated = await page
      .waitForFunction(
        () => {
          const form = document.querySelector("form");
          if (!form) return false;
          const dateField = form.querySelector('input[name="date"]');
          const timeField = form.querySelector('input[name="time"]');
          return Boolean(dateField && dateField.value && timeField && timeField.value);
        },
        { timeout: 3500 }
      )
      .then(() => true)
      .catch(() => false);

    if (populated) {
      const selectedSlot = await page.evaluate(() => {
        const form = document.querySelector("form");
        const dateField = form && form.querySelector('input[name="date"]');
        const timeField = form && form.querySelector('input[name="time"]');
        return { date: (dateField && dateField.value) || "", time: (timeField && timeField.value) || "" };
      });
      return { selected: true, selectedSlot, lastSlotText, slotSource: candidate.source };
    }

    logger.log("warn", "Slot click did not populate the booking form; retrying", { attempt, lastSlotText });
    await page.waitForTimeout(500);
  }

  return { selected: false, outcome: "slot-selection-unconfirmed", lastSlotText };
}

// C4: after clicking Book, poll for a genuine success signal (workflow advanced to
// order-summary/payment, or an explicit reservation message). Never assumes success.
async function verifyBookingOutcome(page, config) {
  const deadline = Date.now() + Math.min(config.tls.timeoutMs, 12000);
  let last = { confirmed: false, signal: "no-confirmation-signal", url: page.url() };

  while (Date.now() < deadline) {
    const url = page.url();
    const text = await page.locator("body").innerText().catch(() => "");
    last = { ...classifyBookingConfirmation(url, text), url };
    if (last.confirmed || /^failed:/.test(last.signal)) {
      return last;
    }
    await page.waitForTimeout(400);
  }

  return last;
}

async function attemptAppointmentBooking(page, config, logger, earliestHint = null) {
  if (!config.tls.bookAppointmentWhenFound) {
    return {
      attempted: false,
      outcome: "booking-disabled"
    };
  }

  // Resolve the target slot (prefer the one detection already found) and un-hide its
  // month so the slot buttons render (defeats the cosmetic maxDate gate).
  let targetEarliest = earliestHint;
  if (!targetEarliest) {
    const availability = await scanEmbeddedAvailability(page, { beforeDate: config.tls.onlyBeforeDate }).catch(() => ({ hasBookable: false }));
    if (availability.hasBookable) {
      targetEarliest = availability.earliest;
    }
  }

  let revealedMonth = null;
  if (targetEarliest) {
    const reveal = await revealMonth(page, targetEarliest.monthKey).catch(() => ({ ok: false }));
    if (reveal.ok) {
      revealedMonth = targetEarliest.monthKey;
    } else {
      logger.log("warn", "Could not reveal hidden month before booking", {
        monthKey: targetEarliest.monthKey,
        reason: reveal.reason
      });
    }
  }

  // C1: wait for the slot buttons to actually render instead of a blind sleep.
  const slotSelector = 'button[data-testid^="btn-available-slot-"]:not([disabled])';
  await page.waitForSelector(slotSelector, { timeout: Math.min(config.tls.timeoutMs, 12000) }).catch(() => {
    logger.log("warn", "Slot buttons did not render within timeout after reveal", { revealedMonth, targetEarliest });
  });

  // C2: select the slot and confirm the selection registered (retries once).
  const selection = await selectSlotAndConfirm(page, config, logger);
  if (!selection.selected) {
    return {
      attempted: true,
      outcome: selection.outcome,
      revealedMonth,
      targetEarliest,
      lastSlotText: selection.lastSlotText
    };
  }

  const bookButton = await waitForActionableBookButton(page, config);
  if (!bookButton?.locator || !(await isLocatorActionable(bookButton.locator))) {
    return {
      attempted: true,
      outcome: "book-button-not-actionable",
      revealedMonth,
      targetEarliest,
      selectedSlot: selection.selectedSlot,
      triedBookSelectors: bookButton?.triedSelectors || []
    };
  }

  try {
    await clickLocator(bookButton.locator, config.tls.timeoutMs);
  } catch (error) {
    return {
      attempted: true,
      outcome: "book-click-failed",
      revealedMonth,
      targetEarliest,
      selectedSlot: selection.selectedSlot,
      bookSelector: bookButton.selector,
      error: error.message
    };
  }

  await page.waitForLoadState("domcontentloaded").catch(() => {});

  // C4: verify the reservation actually went through before claiming success.
  const verification = await verifyBookingOutcome(page, config);

  logger.log(verification.confirmed ? "warn" : "error", "Booking submitted", {
    confirmed: verification.confirmed,
    signal: verification.signal,
    url: verification.url,
    selectedSlot: selection.selectedSlot
  });

  return {
    attempted: true,
    outcome: verification.confirmed ? "booked-confirmed" : "book-submitted-unconfirmed",
    confirmed: verification.confirmed,
    confirmSignal: verification.signal,
    resultUrl: verification.url,
    revealedMonth,
    targetEarliest,
    selectedSlot: selection.selectedSlot,
    bookSelector: bookButton.selector,
    bookSource: bookButton.source
  };
}

function describeResult(result, config) {
  const scope = result.monitoredMonth || monitoringScopeLabel(config);

  if (result.status === "slot-open") {
    return `Found an appointment for ${scope}.`;
  }

  if (result.status === "slot-open-other-month") {
    return `Found an appointment outside ${scope}.`;
  }

  if (result.status === "slot-closed") {
    return `No appointment found for ${monitoringScopeLabel(config)}.`;
  }

  if (result.status === "challenge") {
    return "TLS is showing a CAPTCHA or other challenge. Manual action is required.";
  }

  if (result.status === "session-expired") {
    return "TLS session expired or login is required.";
  }

  if (result.status === "payment") {
    return "The flow reached checkout or payment.";
  }

  return `Watcher checked TLS but could not confirm an appointment for ${monitoringScopeLabel(config)}.`;
}

function buildAlertMessage(result, screenshotPath, bookingResult, config) {
  const lines = [
    describeResult(result, config),
    `TLS watcher state: ${result.status}`,
    `URL: ${result.url}`,
    `Fingerprint: ${result.fingerprint}`
  ];

  if (result.matchedSelector) {
    lines.push(`Matched selector: ${result.matchedSelector}`);
  }

  if (result.matchedText) {
    lines.push(`Matched text: ${result.matchedText}`);
  }

  if (result.monitoredMonths?.length) {
    lines.push(`Months scanned: ${result.monitoredMonths.join(", ")}`);
  }

  if (bookingResult) {
    lines.push(`Booking action: ${bookingResult.outcome}`);
    if (bookingResult.slotSelector) {
      lines.push(`Slot selector: ${bookingResult.slotSelector}`);
    }
    if (bookingResult.bookSelector) {
      lines.push(`Book button selector: ${bookingResult.bookSelector}`);
    }
    if (bookingResult.error) {
      lines.push(`Booking error: ${bookingResult.error}`);
    }
  }

  if (screenshotPath) {
    lines.push(`Screenshot: ${screenshotPath}`);
  }

  return lines.join("\n");
}

async function handleResult({ page, config, logger, stateStore, result }) {
  let screenshotPath = null;

  if (config.alerts.screenshotOnEveryPoll || ["slot-open", "slot-open-other-month", "challenge", "session-expired", "payment"].includes(result.status)) {
    screenshotPath = await captureScreenshot(page, logger, result.status);
  }

  await logger.appendEvent("poll-result", {
    status: result.status,
    url: result.url,
    fingerprint: result.fingerprint,
    matchedSelector: result.matchedSelector,
    matchedText: result.matchedText,
    screenshotPath
  });

  if (config.alerts.onEveryPoll) {
    const message = buildAlertMessage(result, screenshotPath, null, config);
    await sendAlert(config, message);
  }

  if (result.status === "challenge") {
    if (stateStore.shouldAlertChallenge(result.fingerprint)) {
      const message = buildAlertMessage(result, screenshotPath, null, config);
      await sendAlert(config, message);
      await stateStore.markChallengeAlerted(result.fingerprint);
    }
    return { action: "halt", screenshotPath };
  }

  if (result.status === "session-expired") {
    // Hand the window to the user for manual login. Halt → the polling loop pauses
    // WITHOUT refreshing (see runPollingSession) so the login form stays put.
    return { action: "halt", screenshotPath };
  }

  if (result.status === "slot-open") {
    let bookingResult = null;
    let effectiveResult = result;
    const earliest = result.earliest || null;

    // H1: alert the INSTANT a slot is detected — before the (slower) booking attempt —
    // so a human can jump in even if the auto-book stalls or the captcha score fails.
    if (stateStore.shouldAlertSlot(result.fingerprint)) {
      const slotStr = earliest ? ` ${earliest.day} @ ${earliest.time}` : "";
      const kind = config.tls.appointmentType
        ? `${config.tls.appointmentType.charAt(0).toUpperCase()}${config.tls.appointmentType.slice(1)} `
        : "";
      let foundMessage;
      if (config.tls.onlyBeforeDate) {
        foundMessage =
          `🚨 Earlier ${kind || "appointment "}slot available:${slotStr} (before ${config.tls.onlyBeforeDate}).\n` +
          "Open TLS and reschedule it yourself.\n" +
          "🛑 Do NOT cancel your current appointment until the new one is confirmed.";
      } else if (config.tls.bookAppointmentWhenFound) {
        foundMessage =
          `🚨 ${kind}appointment slot found:${slotStr}.\n` +
          "The watcher is booking it now — open TLS and be ready to pay.";
      } else {
        foundMessage = `🚨 ${kind}appointment slot found:${slotStr}.\nOpen TLS and book it now.`;
      }
      await sendAlert(config, foundMessage);
      await stateStore.markSlotAlerted(result.fingerprint);
    }

    if (config.tls.bookAppointmentWhenFound) {
      bookingResult = await attemptAppointmentBooking(page, config, logger, earliest);
      await logger.appendEvent("booking-attempt", bookingResult);
      screenshotPath = await captureScreenshot(page, logger, `post-book-${bookingResult.outcome}`);

      const postClickResult = await analyzePage(page, config.tls);
      if (["challenge", "session-expired", "payment"].includes(postClickResult.status)) {
        effectiveResult = postClickResult;
        await stateStore.recordObservation(effectiveResult.status, effectiveResult.fingerprint);
      }
    }

    if (effectiveResult.status === "challenge") {
      if (stateStore.shouldAlertChallenge(effectiveResult.fingerprint)) {
        await sendAlert(config, buildAlertMessage(effectiveResult, screenshotPath, bookingResult, config));
        await stateStore.markChallengeAlerted(effectiveResult.fingerprint);
      }
      // Still spam below so the human acts; challenge handling happens on next loop.
    }

    // Outcome-aware urgent spam. C4: never claim "reserved" unless it was verified.
    const slotLabel = (bookingResult && bookingResult.targetEarliest) || earliest;
    let statusLine;
    if (bookingResult && bookingResult.confirmed) {
      statusLine = "✅ Reserved by the watcher — open TLS and pay now (it expires).";
    } else if (bookingResult && bookingResult.outcome === "book-submitted-unconfirmed") {
      statusLine = "⚠️ Booking submitted but NOT confirmed — open TLS and book/pay manually now.";
    } else if (!config.tls.bookAppointmentWhenFound) {
      statusLine = config.tls.onlyBeforeDate
        ? "Reschedule it in TLS yourself — do NOT cancel your current appointment until the new one is confirmed."
        : "Open TLS and book it now.";
    } else {
      statusLine = "⚠️ Auto-book did not complete — open TLS and book manually now.";
    }
    const spamDetail = [
      slotLabel ? `Slot: ${slotLabel.day} ${slotLabel.time}` : "",
      bookingResult && bookingResult.confirmSignal ? `(${bookingResult.confirmSignal})` : "",
      statusLine
    ]
      .filter(Boolean)
      .join(" ");

    await spamFoundAlert(config, logger, stateStore, spamDetail);

    if (effectiveResult.status === "payment") {
      return { action: "halt", screenshotPath };
    }
  }

  if (result.status === "payment") {
    const message = buildAlertMessage(result, screenshotPath, null, config);
    await sendAlert(config, message);
    return { action: "halt", screenshotPath };
  }

  if (result.status === "slot-open-other-month") {
    return { action: "continue", screenshotPath };
  }

  return { action: "continue", screenshotPath };
}

export async function openManualLoginSession(config, logger) {
  const context = await launchPersistentTlsBrowser(config);
  const page = await getOrCreatePage(context);

  logger.log("info", "Opening manual login session", {
    userDataDir: config.tls.userDataDir,
    startUrl: config.tls.appointmentUrl
  });

  await page.goto(config.tls.appointmentUrl, {
    waitUntil: "domcontentloaded",
    timeout: config.tls.timeoutMs
  });

  await page.waitForEvent("close", { timeout: 0 });
  await context.close();
}

export async function inspectCurrentSession(config, logger) {
  const context = await launchPersistentTlsBrowser(config);

  try {
    const page = await getOrCreatePage(context);
    const result = await ensureAuthenticatedPage(page, config, logger);
    const screenshotPath = await captureScreenshot(page, logger, `inspect-${result.status}`);

    await logger.appendEvent("inspect", {
      ...result,
      screenshotPath
    });

    return {
      ...result,
      screenshotPath
    };
  } finally {
    await context.close();
  }
}

async function runPollingSession(context, config, logger, stateStore) {
  const page = await getOrCreatePage(context);
  const stopPageGuard = guardPrimaryPage(context, page, async (details) => {
    logger.log("warn", "Blocked stray blank browser tab", details);
    await logger.appendEvent("blank-tab-blocked", details);
  });
  attachNetworkDiagnostics(page, config, logger);

  logger.log("info", "Starting watcher browser session", {
    appointmentUrl: config.tls.appointmentUrl,
    pollIntervalMs: config.tls.pollIntervalMs,
    bookAppointmentWhenFound: config.tls.bookAppointmentWhenFound,
    networkDiagnostics: config.tls.networkDiagnostics
  });

  try {
    while (true) {
      const closedBlankTabs = await closeStrayBlankPages(context, page);
      if (closedBlankTabs.length > 0) {
        logger.log("warn", "Closed stray blank browser tabs before poll", {
          count: closedBlankTabs.length
        });
        await logger.appendEvent("blank-tabs-closed", {
          count: closedBlankTabs.length,
          urls: closedBlankTabs
        });
      }

      const authenticationResult = await ensureAuthenticatedPage(page, config, logger);
      let monthNavigation = {
        attempted: false,
        targetMonth: monitoringScopeLabel(config),
        reason: "not-appointment-page"
      };
      let effectiveResult = authenticationResult;

      if (isAppointmentPage(authenticationResult, config)) {
        // Authoritative path: read availability straight from React state. TLS ships the
        // full availableAppointments array (including months hidden behind maxDate), so
        // this sees slots the rendered calendar refuses to show.
        const availability = await scanEmbeddedAvailability(page, { beforeDate: config.tls.onlyBeforeDate }).catch(() => ({ found: false }));

        if (availability.found) {
          effectiveResult = await analyzePage(page, config.tls);
          const bookableDays = availability.dates
            .filter((entry) => entry.bookableTimes.length > 0)
            .map((entry) => entry.day);

          if (availability.hasBookable) {
            effectiveResult.status = "slot-open";
            effectiveResult.earliest = availability.earliest;
            effectiveResult.matchedText =
              `Embedded availability: earliest ${availability.earliest.day} ${availability.earliest.time}` +
              ` (bookable days: ${bookableDays.join(", ")})`;
            effectiveResult.fingerprint = fingerprint(
              `embedded|${availability.dates
                .filter((entry) => entry.bookableTimes.length > 0)
                .map((entry) => `${entry.day}:${entry.bookableTimes.join("/")}`)
                .join("|")}`
            );
          } else {
            effectiveResult.status = "slot-closed";
            effectiveResult.matchedText = "No bookable slots in embedded availability (all months).";
          }

          monthNavigation = {
            attempted: false,
            targetMonth: availability.earliest ? availability.earliest.monthKey : "all-months",
            reason: availability.hasBookable ? "embedded-availability-detected" : "embedded-no-availability",
            bookableDays,
            maxDate: availability.maxDate
          };
        } else if (config.tls.monitorAllMonths) {
          const scan = await scanAllEnabledMonths(page, config);
          monthNavigation = scan.navigation;
          effectiveResult = scan.result;
        } else {
          monthNavigation = await navigateToTargetMonth(page, config, logger);
          effectiveResult = await analyzePage(page, config.tls);
        }
      }

      await logger.appendEvent("month-navigation", monthNavigation);
      await stateStore.recordObservation(effectiveResult.status, effectiveResult.fingerprint);
      await stateStore.recordAttemptSummary(effectiveResult.status);

      logger.log("info", "Observed page state", {
        status: effectiveResult.status,
        url: effectiveResult.url,
        fingerprint: effectiveResult.fingerprint,
        matchedSelector: effectiveResult.matchedSelector,
        matchedText: effectiveResult.matchedText,
        monthNavigation
      });

      // session-expired / challenge / payment are KNOWN, handled states — not "unhealthy".
      const unhealthy =
        !["session-expired", "challenge", "payment"].includes(effectiveResult.status) &&
        (effectiveResult.status === "unknown" ||
          monthNavigation.reason === "not-appointment-page" ||
          monthNavigation.reason === "target-month-not-reached");

      if (unhealthy && stateStore.shouldSendUnhealthyAlert(config.alerts.unhealthyIntervalMs)) {
        await sendAlert(config, buildUnhealthyMessage(effectiveResult, monthNavigation, config));
        await stateStore.markUnhealthyAlertSent();
      }

      const handled = await handleResult({
        page,
        config,
        logger,
        stateStore,
        result: effectiveResult
      });

      if (handled.action === "halt") {
        if (effectiveResult.status === "challenge" || effectiveResult.status === "session-expired") {
          // Hand the window to the user for manual login / CAPTCHA. Give them a clean
          // login form ONCE, then WAIT PASSIVELY (no navigation, no refresh) until they're
          // logged in — so the login form never gets yanked out from under them.
          logger.log("warn", "Paused — checking whether real login is needed (will NOT refresh)", {
            url: effectiveResult.url,
            status: effectiveResult.status
          });

          // Point the window at a login form once (only if it isn't already on one). If the
          // session is actually still valid, this redirects straight back into the app and
          // there will be no password field — i.e. it was just a transient redirect.
          if (!isLoginUrl(page.url())) {
            await page
              .goto(config.tls.loginUrl, { waitUntil: "domcontentloaded", timeout: config.tls.timeoutMs })
              .catch(() => {});
          }
          await page.waitForTimeout(1500);

          // Only a REAL login page (password field) means the user must act — alert then.
          // A transient redirect resolves itself silently with no alert spam.
          const needsManualLogin =
            isLoginUrl(page.url()) ||
            (await page.locator('input[type="password"]').count().catch(() => 0)) > 0;

          if (needsManualLogin && stateStore.shouldAlertSession(effectiveResult.fingerprint)) {
            await sendAlert(
              config,
              "🔐 Login required. The watcher is paused and will NOT refresh the page — log in and solve the CAPTCHA in the open browser window. It resumes automatically once you're in."
            ).catch(() => {});
            await stateStore.markSessionAlerted(effectiveResult.fingerprint);
          }

          // Passive wait: read the URL + look for a password field. No navigation/refresh.
          while (true) {
            await sleep(5000);
            const currentUrl = page.url();
            const stillLoggingIn =
              isLoginUrl(currentUrl) ||
              (await page.locator('input[type="password"]').count().catch(() => 0)) > 0;
            if (!stillLoggingIn) {
              logger.log("info", "Session OK; resuming watcher", { url: currentUrl, wasManualLogin: needsManualLogin });
              if (needsManualLogin) {
                await sendAlert(config, "✅ Logged in — the watcher has resumed.").catch(() => {});
              }
              break;
            }
          }
          continue;
        }

        logger.log("warn", "Watcher halted pending manual intervention", {
          status: effectiveResult.status
        });
        return { action: "halt", status: effectiveResult.status };
      }

      await sleep(config.tls.pollIntervalMs);
    }
  } finally {
    stopPageGuard();
  }
}

export async function runWatcher(config, logger, stateStore) {
  const stopSignal = { stopped: false };
  const hourlySummaryLoop = runHourlySummaryLoop(config, logger, stateStore, stopSignal);
  let context = null;

  try {
    while (true) {
      try {
        context = await launchPersistentTlsBrowser(config);
        const result = await runPollingSession(context, config, logger, stateStore);
        if (result.action === "halt") {
          break;
        }
      } catch (error) {
        logger.log("error", "Watcher browser session failed; restarting", {
          error: error.message,
          restartBackoffMs: config.tls.browserRestartBackoffMs
        });

        if (stateStore.shouldSendUnhealthyAlert(config.alerts.unhealthyIntervalMs)) {
          await sendAlert(
            config,
            `${config.alerts.unhealthyMessage}\nBrowser error: ${error.message}`
          ).catch(() => {});
          await stateStore.markUnhealthyAlertSent();
        }
      } finally {
        if (context) {
          await context.close().catch(() => {});
          context = null;
        }
      }

      await sleep(config.tls.browserRestartBackoffMs);
    }
  } finally {
    stopSignal.stopped = true;
    await Promise.race([hourlySummaryLoop, sleep(100)]);
    if (context) {
      await context.close().catch(() => {});
    }
  }
}
