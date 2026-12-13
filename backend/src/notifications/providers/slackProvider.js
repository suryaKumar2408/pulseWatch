'use strict';

const BaseNotificationProvider = require('./baseProvider');
const { safeFetch } = require('../../net/safeFetch');
const { requestWithRetry } = require('./requestWithRetry');

function revealSecret(value) {
  if (value && typeof value.withValue === 'function') {
    return value.withValue((secret) => secret);
  }
  return value;
}

function validateSlackHook(value) {
  let url;
  try {
    url = new URL(revealSecret(value));
  } catch {
    throw new Error('Invalid Slack webhook URL');
  }
  if (
    url.protocol !== 'https:'
    || url.hostname !== 'hooks.slack.com'
    || url.username
    || url.password
    || !url.pathname.startsWith('/services/')
  ) {
    throw new Error('Slack webhook URL must use https://hooks.slack.com/services/');
  }
  return url.toString();
}

class SlackProvider extends BaseNotificationProvider {
  constructor(options = {}) {
    super('SLACK');
    this.safeFetch = options.safeFetch ?? safeFetch;
  }

  async send(payload) {
    const url = validateSlackHook(payload.recipient);
    const response = await requestWithRetry(this.safeFetch, url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text: `${payload.subject || 'PulseWatch alert'}\n${payload.body || ''}`,
        mrkdwn: false,
      }),
    });
    return { success: true, response: { status: response.status } };
  }
}

module.exports = SlackProvider;
module.exports.validateSlackHook = validateSlackHook;
