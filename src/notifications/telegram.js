function buildTelegramApiBase(botToken) {
  return `https://api.telegram.org/bot${botToken}`;
}

async function telegramRequest(botToken, method, payload = {}) {
  if (!botToken) {
    throw new Error("Telegram bot token is missing. Set TELEGRAM_BOT_TOKEN in .env.");
  }

  const response = await fetch(`${buildTelegramApiBase(botToken)}/${method}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json"
    },
    body: JSON.stringify(payload)
  });

  const data = await response.json().catch(() => null);
  if (!response.ok || !data?.ok) {
    throw new Error(`Telegram API ${method} failed: ${response.status} ${JSON.stringify(data)}`);
  }

  return data.result;
}

export async function getTelegramBotMe(config) {
  return telegramRequest(config.alerts.telegram.botToken, "getMe");
}

export async function getTelegramUpdates(config, options = {}) {
  const payload = {
    timeout: 0,
    allowed_updates: ["message"]
  };

  if (options.offset != null) {
    payload.offset = options.offset;
  }

  return telegramRequest(config.alerts.telegram.botToken, "getUpdates", payload);
}

export async function listTelegramChats(config) {
  const updates = await getTelegramUpdates(config);
  const deduped = new Map();

  for (const update of updates) {
    const chat = update?.message?.chat;
    if (!chat?.id) {
      continue;
    }

    deduped.set(String(chat.id), {
      chat_id: String(chat.id),
      type: chat.type,
      title: chat.title || "",
      username: chat.username || "",
      first_name: chat.first_name || "",
      last_name: chat.last_name || "",
      latest_text: update?.message?.text || "",
      update_id: update.update_id
    });
  }

  return Array.from(deduped.values());
}

export async function readTelegramStopSignal(config, chatId, lastUpdateId) {
  const normalizedChatId = String(chatId || "");
  const offset = typeof lastUpdateId === "number" ? lastUpdateId + 1 : undefined;
  const updates = await getTelegramUpdates(config, { offset });
  let maxUpdateId = typeof lastUpdateId === "number" ? lastUpdateId : null;
  let stopRequested = false;

  for (const update of updates) {
    if (typeof update.update_id === "number") {
      maxUpdateId = maxUpdateId == null ? update.update_id : Math.max(maxUpdateId, update.update_id);
    }

    const message = update?.message;
    if (!message?.chat?.id) {
      continue;
    }

    if (String(message.chat.id) !== normalizedChatId) {
      continue;
    }

    if (String(message.text || "").trim().toLowerCase() === "stop") {
      stopRequested = true;
    }
  }

  return { stopRequested, maxUpdateId };
}

export async function sendTelegramAlert(config, message) {
  const { botToken, chatId, chatIds, parseMode } = config.alerts.telegram;
  const recipients = Array.from(new Set([...(chatIds || []), chatId].map((value) => String(value || "").trim()).filter(Boolean)));

  if (!recipients.length) {
    throw new Error("Telegram chat id is missing. Send a message to your bot, run `npm run telegram:chat`, and set TELEGRAM_CHAT_ID or TELEGRAM_CHAT_IDS.");
  }

  const requests = recipients.map((recipientChatId) => {
    const payload = {
      chat_id: recipientChatId,
      text: message,
      disable_web_page_preview: true
    };

    if (parseMode) {
      payload.parse_mode = parseMode;
    }

    return telegramRequest(botToken, "sendMessage", payload);
  });

  return Promise.all(requests);
}
