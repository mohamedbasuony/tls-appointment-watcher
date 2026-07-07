import { chromium } from "playwright";

const BLANK_PAGE_URLS = new Set([
  "about:blank",
  "chrome://newtab/",
  "chrome://new-tab-page/"
]);

export function isBlankBrowserPage(page) {
  return BLANK_PAGE_URLS.has(page.url());
}

async function preventBlankPopups(context) {
  await context.addInitScript(() => {
    const nativeOpen = window.open;
    window.open = function guardedWindowOpen(url, target, features) {
      const destination = String(url ?? "").trim();
      if (!destination || destination === "about:blank") {
        return null;
      }

      return Reflect.apply(nativeOpen, window, [url, target, features]);
    };
  });
}

// Mask the most common automation signals so a legitimate user booking their own
// appointment is not wrongly flagged as a bot by reCAPTCHA v3 / anti-fraud — which both
// lowers the booking-rejection risk and reduces the session-kill / login-CAPTCHA spiral.
async function applyStealth(context) {
  await context.addInitScript(() => {
    try {
      Object.defineProperty(navigator, "webdriver", { get: () => undefined });
    } catch {}
    try {
      if (!window.chrome) {
        window.chrome = { runtime: {} };
      }
    } catch {}
    try {
      Object.defineProperty(navigator, "languages", { get: () => ["en-US", "en"] });
    } catch {}
    try {
      Object.defineProperty(navigator, "plugins", { get: () => [1, 2, 3, 4, 5] });
    } catch {}
    try {
      const query = navigator.permissions && navigator.permissions.query;
      if (query) {
        navigator.permissions.query = (parameters) =>
          parameters && parameters.name === "notifications"
            ? Promise.resolve({ state: Notification.permission })
            : query.call(navigator.permissions, parameters);
      }
    } catch {}
  });
}

// Attach to a Chrome that YOU launched yourself (via `npm run chrome`) and connect over
// CDP. You pass any "verify you are human" / Cloudflare check in that real browser as a
// human; the watcher just rides the cleared, logged-in session. This is the legitimate way
// to handle sites behind Cloudflare (e.g. the visa site) — no automation flags, no bypass.
async function attachToRunningChrome(config) {
  let browser;
  try {
    browser = await chromium.connectOverCDP(config.tls.cdpUrl);
  } catch (error) {
    throw new Error(
      `Could not connect to Chrome at ${config.tls.cdpUrl}.\n` +
        "Start it first, in another terminal, with:  npm run chrome\n" +
        `(underlying error: ${error.message})`
    );
  }

  const context = browser.contexts()[0];
  if (!context) {
    await browser.close().catch(() => {});
    throw new Error("Connected to Chrome, but it has no open tab. Open a tab in that Chrome window and retry.");
  }

  // Closing the watcher must NOT kill your Chrome — just disconnect Playwright.
  context.close = async () => {
    await browser.close().catch(() => {});
  };
  return context;
}

export async function launchPersistentTlsBrowser(config) {
  if (config.tls.cdpUrl) {
    return attachToRunningChrome(config);
  }

  const launchOptions = {
    // Drop Playwright's automation flags (these set navigator.webdriver and the
    // "controlled by automated software" banner that anti-bot systems look for).
    ignoreDefaultArgs: ["--disable-popup-blocking", "--enable-automation"],
    args: ["--disable-blink-features=AutomationControlled"],
    headless: config.tls.headless,
    viewport: { width: 1440, height: 1100 }
  };

  // Prefer the user's real Google Chrome: a genuine browser build + real GPU is far less
  // likely to be flagged by site bot-protection than Playwright's bundled test Chromium
  // (which advertises software rendering). Fall back to the bundled browser if Chrome
  // isn't installed. (Set TLS_BROWSER_CHANNEL="" in .env to force the bundled Chromium.)
  const channel = process.env.TLS_BROWSER_CHANNEL ?? "chrome";
  let context;
  try {
    context = await chromium.launchPersistentContext(config.tls.userDataDir, channel ? { ...launchOptions, channel } : launchOptions);
  } catch (error) {
    if (!channel) throw error;
    context = await chromium.launchPersistentContext(config.tls.userDataDir, launchOptions);
  }

  await preventBlankPopups(context);
  await applyStealth(context);
  return context;
}

export async function launchPersistentWhatsAppBrowser(config) {
  return chromium.launchPersistentContext(config.alerts.web.userDataDir, {
    headless: config.alerts.web.headless,
    viewport: { width: 1440, height: 1100 }
  });
}

export async function closeStrayBlankPages(context, primaryPage) {
  const closedUrls = [];

  for (const page of context.pages()) {
    if (page === primaryPage || !isBlankBrowserPage(page)) {
      continue;
    }

    const url = page.url();
    await page.close({ runBeforeUnload: false }).catch(() => {});
    closedUrls.push(url);
  }

  return closedUrls;
}

export function guardPrimaryPage(context, primaryPage, onBlankPageClosed = () => {}) {
  const handlePage = async (page) => {
    if (page === primaryPage) {
      return;
    }

    if (!isBlankBrowserPage(page)) {
      return;
    }

    const url = page.url();
    const opener = await page.opener().catch(() => null);
    const openerUrl = opener?.url() || null;
    await page.close({ runBeforeUnload: false }).catch(() => {});
    await onBlankPageClosed({ url, openerUrl });
  };

  context.on("page", handlePage);
  return () => context.removeListener("page", handlePage);
}

export async function getOrCreatePage(context) {
  const pages = context.pages();
  // Prefer an already-open TLScontact tab (important in CDP/attach mode, where you may have
  // the appointment page open and already past the "verify you are human" check).
  const primaryPage =
    pages.find((page) => /tlscontact\.com/i.test(page.url())) ||
    pages.find((page) => !isBlankBrowserPage(page)) ||
    pages[0] ||
    (await context.newPage());
  await closeStrayBlankPages(context, primaryPage);
  return primaryPage;
}
