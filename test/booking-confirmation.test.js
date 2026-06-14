import assert from "node:assert/strict";
import { test } from "node:test";

import { classifyBookingConfirmation } from "../src/booking.js";

test("classifyBookingConfirmation confirms when the workflow advances by URL", () => {
  const r = classifyBookingConfirmation(
    "https://centre.tlscontact.com/en-us/100000/workflow/order-summary",
    "anything"
  );
  assert.equal(r.confirmed, true);
  assert.match(r.signal, /order-summary/);
});

test("classifyBookingConfirmation confirms on a payment URL", () => {
  const r = classifyBookingConfirmation("https://x/workflow/payment", "");
  assert.equal(r.confirmed, true);
});

test("classifyBookingConfirmation confirms from reservation/payment text", () => {
  assert.equal(classifyBookingConfirmation("https://x/anything", "Appointment reserved. Continue to the next step.").confirmed, true);
  assert.equal(classifyBookingConfirmation("https://x/anything", "Proceed with payment").confirmed, true);
});

test("classifyBookingConfirmation does NOT confirm a bare booking page (the false-positive we must avoid)", () => {
  const r = classifyBookingConfirmation(
    "https://centre.tlscontact.com/workflow/appointment-booking/centre/100000",
    "Book your appointment Select a slot"
  );
  assert.equal(r.confirmed, false);
});

test("classifyBookingConfirmation ignores the workflow breadcrumb on the booking page (regression)", () => {
  // The progress breadcrumb shows "Order summary" and "Payment" on EVERY workflow step,
  // including the plain booking page. This must NOT be read as a successful booking.
  const breadcrumb =
    "Applicant information Application Method Services Appointment booking Order summary Payment Application summary " +
    "Book your appointment We currently don’t have any appointment slots available.";
  const r = classifyBookingConfirmation(
    "https://centre.tlscontact.com/workflow/appointment-booking/centre/100000",
    breadcrumb
  );
  assert.equal(r.confirmed, false);
});

test("classifyBookingConfirmation flags explicit failure when bounced back", () => {
  const r = classifyBookingConfirmation(
    "https://centre.tlscontact.com/en-us",
    "We currently don’t have any appointment slots available."
  );
  assert.equal(r.confirmed, false);
  assert.match(r.signal, /failed/);
});
