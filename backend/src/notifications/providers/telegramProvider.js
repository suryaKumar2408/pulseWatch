'use strict';

const BaseNotificationProvider = require('./baseProvider');
const { safeFetch } = require('../../net/safeFetch');
const { requestWithRetry } = require('./requestWithRetry');

class TelegramProvider extends BaseNotificationProvider {
  constructor(options = {}) {
    super('TELEGRAM');
    this.safeFetch = options.safeFetch ?? safeFetch;
    this.botToken = options.botToken ?? process.env.TELEGRAM_BOT_TOKEN;
  }

  async send(payload) {
    if (!this.botToken) throw new Error('Telegram bot token is not configured');
    if (typeof payload.recipient !== 'string' || !payload.recipient) {
      throw new Error('Telegram chat ID is required');
    }

    const response = await requestWithRetry(
      this.safeFetch,
      `https://api.telegram.org/bot${this.botToken}/sendMessage`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: payload.recipient,
          text: `${payload.subject || 'PulseWatch alert'}\n${payload.body || ''}`,
          disable_web_page_preview: true,
        }),
      },
    );
    return { success: true, response: { status: response.status } };
  }
}

module.exports = TelegramProvider;
