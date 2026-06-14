import test from "node:test";
import assert from "node:assert/strict";
import { listTelegramChats, readTelegramStopSignal, sendTelegramAlert } from "../src/notifications/telegram.js";

test("listTelegramChats deduplicates chats from updates", async () => {
  const originalFetch = global.fetch;

  global.fetch = async () => ({
    ok: true,
    async json() {
      return {
        ok: true,
        result: [
          {
            update_id: 1,
            message: {
              text: "/start",
              chat: { id: 123, type: "private", first_name: "Mai", username: "mai_user" }
            }
          },
          {
            update_id: 2,
            message: {
              text: "hello",
              chat: { id: 123, type: "private", first_name: "Mai", username: "mai_user" }
            }
          }
        ]
      };
    }
  });

  try {
    const chats = await listTelegramChats({
      alerts: {
        telegram: {
          botToken: "token"
        }
      }
    });

    assert.equal(chats.length, 1);
    assert.equal(chats[0].chat_id, "123");
    assert.equal(chats[0].latest_text, "hello");
  } finally {
    global.fetch = originalFetch;
  }
});

test("sendTelegramAlert fails clearly without chat id", async () => {
  await assert.rejects(
    () =>
      sendTelegramAlert(
        {
          alerts: {
            telegram: {
              botToken: "token",
              chatId: "",
              parseMode: ""
            }
          }
        },
        "test"
      ),
    /Telegram chat id is missing/
  );
});

test("readTelegramStopSignal only stops on new stop message from target chat", async () => {
  const originalFetch = global.fetch;

  global.fetch = async () => ({
    ok: true,
    async json() {
      return {
        ok: true,
        result: [
          {
            update_id: 10,
            message: {
              text: "hello",
              chat: { id: 111, type: "private" }
            }
          },
          {
            update_id: 11,
            message: {
              text: "STOP",
              chat: { id: 123, type: "private" }
            }
          }
        ]
      };
    }
  });

  try {
    const result = await readTelegramStopSignal(
      {
        alerts: {
          telegram: {
            botToken: "token"
          }
        }
      },
      "123",
      9
    );

    assert.equal(result.stopRequested, true);
    assert.equal(result.maxUpdateId, 11);
  } finally {
    global.fetch = originalFetch;
  }
});
