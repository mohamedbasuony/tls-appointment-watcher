import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, "..");

function parseBoolean(value, fallback = false) {
  if (value == null || value === "") {
    return fallback;
  }

  return ["1", "true", "yes", "on"].includes(String(value).trim().toLowerCase());
}

function parseInteger(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function parseCsv(value) {
  if (!value) {
    return [];
  }

  return value
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

function resolveProjectPath(value, fallback) {
  const resolvedValue = value || fallback;
  return path.isAbsolute(resolvedValue)
    ? resolvedValue
    : path.resolve(projectRoot, resolvedValue);
}

export function loadConfig() {
  const baseUrl = process.env.TLS_BASE_URL || "https://legalization-de.tlscontact.com/en-us";
  const appointmentUrl = process.env.TLS_APPOINTMENT_URL || baseUrl;
  const loginUrl = process.env.TLS_LOGIN_URL || new URL("/en-us/login", baseUrl).toString();

  return {
    tls: {
      baseUrl,
      appointmentUrl,
      loginUrl,
      // "legalization" or "visa" — only used to label alerts. Set by `npm run setup`.
      appointmentType: (process.env.TLS_APPOINTMENT_TYPE || "").trim(),
      // If set (e.g. http://127.0.0.1:9222), attach to a Chrome you launched with
      // `npm run chrome` instead of launching one — the legitimate way past Cloudflare.
      cdpUrl: (process.env.TLS_CDP_URL || "").trim(),
      email: process.env.TLS_EMAIL || "",
      password: process.env.TLS_PASSWORD || "",
      pollIntervalMs: parseInteger(process.env.TLS_POLL_INTERVAL_MS, 180000),
      loginRetryBackoffMs: parseInteger(process.env.TLS_LOGIN_RETRY_BACKOFF_MS, 10000),
      browserRestartBackoffMs: parseInteger(process.env.TLS_BROWSER_RESTART_BACKOFF_MS, 15000),
      monitorAllMonths: parseBoolean(process.env.TLS_MONITOR_ALL_MONTHS, false),
      maxMonthScanSteps: parseInteger(process.env.TLS_MAX_MONTH_SCAN_STEPS, 12),
      bookAppointmentWhenFound: parseBoolean(
        process.env.TLS_BOOK_APPOINTMENT_WHEN_FOUND,
        parseBoolean(process.env.TLS_NAVIGATE_TO_CART, false)
      ),
      networkDiagnostics: parseBoolean(process.env.TLS_NETWORK_DIAGNOSTICS, false),
      userDataDir: resolveProjectPath(process.env.TLS_USER_DATA_DIR, "./playwright-profile"),
      headless: parseBoolean(process.env.TLS_HEADLESS, false),
      timeoutMs: parseInteger(process.env.TLS_TIMEOUT_MS, 30000),
      maxNavigationAttempts: parseInteger(process.env.TLS_MAX_NAVIGATION_ATTEMPTS, 1),
      // Default OFF: auto-submitting credentials fights the user's manual login and trips
      // the login CAPTCHA. When logged out, the watcher pauses for manual login instead.
      autoLogin: parseBoolean(process.env.TLS_AUTO_LOGIN, false),
      // Only treat slots strictly BEFORE this date (YYYY-MM-DD) as "found" — for watching
      // for an earlier appointment than one you already hold. Blank = any availability.
      onlyBeforeDate: (process.env.TLS_ONLY_BEFORE_DATE || "").trim(),
      openSlotTextPatterns: parseCsv(process.env.TLS_OPEN_SLOT_TEXT_PATTERNS),
      blockedTextPatterns: parseCsv(process.env.TLS_BLOCKED_TEXT_PATTERNS),
      sessionExpiredTextPatterns: parseCsv(process.env.TLS_SESSION_EXPIRED_TEXT_PATTERNS),
      challengeTextPatterns: parseCsv(process.env.TLS_CHALLENGE_TEXT_PATTERNS),
      openSlotSelectors: parseCsv(process.env.TLS_OPEN_SLOT_SELECTORS),
      challengeSelectors: parseCsv(process.env.TLS_CHALLENGE_SELECTORS),
      sessionExpiredSelectors: parseCsv(process.env.TLS_SESSION_EXPIRED_SELECTORS),
      slotSelectors: parseCsv(process.env.TLS_SLOT_SELECTORS),
      bookButtonSelectors: parseCsv(process.env.TLS_BOOK_BUTTON_SELECTORS),
      paymentSelectors: parseCsv(process.env.TLS_PAYMENT_SELECTORS),
      targetMonthTextPatterns: parseCsv(process.env.TLS_TARGET_MONTH_TEXT_PATTERNS),
      targetMonthSelectors: parseCsv(process.env.TLS_TARGET_MONTH_SELECTORS)
    },
    alerts: {
      recipients: parseCsv(process.env.ALERT_RECIPIENTS),
      screenshotOnEveryPoll: parseBoolean(process.env.ALERT_SCREENSHOT_ON_EVERY_POLL, false),
      onEveryPoll: parseBoolean(process.env.ALERT_ON_EVERY_POLL, false),
      summaryIntervalMs: parseInteger(process.env.ALERT_SUMMARY_INTERVAL_MS, 3600000),
      foundSpamIntervalMs: parseInteger(process.env.ALERT_FOUND_SPAM_INTERVAL_MS, 5000),
      foundSpamMessage: process.env.ALERT_FOUND_SPAM_MESSAGE || "🚨 Appointment slot found — act now!",
      unhealthyIntervalMs: parseInteger(process.env.ALERT_UNHEALTHY_INTERVAL_MS, 900000),
      unhealthyMessage: process.env.ALERT_UNHEALTHY_MESSAGE || "⚠️ The appointment watcher may not be working correctly. Please check it.",
      provider: process.env.ALERT_PROVIDER || process.env.WHATSAPP_PROVIDER || "telegram",
      telegram: {
        botToken: process.env.TELEGRAM_BOT_TOKEN || "",
        chatId: process.env.TELEGRAM_CHAT_ID || "",
        chatIds: parseCsv(process.env.TELEGRAM_CHAT_IDS),
        parseMode: process.env.TELEGRAM_PARSE_MODE || ""
      },
      meta: {
        apiBase: process.env.META_WA_API_BASE || "https://graph.facebook.com/v23.0",
        phoneNumberId: process.env.META_WA_PHONE_NUMBER_ID || "",
        accessToken: process.env.META_WA_ACCESS_TOKEN || "",
        templateName: process.env.META_WA_TEMPLATE_NAME || "",
        templateLanguage: process.env.META_WA_TEMPLATE_LANG || "en_US"
      },
      web: {
        userDataDir: resolveProjectPath(process.env.WHATSAPP_WEB_USER_DATA_DIR, "./whatsapp-profile"),
        headless: parseBoolean(process.env.WHATSAPP_WEB_HEADLESS, false)
      }
    },
    paths: {
      stateFile: resolveProjectPath(process.env.STATE_FILE, "./data/state.json"),
      lockFile: resolveProjectPath(process.env.WATCHER_LOCK_FILE, "./data/watcher.lock"),
      artifactsDir: resolveProjectPath(process.env.ARTIFACTS_DIR, "./artifacts")
    }
  };
}
