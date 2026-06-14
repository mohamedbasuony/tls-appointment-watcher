import { getOrCreatePage, launchPersistentWhatsAppBrowser } from "../browser.js";
import { sleep } from "../utils.js";

export async function openWhatsAppWebLogin(config) {
  const context = await launchPersistentWhatsAppBrowser(config);
  const page = await getOrCreatePage(context);

  await page.goto("https://web.whatsapp.com/", { waitUntil: "domcontentloaded" });
  await page.waitForEvent("close");
  await context.close();
}

async function ensureLoggedIn(page) {
  await page.goto("https://web.whatsapp.com/", { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(3000);

  const qrVisible = await page.locator('canvas[aria-label*="Scan"], [data-ref]').count().catch(() => 0);
  if (qrVisible) {
    throw new Error("WhatsApp Web is not logged in. Open the persistent profile and scan the QR code first.");
  }
}

export async function sendWhatsAppWebAlert(config, message, recipients) {
  const context = await launchPersistentWhatsAppBrowser(config);

  try {
    const page = await getOrCreatePage(context);
    await ensureLoggedIn(page);

    const results = [];
    for (const recipient of recipients) {
      const encodedMessage = encodeURIComponent(message);
      const targetUrl = `https://web.whatsapp.com/send?phone=${encodeURIComponent(recipient)}&text=${encodedMessage}`;
      await page.goto(targetUrl, { waitUntil: "domcontentloaded" });
      await page.waitForTimeout(4000);

      const sendButton = page.locator('[data-testid="send"], span[data-icon="send"]').first();
      if (!(await sendButton.count())) {
        throw new Error(`WhatsApp Web send button not found for recipient ${recipient}.`);
      }

      await sendButton.click();
      await sleep(1500);
      results.push({ to: recipient, status: "sent" });
    }

    return results;
  } finally {
    await context.close();
  }
}
