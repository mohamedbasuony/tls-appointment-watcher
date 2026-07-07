import { loadConfig } from "./config.js";
import { Logger } from "./logger.js";
import { inspectTelegramBot, sendAlert } from "./notifications/index.js";
import { openWhatsAppWebLogin } from "./notifications/whatsapp-web.js";
import { acquireProcessLock } from "./process-lock.js";
import { StateStore } from "./state-store.js";
import { inspectCurrentSession, openManualLoginSession, runWatcher } from "./watcher.js";
import { runSetup } from "./setup.js";

// True once Telegram alerts and a target appointment URL are configured.
function isConfigured(config) {
  const telegram = config.alerts.telegram;
  const hasTelegram = Boolean(telegram.botToken && (telegram.chatId || (telegram.chatIds || []).length));
  const hasTarget = Boolean(config.tls.appointmentUrl && /appointment-booking/.test(config.tls.appointmentUrl));
  return hasTelegram && hasTarget;
}

async function main() {
  const command = process.argv[2] || "watch";
  const config = loadConfig();

  if (command === "setup") {
    await runSetup();
    return;
  }
  const logger = new Logger(config.paths.artifactsDir);
  const stateStore = new StateStore(config.paths.stateFile);

  await logger.init();
  await stateStore.load();

  if (command === "login") {
    await openManualLoginSession(config, logger);
    return;
  }

  if (command === "inspect") {
    const result = await inspectCurrentSession(config, logger);
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  if (command === "whatsapp-login") {
    await openWhatsAppWebLogin(config);
    return;
  }

  if (command === "telegram-me") {
    const result = await inspectTelegramBot(config);
    console.log(JSON.stringify(result.me, null, 2));
    return;
  }

  if (command === "telegram-chat") {
    const result = await inspectTelegramBot(config);
    console.log(JSON.stringify(result.chats, null, 2));
    return;
  }

  if (command === "test-notify") {
    const message = `TLS watcher test alert\nProvider: ${config.alerts.provider}\nAppointment URL: ${config.tls.appointmentUrl}`;
    const result = await sendAlert(config, message);
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  if (command === "watch") {
    // First-run: walk the user through setup, then ask them to start again so the new
    // .env is loaded by a fresh process.
    if (!isConfigured(config)) {
      console.log("\n⚠️  Not configured yet — let's set it up first.");
      await runSetup();
      console.log("Configuration saved. Start the watcher now with:  npm run watch\n");
      return;
    }

    const releaseLock = await acquireProcessLock(config.paths.lockFile);

    const notifyLifecycle = async (text) => {
      try {
        await sendAlert(config, text);
      } catch (alertError) {
        logger.log("error", "Lifecycle alert failed to send", { error: alertError.message });
      }
    };

    // Notify on shutdown/crash so the bot going down is never silent.
    // (A hard `kill -9` or power loss cannot be caught — the hourly summary is the
    // backstop heartbeat: no summary = the bot is down.)
    let shuttingDown = false;
    const shutdown = async (reason, exitCode = 0) => {
      if (shuttingDown) {
        return;
      }
      shuttingDown = true;
      logger.log("warn", "Watcher shutting down", { reason, exitCode });
      await notifyLifecycle(
        `🛑 Watcher stopped — no longer checking for appointments.\nReason: ${reason}\nRestart it with: npm run watch`
      );
      await releaseLock().catch(() => {});
      process.exit(exitCode);
    };

    process.on("SIGINT", () => { shutdown("manual stop (Ctrl+C / SIGINT)"); });
    process.on("SIGTERM", () => { shutdown("terminated (kill / SIGTERM)"); });
    process.on("uncaughtException", (error) => {
      logger.log("error", "Uncaught exception", { error: error.message, stack: error.stack });
      shutdown(`crashed (uncaught exception): ${error.message}`, 1);
    });
    process.on("unhandledRejection", (reason) => {
      const message = reason instanceof Error ? reason.message : String(reason);
      logger.log("error", "Unhandled rejection", { error: message });
      shutdown(`crashed (unhandled promise rejection): ${message}`, 1);
    });

    await notifyLifecycle(
      `▶️ Watcher started — checking for ${config.tls.appointmentType || "appointment"} slots every ${Math.round(config.tls.pollIntervalMs / 1000)}s.\n` +
        "You'll get an alert when a slot is found, an hourly summary, and a stop alert if it ever goes down."
    );

    try {
      await runWatcher(config, logger, stateStore);
      await shutdown("watch loop ended (clean exit)", 0);
    } catch (error) {
      logger.log("error", "Watcher failed", { error: error.message, stack: error.stack });
      await shutdown(`crashed: ${error.message}`, 1);
    } finally {
      await releaseLock().catch(() => {});
    }
    return;
  }

  throw new Error(`Unknown command: ${command}`);
}

main().catch((error) => {
  console.error(error.stack || error.message);
  process.exitCode = 1;
});
