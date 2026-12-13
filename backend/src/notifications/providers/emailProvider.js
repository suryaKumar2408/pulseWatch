'use strict';

const BaseNotificationProvider = require('./baseProvider');
const { safeFetch } = require('../../net/safeFetch');
const { requestWithRetry, operationWithRetry } = require('./requestWithRetry');

/**
 * Email Notification Provider
 * Delivers alerts to user email addresses.
 */
class EmailProvider extends BaseNotificationProvider {
  constructor(options = {}) {
    super('EMAIL');
    this.sendMailFn = options.sendMail ?? null;
    this.safeFetch = options.safeFetch ?? safeFetch;
    this.apiUrl = options.apiUrl ?? process.env.EMAIL_API_URL;
    this.apiKey = options.apiKey ?? process.env.EMAIL_API_KEY;
  }

  async send(payload) {
    const { recipient, subject, body, metadata } = payload;

    if (typeof recipient !== 'string' || !recipient.includes('@') || /[\r\n]/.test(recipient)) {
      throw new Error('Invalid email recipient');
    }
    if (typeof subject !== 'string' || /[\r\n]/.test(subject)) {
      throw new Error('Invalid email subject');
    }

    if (process.env.NODE_ENV === 'test' && typeof this.sendMailFn === 'function') {
      const result = await operationWithRetry(({ signal }) => this.sendMailFn({
        recipient,
        subject,
        body,
        metadata,
        signal,
      }));
      return { success: true, response: result };
    }

    if (this.apiUrl) {
      const headers = { 'Content-Type': 'application/json' };
      if (this.apiKey) headers.Authorization = `Bearer ${this.apiKey}`;
      const response = await requestWithRetry(this.safeFetch, this.apiUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify({ to: recipient, subject, text: body }),
      });
      return { success: true, response: { status: response.status } };
    }

    if (process.env.NODE_ENV === 'test') {
      return { success: true, response: { simulated: true } };
    }

    throw new Error('Email delivery is not configured');
  }
}

module.exports = EmailProvider;
