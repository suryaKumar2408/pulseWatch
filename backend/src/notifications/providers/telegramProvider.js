'use strict';

const BaseNotificationProvider = require('./baseProvider');
const { safeFetch } = require('../../net/safeFetch');
const { requestWithRetry } = require('./requestWithRetry');

function sanitizeTelegramError(error, botToken) {
  let message = String(error?.message || 'Telegram request failed');
  if (botToken) {
    message = message.split(botToken).join('[REDACTED]');
  }
  message = message.replace(/\bbot\d+:[A-Za-z0-9_-]+/gi, 'bot[REDACTED]');
  const sanitized = new Error(message);
  if (error?.code) sanitized.code = error.code;
  return sanitized;
}

function parseTelegramBody(bodyText) {
  if (typeof bodyText !== 'string' || !bodyText.trim()) return null;
  try {
    return JSON.parse(bodyText);
  } catch {
    return null;
  }
}

class TelegramProvider extends BaseNotificationProvider {
  constructor(options = {}) {
    super('TELEGRAM');
    this.safeFetch = options.safeFetch ?? safeFetch;
    this.botToken = options.botToken;
  }

  resolveBotToken() {
    return this.botToken ?? process.env.TELEGRAM_BOT_TOKEN;
  }

  async send(payload) {
    const botToken = this.resolveBotToken();
    if (!botToken) throw new Error('Telegram bot token is not configured');
    if (typeof payload.recipient !== 'string' || !payload.recipient) {
      throw new Error('Telegram chat ID is required');
    }

    const text = payload.subject
      ? `${payload.subject}\n${payload.body || ''}`.trim()
      : String(payload.body || '').trim();

    let response;
    try {
      response = await requestWithRetry(
        this.safeFetch,
        `https://api.telegram.org/bot${botToken}/sendMessage`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chat_id: payload.recipient,
            text,
            disable_web_page_preview: true,
          }),
        },
      );
    } catch (error) {
      throw sanitizeTelegramError(error, botToken);
    }

    const parsed = parseTelegramBody(response?.bodyText);
    if (parsed && parsed.ok === false) {
      const desc = parsed.description || 'Telegram API rejected message';
      throw sanitizeTelegramError(new Error(`Telegram delivery failed: ${desc}`), botToken);
    }

    return { success: true, response: { status: response.status } };
  }
}

module.exports = TelegramProvider;
