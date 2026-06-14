import test from "node:test";
import assert from "node:assert/strict";
import { scanAllEnabledMonths } from "../src/watcher.js";

function createCalendarPage(months) {
  let monthIndex = 0;

  return {
    get monthIndex() {
      return monthIndex;
    },
    locator(selector) {
      if (selector === '[data-testid="btn-current-month-available"]') {
        return {
          async count() {
            return 1;
          },
          first() {
            return this;
          },
          async innerText() {
            return months[monthIndex];
          }
        };
      }

      if (selector === 'button[data-testid="btn-next-month-available"]') {
        return {
          async count() {
            return monthIndex < months.length - 1 ? 1 : 0;
          },
          async isEnabled() {
            return monthIndex < months.length - 1;
          },
          async click() {
            monthIndex += 1;
          }
        };
      }

      return {
        async count() {
          return 0;
        }
      };
    },
    async waitForTimeout() {}
  };
}

function observation(status, month) {
  return {
    status,
    url: "https://centre.tlscontact.com/workflow/appointment-booking/centre/100000",
    pageText: "Book your appointment",
    snippet: month,
    matchedSelector: null,
    matchedText: null,
    targetMonthMatched: true,
    targetMonthSelector: null,
    targetMonthText: null,
    fingerprint: `fingerprint-${month}`
  };
}

const config = {
  tls: {
    maxMonthScanSteps: 12,
    timeoutMs: 30000,
    targetMonthTextPatterns: ["august"],
    targetMonthSelectors: []
  }
};

test("all-month scan stops on the first enabled month with a slot", async () => {
  const page = createCalendarPage(["June 2026", "July 2026", "August 2026", "September 2026"]);
  const analyze = async () => {
    const month = ["June", "July", "August", "September"][page.monthIndex];
    return observation(month === "August" ? "slot-open" : "slot-closed", month);
  };

  const scan = await scanAllEnabledMonths(page, config, analyze);

  assert.equal(scan.result.status, "slot-open");
  assert.equal(scan.result.monitoredMonth, "August 2026");
  assert.deepEqual(scan.navigation.scannedMonths, ["June 2026", "July 2026", "August 2026"]);
  assert.equal(page.monthIndex, 2);
});

test("all-month scan includes September when TLS exposes it as enabled", async () => {
  const page = createCalendarPage(["June 2026", "July 2026", "August 2026", "September 2026"]);
  const analyze = async () => {
    const month = ["June", "July", "August", "September"][page.monthIndex];
    return observation("slot-closed", month);
  };

  const scan = await scanAllEnabledMonths(page, config, analyze);

  assert.equal(scan.result.status, "slot-closed");
  assert.deepEqual(scan.navigation.scannedMonths, [
    "June 2026",
    "July 2026",
    "August 2026",
    "September 2026"
  ]);
});
