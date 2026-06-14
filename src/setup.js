// Interactive first-run setup. Walks the user through creating a Telegram bot via
// @BotFather, capturing recipient chat IDs, and pointing the watcher at their
// TLScontact "Appointment booking" page — then writes everything to .env. No TLS
// password is ever stored: login happens manually in the browser when you run the watcher.
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, "..");
const ENV_PATH = path.join(projectRoot, ".env");
const ENV_EXAMPLE_PATH = path.join(projectRoot, ".env.example");

function ask(rl, question) {
  return new Promise((resolve) => rl.question(question, (answer) => resolve(answer.trim())));
}

// Load .env as an array of lines (seeded from .env.example on first run).
function loadEnvLines() {
  if (!fs.existsSync(ENV_PATH)) {
    fs.copyFileSync(fs.existsSync(ENV_EXAMPLE_PATH) ? ENV_EXAMPLE_PATH : "/dev/null", ENV_PATH);
  }
  return fs.readFileSync(ENV_PATH, "utf8").split("\n");
}

// Replace `KEY=...` in place, or append it if not present. Matches the full `KEY=` prefix
// so e.g. TELEGRAM_CHAT_ID never collides with TELEGRAM_CHAT_IDS.
function setEnvValue(lines, key, value) {
  const prefix = `${key}=`;
  const index = lines.findIndex((line) => line.startsWith(prefix));
  if (index >= 0) {
    lines[index] = prefix + value;
  } else {
    lines.push(prefix + value);
  }
  return lines;
}

async function telegramApi(token, method, payload = {}) {
  try {
    const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    return await response.json();
  } catch (error) {
    return { ok: false, description: error.message };
  }
}

async function configureTelegram(rl, lines) {
  console.log("STEP 1/3 — Create your Telegram alert bot\n");
  console.log("  1. Open Telegram and start a chat with @BotFather");
  console.log("  2. Send /newbot and follow the prompts (choose a name, then a username)");
  console.log("  3. BotFather sends you a token that looks like 123456789:ABCdef...\n");

  let token = "";
  let me = null;
  while (!me) {
    token = await ask(rl, "  Paste your bot token: ");
    if (!token) {
      console.log("  (the token can't be empty)\n");
      continue;
    }
    const result = await telegramApi(token, "getMe");
    if (result.ok) {
      me = result.result;
      console.log(`  ✓ Connected to @${me.username}\n`);
    } else {
      console.log(`  ✗ That token didn't work (${result.description || "unknown error"}). Try again.\n`);
    }
  }

  console.log("STEP 2/3 — Choose who receives the alerts\n");
  console.log(`  Open your bot (@${me.username}) in Telegram and tap START (or send any message).`);
  console.log("  If others should also get alerts, have each of them do the same now.\n");

  let chatIds = [];
  while (chatIds.length === 0) {
    await ask(rl, "  Press Enter once everyone has messaged the bot... ");
    const updates = await telegramApi(token, "getUpdates", { allowed_updates: ["message"] });
    const recipients = new Map();
    for (const update of (updates.result || [])) {
      const chat = update.message && update.message.chat;
      if (chat && chat.id) {
        const label = [chat.first_name, chat.last_name].filter(Boolean).join(" ") || chat.username || chat.title || "";
        recipients.set(String(chat.id), label);
      }
    }
    if (recipients.size === 0) {
      console.log("  ✗ No messages seen yet. Tap START in the bot chat, then press Enter again.\n");
      continue;
    }
    chatIds = [...recipients.keys()];
    console.log("  ✓ Recipients found:");
    for (const [id, label] of recipients) {
      console.log(`     • ${label || "(no name)"} — chat id ${id}`);
    }
    console.log("");
  }

  setEnvValue(lines, "ALERT_PROVIDER", "telegram");
  setEnvValue(lines, "TELEGRAM_BOT_TOKEN", token);
  setEnvValue(lines, "TELEGRAM_CHAT_IDS", chatIds.join(","));
  setEnvValue(lines, "TELEGRAM_CHAT_ID", chatIds[0]);
  return { token, chatIds };
}

async function configureTarget(rl, lines) {
  console.log("STEP 3/3 — Point the watcher at your appointment page\n");
  console.log("  In your normal browser, log in to TLScontact, start/open an application, and");
  console.log("  go to the 'Appointment booking' step. Copy the URL from the address bar.");
  console.log("  It looks like:");
  console.log("    https://<centre>.tlscontact.com/workflow/appointment-booking/<centre>/<id>\n");

  let appointmentUrl = "";
  while (!appointmentUrl) {
    const value = await ask(rl, "  Paste the Appointment booking URL: ");
    if (/^https?:\/\/[^/]+\.tlscontact\.com\/.*appointment-booking/.test(value)) {
      appointmentUrl = value;
    } else {
      console.log("  ✗ That doesn't look like an appointment-booking URL. Try again.\n");
    }
  }

  const baseUrl = `${new URL(appointmentUrl).origin}/en-us`;
  setEnvValue(lines, "TLS_APPOINTMENT_URL", appointmentUrl);
  setEnvValue(lines, "TLS_BASE_URL", baseUrl);
  console.log("");
}

export async function runSetup() {
  console.log("\n========================================");
  console.log("  Appointment Watcher — Setup");
  console.log("========================================\n");

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    const lines = loadEnvLines();
    const { token, chatIds } = await configureTelegram(rl, lines);
    await configureTarget(rl, lines);

    fs.writeFileSync(ENV_PATH, lines.join("\n"));
    console.log("  ✓ Settings saved to .env\n");

    const test = await telegramApi(token, "sendMessage", {
      chat_id: chatIds[0],
      text: "✅ Setup complete — the appointment watcher will send your alerts here."
    });
    console.log(test.ok ? "  ✓ Sent a test message — check your Telegram.\n" : "  (Couldn't send a test message, but settings are saved.)\n");

    console.log("========================================");
    console.log("  All set! Start watching with:");
    console.log("    npm run watch");
    console.log("");
    console.log("  A browser window will open — log in to TLScontact and solve");
    console.log("  the CAPTCHA there once. Then it watches and alerts you automatically.");
    console.log("========================================\n");
  } finally {
    rl.close();
  }
}
