import { getTelegramBotMe, listTelegramChats, readTelegramStopSignal, sendTelegramAlert } from "./telegram.js";
import { sendMetaWhatsAppAlert } from "./meta-whatsapp.js";
import { sendWhatsAppWebAlert } from "./whatsapp-web.js";

export async function sendAlert(config, message) {
  const recipients = config.alerts.recipients;

  if (config.alerts.provider === "telegram") {
    return sendTelegramAlert(config, message);
  }

  if (config.alerts.provider === "meta") {
    if (!recipients.length) {
      throw new Error("No alert recipients configured. Set ALERT_RECIPIENTS in .env.");
    }
    return sendMetaWhatsAppAlert(config, message, recipients);
  }

  if (config.alerts.provider === "web") {
    if (!recipients.length) {
      throw new Error("No alert recipients configured. Set ALERT_RECIPIENTS in .env.");
    }
    return sendWhatsAppWebAlert(config, message, recipients);
  }

  throw new Error(`Unsupported alert provider: ${config.alerts.provider}`);
}

export async function inspectTelegramBot(config) {
  const [me, chats] = await Promise.all([
    getTelegramBotMe(config),
    listTelegramChats(config)
  ]);

  return { me, chats };
}

export async function checkTelegramStopSignal(config, chatId, lastUpdateId) {
  return readTelegramStopSignal(config, chatId, lastUpdateId);
}
