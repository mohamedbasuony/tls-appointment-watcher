import test from "node:test";
import assert from "node:assert/strict";
import { pickBestSlotCandidate, scoreSlotCandidate } from "../src/booking.js";

test("pickBestSlotCandidate ignores month tabs and book button text", () => {
  const selected = pickBestSlotCandidate([
    { text: "July 2026", visible: true, disabled: false, tagName: "BUTTON" },
    { text: "August 2026", visible: true, disabled: false, tagName: "BUTTON" },
    { text: "Book your appointment", visible: true, disabled: false, tagName: "BUTTON" },
    {
      text: "10:30 AM",
      visible: true,
      disabled: false,
      tagName: "BUTTON",
      className: "appointment-slot available"
    }
  ]);

  assert.equal(selected?.text, "10:30 AM");
});

test("pickBestSlotCandidate prefers radio-style slots over generic buttons", () => {
  const selected = pickBestSlotCandidate([
    {
      text: "Continue",
      visible: true,
      disabled: false,
      tagName: "BUTTON",
      className: "primary"
    },
    {
      text: "",
      visible: true,
      disabled: false,
      tagName: "INPUT",
      type: "radio",
      className: "slot-picker"
    }
  ]);

  assert.equal(selected?.tagName, "INPUT");
  assert.equal(selected?.type, "radio");
});

test("pickBestSlotCandidate keeps the earliest DOM slot when scores tie", () => {
  const selected = pickBestSlotCandidate([
    {
      domIndex: 8,
      text: "11:30",
      visible: true,
      disabled: false,
      tagName: "BUTTON",
      className: "appointment-slot available"
    },
    {
      domIndex: 2,
      text: "08:00",
      visible: true,
      disabled: false,
      tagName: "BUTTON",
      className: "appointment-slot available"
    }
  ]);

  assert.equal(selected?.text, "08:00");
});

test("scoreSlotCandidate rejects non-slot controls", () => {
  assert.equal(
    Number.isFinite(
      scoreSlotCandidate({
        text: "Book your appointment",
        visible: true,
        disabled: false,
        tagName: "BUTTON"
      })
    ),
    false
  );

  assert.equal(
    pickBestSlotCandidate([
      { text: "Caption", visible: true, disabled: false, tagName: "BUTTON" },
      { text: "Select a slot", visible: true, disabled: false, tagName: "DIV" }
    ]),
    null
  );
});
