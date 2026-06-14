import assert from "node:assert/strict";
import { test } from "node:test";

import { summarizeAppointments } from "../src/availability.js";

test("summarizeAppointments treats non-empty labels as bookable", () => {
  // Real shape captured from TLS: 08:00-10:00 had labels [""] (bookable),
  // 10:30+ had labels [] (shown but not bookable).
  const appointments = [
    {
      day: "2026-09-10",
      slots: [
        { day: "2026-09-10", time: "08:00", labels: [""] },
        { day: "2026-09-10", time: "08:30", labels: [""] },
        { day: "2026-09-10", time: "10:00", labels: [""] },
        { day: "2026-09-10", time: "10:30", labels: [] },
        { day: "2026-09-10", time: "11:00", labels: [] }
      ]
    }
  ];

  const result = summarizeAppointments(appointments);
  assert.equal(result.hasBookable, true);
  assert.deepEqual(result.earliest, {
    day: "2026-09-10",
    time: "08:00",
    monthKey: "09-2026"
  });
  assert.deepEqual(result.dates[0].bookableTimes, ["08:00", "08:30", "10:00"]);
});

test("summarizeAppointments returns the earliest day across multiple dates", () => {
  const appointments = [
    { day: "2026-10-02", slots: [{ time: "09:00", labels: ["PTA"] }] },
    { day: "2026-08-15", slots: [{ time: "13:30", labels: ["x"] }, { time: "09:00", labels: ["x"] }] }
  ];

  const result = summarizeAppointments(appointments);
  assert.equal(result.earliest.day, "2026-08-15");
  // earliest time on the earliest day
  assert.equal(result.earliest.time, "09:00");
  assert.equal(result.earliest.monthKey, "08-2026");
});

test("summarizeAppointments reports no availability when all labels are empty", () => {
  const appointments = [
    { day: "2026-09-10", slots: [{ time: "11:00", labels: [] }, { time: "11:30", labels: [] }] }
  ];

  const result = summarizeAppointments(appointments);
  assert.equal(result.hasBookable, false);
  assert.equal(result.earliest, null);
  assert.deepEqual(result.dates[0].bookableTimes, []);
});

test("summarizeAppointments with beforeDate only counts strictly earlier days", () => {
  const appointments = [
    { day: "2026-08-20", slots: [{ time: "09:00", labels: ["x"] }] }, // earlier → counts
    { day: "2026-09-10", slots: [{ time: "09:00", labels: ["x"] }] }, // == cutoff → excluded
    { day: "2026-10-01", slots: [{ time: "09:00", labels: ["x"] }] }  // later → excluded
  ];
  const result = summarizeAppointments(appointments, { beforeDate: "2026-09-10" });
  assert.equal(result.hasBookable, true);
  assert.equal(result.earliest.day, "2026-08-20");
});

test("summarizeAppointments with beforeDate reports nothing when only equal/later days exist", () => {
  const appointments = [
    { day: "2026-09-10", slots: [{ time: "09:00", labels: ["x"] }] },
    { day: "2026-09-15", slots: [{ time: "09:00", labels: ["x"] }] }
  ];
  const result = summarizeAppointments(appointments, { beforeDate: "2026-09-10" });
  assert.equal(result.hasBookable, false);
  assert.equal(result.earliest, null);
});

test("summarizeAppointments tolerates empty or malformed input", () => {
  assert.equal(summarizeAppointments([]).hasBookable, false);
  assert.equal(summarizeAppointments(null).hasBookable, false);
  assert.equal(summarizeAppointments(undefined).hasBookable, false);
  assert.deepEqual(summarizeAppointments([{ slots: [] }]).dates, []);
});
