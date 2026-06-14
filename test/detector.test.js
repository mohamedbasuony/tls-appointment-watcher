import test from "node:test";
import assert from "node:assert/strict";
import { analyzePage } from "../src/detector.js";

function createLocator(mapping, selector) {
  return {
    async count() {
      return mapping[selector] || 0;
    },
    first() {
      return createLocator(mapping, selector);
    },
    async innerText() {
      return mapping[selector] || "";
    }
  };
}

function createPage({ url, bodyText, selectors = {} }) {
  return {
    url() {
      return url;
    },
    locator(selector) {
      if (selector === "body") {
        return {
          async innerText() {
            return bodyText;
          }
        };
      }

      return createLocator(selectors, selector);
    }
  };
}

const baseConfig = {
  challengeSelectors: [".g-recaptcha"],
  sessionExpiredSelectors: [".login-form"],
  paymentSelectors: [".checkout-page"],
  openSlotSelectors: [".slot--available"],
  targetMonthSelectors: [".month--august"],
  challengeTextPatterns: ["captcha"],
  sessionExpiredTextPatterns: ["session expired"],
  blockedTextPatterns: ["fully booked"],
  openSlotTextPatterns: ["available appointment"],
  targetMonthTextPatterns: ["august"]
};

test("detects open slot from configured selector", async () => {
  const page = createPage({
    url: "https://example.com/appointments",
    bodyText: "Everything is normal. August is available.",
    selectors: {
      ".slot--available": 1
    }
  });

  const result = await analyzePage(page, baseConfig);
  assert.equal(result.status, "slot-open");
  assert.equal(result.matchedSelector, ".slot--available");
});

test("detects challenge before slot-open", async () => {
  const page = createPage({
    url: "https://example.com/appointments",
    bodyText: "captcha challenge shown august",
    selectors: {
      ".slot--available": 1,
      ".g-recaptcha": 1
    }
  });

  const result = await analyzePage(page, baseConfig);
  assert.equal(result.status, "challenge");
});

test("detects session expired from login url and password input", async () => {
  const page = createPage({
    url: "https://auth.example.com/auth/login",
    bodyText: "Please sign in",
    selectors: {
      'input[type="password"]': 1
    }
  });

  const result = await analyzePage(page, baseConfig);
  assert.equal(result.status, "session-expired");
});

test("detects slot-closed from blocked text", async () => {
  const page = createPage({
    url: "https://example.com/appointments",
    bodyText: "All appointments are fully booked right now."
  });

  const result = await analyzePage(page, baseConfig);
  assert.equal(result.status, "slot-closed");
});

test("detects payment state from configured selector", async () => {
  const page = createPage({
    url: "https://example.com/checkout",
    bodyText: "Proceed to checkout",
    selectors: {
      ".checkout-page": 1
    }
  });

  const result = await analyzePage(page, baseConfig);
  assert.equal(result.status, "payment");
});

test("detects open slot outside target month separately", async () => {
  const page = createPage({
    url: "https://example.com/appointments",
    bodyText: "A September available appointment is visible.",
    selectors: {
      ".slot--available": 1
    }
  });

  const result = await analyzePage(page, baseConfig);
  assert.equal(result.status, "slot-open-other-month");
});
