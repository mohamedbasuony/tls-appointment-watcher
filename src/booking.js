import { normalizeWhitespace } from "./utils.js";

const MONTH_BUTTON_PATTERN =
  /^(january|february|march|april|may|june|july|august|september|october|november|december)\s+\d{4}$/i;
const BOOK_BUTTON_PATTERN = /^book your appointment$/i;
const SLOT_SECTION_PATTERN = /^select a slot$/i;
const SLOT_HINT_PATTERN =
  /\b(slot|appointment|time|date|calendar|available|choose|select)\b/i;
const TIME_TEXT_PATTERN =
  /\b\d{1,2}(?::\d{2})?\b|\b(am|pm)\b|\b(mon|tue|wed|thu|fri|sat|sun)\b/i;

function normalizeCandidateValue(value) {
  return normalizeWhitespace(value).toLowerCase();
}

function buildCandidateMetadata(candidate) {
  return [
    candidate.tagName,
    candidate.role,
    candidate.type,
    candidate.className,
    candidate.id,
    candidate.dataTestId,
    candidate.ariaLabel
  ]
    .map((value) => normalizeCandidateValue(value))
    .filter(Boolean)
    .join(" ");
}

export function scoreSlotCandidate(candidate) {
  if (!candidate || candidate.disabled || candidate.visible === false) {
    return Number.NEGATIVE_INFINITY;
  }

  const text = normalizeCandidateValue(candidate.text);
  const ariaLabel = normalizeCandidateValue(candidate.ariaLabel);
  const metadata = buildCandidateMetadata(candidate);

  if (
    BOOK_BUTTON_PATTERN.test(text) ||
    BOOK_BUTTON_PATTERN.test(ariaLabel) ||
    MONTH_BUTTON_PATTERN.test(text) ||
    SLOT_SECTION_PATTERN.test(text)
  ) {
    return Number.NEGATIVE_INFINITY;
  }

  let score = 0;

  if (candidate.role === "radio") {
    score += 7;
  }

  if (candidate.tagName === "INPUT" && normalizeCandidateValue(candidate.type) === "radio") {
    score += 7;
  }

  if (SLOT_HINT_PATTERN.test(metadata)) {
    score += 5;
  }

  if (TIME_TEXT_PATTERN.test(text)) {
    score += 4;
  }

  if (SLOT_HINT_PATTERN.test(text) || SLOT_HINT_PATTERN.test(ariaLabel)) {
    score += 2;
  }

  if (!text && SLOT_HINT_PATTERN.test(metadata)) {
    score += 1;
  }

  return score > 0 ? score : Number.NEGATIVE_INFINITY;
}

export function pickBestSlotCandidate(candidates) {
  return [...(candidates || [])]
    .map((candidate, index) => ({
      candidate,
      index: Number.isInteger(candidate.domIndex) ? candidate.domIndex : index,
      score: scoreSlotCandidate(candidate)
    }))
    .filter((entry) => Number.isFinite(entry.score))
    .sort((left, right) => right.score - left.score || left.index - right.index)
    .map((entry) => entry.candidate)[0] || null;
}

// After clicking "Book your appointment", a real reservation advances the workflow to
// the order-summary / payment step (the URL changes away from /appointment-booking/).
// The authoritative signal is the URL — page TEXT alone is unreliable because the
// workflow breadcrumb shows "Order summary" / "Payment" on EVERY step, including the
// plain booking page. So text signals only count once we've left the booking page.
const BOOKING_CONFIRMED_URL_PATTERN = /order-summary|\/payment|checkout|application-summary/i;
const BOOKING_PAGE_URL_MARKER = "appointment-booking";
const BOOKING_CONFIRMED_TEXT_PATTERNS = [
  "proceed with payment",
  "complete your payment",
  "appointment reserved",
  "your appointment is reserved",
  "continue to the next step"
];
// If we bounce to one of these, the booking clearly failed.
const BOOKING_FAILED_TEXT_PATTERNS = [
  "we currently don’t have any appointment slots available",
  "no slots are currently available",
  "slot unavailable",
  "no longer available",
  "session expired"
];

export function classifyBookingConfirmation(url, pageText) {
  const lowerUrl = String(url || "").toLowerCase();
  const stillOnBookingPage = lowerUrl.includes(BOOKING_PAGE_URL_MARKER);

  // Authoritative: the workflow advanced to a different (order/payment) URL.
  const urlMatch = lowerUrl.match(BOOKING_CONFIRMED_URL_PATTERN);
  if (urlMatch && !stillOnBookingPage) {
    return { confirmed: true, signal: `advanced-to-${urlMatch[0]}` };
  }

  const lowerText = String(pageText || "").toLowerCase();

  const failText = BOOKING_FAILED_TEXT_PATTERNS.find((pattern) => lowerText.includes(pattern));
  if (failText) {
    return { confirmed: false, signal: `failed:${failText}` };
  }

  // Text signals only count once we've actually left the booking page (otherwise the
  // breadcrumb produces false positives).
  if (!stillOnBookingPage) {
    const confirmText = BOOKING_CONFIRMED_TEXT_PATTERNS.find((pattern) => lowerText.includes(pattern));
    if (confirmText) {
      return { confirmed: true, signal: `confirmation-text:${confirmText}` };
    }
  }

  return { confirmed: false, signal: "no-confirmation-signal" };
}
