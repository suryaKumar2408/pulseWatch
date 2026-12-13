'use strict';

const BaseNotificationProvider = require('./baseProvider');
const logger = require('../../lib/logger');
const { safeFetch } = require('../../net/safeFetch');

/**
 * Webhook Notification Provider
 * Delivers alerts via HTTP POST JSON webhooks.
 */
class WebhookProvider extends BaseNotificationProvider {
  constructor(options = {}) {
    super('WEBHOOK');
    this.safeFetch = options.safeFetch ?? safeFetch;
    this.request = options.fetch;
    this.resolve = options.resolve;
    this.timeoutMs = options.timeoutMs ?? 5000;
  }

  async send(payload) {
    const { recipient: webhookUrl, subject, body, metadata } = payload;

    if (!webhookUrl || typeof webhookUrl !== 'string') {
      throw new Error('Invalid webhook URL');
    }

    try {
      const response = await this.safeFetch(webhookUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          event: metadata?.event,
          subject,
          body,
          metadata,
          timestamp: new Date().toISOString(),
        }),
        timeoutMs: this.timeoutMs,
        _request: this.request,
        resolve: this.resolve,
      });

      if (!response.ok) {
        throw new Error(`Webhook endpoint returned HTTP ${response.status}`);
      }

      logger.info({ status: response.status }, 'Webhook notification delivered');

      return {
        success: true,
        response: { status: response.status },
      };
    } catch (error) {
      if (['BLOCKED_ADDRESS', 'BLOCKED_PORT'].includes(error.code)) throw new Error('Webhook URL rejected by SSRF policy');
      if (error.code === 'INVALID_URL') throw new Error('Invalid webhook URL');
      throw error;
    }
  }
}

module.exports = WebhookProvider;
