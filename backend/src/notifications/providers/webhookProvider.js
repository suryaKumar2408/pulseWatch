'use strict';

const BaseNotificationProvider = require('./baseProvider');
const crypto = require('crypto');
const logger = require('../../lib/logger');
const { safeFetch } = require('../../net/safeFetch');
const { requestWithRetry } = require('./requestWithRetry');

function revealSecret(value) {
  if (value && typeof value.withValue === 'function') {
    return value.withValue((secret) => secret);
  }
  return value;
}

function validateWebhookUrl(value) {
  let url;
  try {
    url = new URL(revealSecret(value));
  } catch {
    throw new Error('Invalid webhook URL');
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('Webhook URL must use HTTP or HTTPS and cannot include credentials');
  }
  return url.toString();
}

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
  }

  async send(payload) {
    const { recipient: webhookUrl, subject, body, metadata } = payload;

    if (typeof revealSecret(webhookUrl) !== 'string' || !revealSecret(webhookUrl)) {
      throw new Error('Invalid webhook URL');
    }

    try {
      const url = validateWebhookUrl(webhookUrl);

      const timestamp = Math.floor(Date.now() / 1000).toString();
      const requestBody = JSON.stringify({
        event: metadata?.event,
        subject,
        body,
        metadata,
        timestamp: new Date(Number(timestamp) * 1000).toISOString(),
      });
      const signingSecret = revealSecret(payload.signingSecret);
      const headers = { 'Content-Type': 'application/json' };
      if (typeof signingSecret === 'string' && signingSecret.length > 0) {
        const signature = crypto
          .createHmac('sha256', signingSecret)
          .update(`${timestamp}.${requestBody}`)
          .digest('hex');
        headers['X-PulseWatch-Timestamp'] = timestamp;
        headers['X-PulseWatch-Signature'] = `sha256=${signature}`;
      }

      const response = await requestWithRetry(this.safeFetch, url, {
        method: 'POST',
        headers,
        body: requestBody,
        sensitiveHeaders: ['X-PulseWatch-Timestamp', 'X-PulseWatch-Signature'],
        _request: this.request,
        resolve: this.resolve,
      });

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
module.exports.validateWebhookUrl = validateWebhookUrl;
