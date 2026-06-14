// Reads TLS appointment availability directly from the page's React state instead
// of the rendered calendar. TLS ships the full `availableAppointments` array to the
// browser (including months the UI hides behind `maxDate`), so reading the component
// props is both authoritative and immune to the cosmetic month gate.
//
// A slot is bookable only when its `labels` array is non-empty
// (`labels.length ? "btn-available-slot" : "btn-unavailable-slot"` in the TLS bundle).

/**
 * Pure summary of a TLS `availableAppointments` array.
 * Kept out of the browser context so it can be unit tested.
 *
 * @param {Array<{day: string, slots: Array<{time: string, labels: string[]}>}>} appointments
 * @returns {{hasBookable: boolean, dates: Array, earliest: {day: string, time: string, monthKey: string} | null}}
 */
export function summarizeAppointments(appointments, { beforeDate } = {}) {
  const dates = [];
  const cutoff = beforeDate ? String(beforeDate).trim() : "";

  for (const block of Array.isArray(appointments) ? appointments : []) {
    const day = block && block.day;
    if (!day) {
      continue;
    }

    const slots = Array.isArray(block.slots) ? block.slots : [];
    const bookableTimes = slots
      .filter((slot) => slot && Array.isArray(slot.labels) && slot.labels.length > 0)
      .map((slot) => slot.time)
      .filter(Boolean)
      .sort();

    dates.push({ day, bookableTimes, totalSlots: slots.length });
  }

  // When watching for an EARLIER appointment, only count days strictly before the cutoff
  // (your current appointment date). ISO dates compare correctly as strings.
  const bookableDates = dates
    .filter((entry) => entry.bookableTimes.length > 0 && (!cutoff || entry.day < cutoff))
    .sort((left, right) => (left.day < right.day ? -1 : left.day > right.day ? 1 : 0));

  const earliest = bookableDates.length
    ? {
        day: bookableDates[0].day,
        time: bookableDates[0].bookableTimes[0],
        monthKey: `${bookableDates[0].day.slice(5, 7)}-${bookableDates[0].day.slice(0, 4)}`
      }
    : null;

  return { hasBookable: Boolean(earliest), dates, earliest };
}

/**
 * Pulls the raw `availableAppointments` array and `maxDate` out of the live React
 * fiber tree. Returns `{ found: false }` when the appointment component is not on the
 * page so callers can fall back to the legacy rendered-calendar scan.
 */
async function extractRawAvailability(page) {
  return page.evaluate(() => {
    function getFiber(element) {
      if (!element) {
        return null;
      }
      const key = Object.keys(element).find((name) => name.startsWith("__reactFiber$"));
      return key ? element[key] : null;
    }

    const anchors = [
      document.querySelector('[class*="MonthSelector"]'),
      document.querySelector('[data-testid*="month"]'),
      document.querySelector("form"),
      document.querySelector("main"),
      document.body
    ].filter(Boolean);

    for (const anchor of anchors) {
      let fiber = getFiber(anchor);
      let depth = 0;
      while (fiber && depth < 80) {
        const props = fiber.memoizedProps;
        if (props && Array.isArray(props.availableAppointments) && "appointmentProcess" in props) {
          return {
            found: true,
            appointments: props.availableAppointments,
            maxDate: props.maxDate ? String(props.maxDate) : null
          };
        }
        fiber = fiber.return;
        depth += 1;
      }
    }

    return { found: false, appointments: null, maxDate: null };
  });
}

/**
 * Authoritative availability read for a loaded appointment page.
 * @returns {Promise<{found: boolean, hasBookable: boolean, dates: Array, earliest: object|null, maxDate: string|null}>}
 */
export async function scanEmbeddedAvailability(page, { beforeDate } = {}) {
  const raw = await extractRawAvailability(page).catch(() => ({ found: false }));
  if (!raw.found) {
    return { found: false, hasBookable: false, dates: [], earliest: null, maxDate: null };
  }

  const summary = summarizeAppointments(raw.appointments, { beforeDate });
  return { found: true, maxDate: raw.maxDate, ...summary };
}

/**
 * Defeats the cosmetic `maxDate` gate by calling the calendar's own `onMonthChange`
 * handler (a plain "MM-YYYY" state setter) via the React fiber, so a hidden month's
 * slots render and become clickable. No data is injected — when the slot is genuinely
 * present in props this simply un-hides it.
 *
 * @param {string} monthKey e.g. "09-2026"
 */
export async function revealMonth(page, monthKey) {
  return page.evaluate((targetMonthKey) => {
    function getFiber(element) {
      if (!element) {
        return null;
      }
      const key = Object.keys(element).find((name) => name.startsWith("__reactFiber$"));
      return key ? element[key] : null;
    }

    const anchor =
      document.querySelector('[class*="MonthSelector"]') ||
      document.querySelector('[data-testid*="month"]') ||
      document.querySelector("main") ||
      document.body;

    let fiber = getFiber(anchor);
    let depth = 0;
    while (fiber && depth < 80) {
      const props = fiber.memoizedProps;
      if (props && typeof props.onMonthChange === "function") {
        try {
          props.onMonthChange(targetMonthKey);
          return { ok: true };
        } catch (error) {
          return { ok: false, reason: String((error && error.message) || error) };
        }
      }
      fiber = fiber.return;
      depth += 1;
    }

    return { ok: false, reason: "month-change-handler-not-found" };
  }, monthKey);
}
