import { fingerprint, normalizeWhitespace } from "./utils.js";

async function firstMatchedSelector(page, selectors) {
  for (const selector of selectors) {
    try {
      const locator = page.locator(selector);
      const count = await locator.count();
      if (!count) {
        continue;
      }

      const candidate = typeof locator.first === "function" ? locator.first() : locator;
      if (typeof candidate.isVisible === "function") {
        if (await candidate.isVisible()) {
          return selector;
        }
        continue;
      }

      if (count) {
        return selector;
      }
    } catch {
      // Ignore invalid selectors so one bad pattern does not stop the watcher.
    }
  }

  return null;
}

function firstMatchedText(pageText, patterns) {
  const normalizedText = pageText.toLowerCase();
  return patterns.find((pattern) => normalizedText.includes(pattern.toLowerCase())) || null;
}

function buildEvidenceFingerprint({ status, url, matchedSelector, matchedText, snippet }) {
  return fingerprint([status, url, matchedSelector || "", matchedText || "", snippet || ""].join("|"));
}

export async function analyzePage(page, config) {
  const url = page.url();
  const pageText = normalizeWhitespace(await page.locator("body").innerText().catch(() => ""));
  const snippet = pageText.slice(0, 600);

  const challengeSelector = await firstMatchedSelector(page, config.challengeSelectors);
  const sessionSelector = await firstMatchedSelector(page, config.sessionExpiredSelectors);
  const paymentSelector = await firstMatchedSelector(page, config.paymentSelectors);
  const openSlotSelector = await firstMatchedSelector(page, config.openSlotSelectors);
  const targetMonthSelector = await firstMatchedSelector(page, config.targetMonthSelectors);

  const challengeText = firstMatchedText(pageText, config.challengeTextPatterns);
  const sessionText = firstMatchedText(pageText, config.sessionExpiredTextPatterns);
  const blockedText = firstMatchedText(pageText, config.blockedTextPatterns);
  const openSlotText = firstMatchedText(pageText, config.openSlotTextPatterns);
  const targetMonthText = firstMatchedText(pageText, config.targetMonthTextPatterns);

  const builtInLoginUrl =
    url.includes("/login") ||
    url.includes("/auth/") ||
    url.includes("openid-connect") ||
    url.includes("auth.");

  const hasPasswordInput = await page.locator('input[type="password"]').count().catch(() => 0);
  const challengePresent = Boolean(challengeSelector || challengeText);
  const paymentReached = Boolean(paymentSelector);
  const sessionExpired = Boolean(builtInLoginUrl || hasPasswordInput || sessionSelector || (sessionText && hasPasswordInput));
  const isAppointmentBookingPage = pageText.toLowerCase().includes("book your appointment");
  const targetMonthRequired =
    Array.isArray(config.targetMonthTextPatterns) &&
    config.targetMonthTextPatterns.length > 0 ||
    Array.isArray(config.targetMonthSelectors) &&
    config.targetMonthSelectors.length > 0;
  const targetMonthMatched = !targetMonthRequired || Boolean(targetMonthSelector || targetMonthText);
  const heuristicMonthOpen = Boolean(isAppointmentBookingPage && targetMonthMatched && !blockedText && !challengePresent && !sessionExpired && !paymentReached);
  const slotOpen = Boolean(openSlotSelector || openSlotText || heuristicMonthOpen);
  const slotClosed = Boolean(blockedText) && !slotOpen;

  let status = "unknown";
  let matchedSelector = null;
  let matchedText = null;

  if (challengePresent) {
    status = "challenge";
    matchedSelector = challengeSelector;
    matchedText = challengeText;
  } else if (sessionExpired) {
    status = "session-expired";
    matchedSelector = sessionSelector;
    matchedText = sessionText;
  } else if (paymentReached) {
    status = "payment";
    matchedSelector = paymentSelector;
  } else if (slotOpen && targetMonthMatched) {
    status = "slot-open";
    matchedSelector = openSlotSelector;
    matchedText = openSlotText;
  } else if (slotOpen) {
    status = "slot-open-other-month";
    matchedSelector = openSlotSelector;
    matchedText = targetMonthText || openSlotText;
  } else if (slotClosed) {
    status = "slot-closed";
    matchedText = blockedText;
  }

  return {
    status,
    url,
    pageText,
    snippet,
    matchedSelector,
    matchedText,
    targetMonthMatched,
    targetMonthSelector,
    targetMonthText,
    fingerprint: buildEvidenceFingerprint({
      status,
      url,
      matchedSelector,
      matchedText,
      snippet
    })
  };
}
