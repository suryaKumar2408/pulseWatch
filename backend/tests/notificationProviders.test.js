'use strict';

const crypto = require('crypto');
const {
  EmailProvider,
  WebhookProvider,
  SlackProvider,
  TelegramProvider,
} = require('../src/notifications/providers');

const success = (status = 200) => ({ status, ok: status >= 200 && status < 300 });

describe('notification providers', () => {
  it('sends email API requests through safeFetch', async () => {
    const safeFetch = jest.fn().mockResolvedValue(success(202));
    const provider = new EmailProvider({
      safeFetch,
      apiUrl: 'https://mail.example/api/send',
      apiKey: 'mail-api-secret',
    });

    await provider.send({
      recipient: 'ops@example.com',
      subject: 'Alert',
      body: 'Service is down',
    });

    expect(safeFetch).toHaveBeenCalledWith(
      'https://mail.example/api/send',
      expect.objectContaining({
        method: 'POST',
        timeoutMs: 5000,
        headers: expect.objectContaining({ Authorization: 'Bearer mail-api-secret' }),
        body: JSON.stringify({ to: 'ops@example.com', subject: 'Alert', text: 'Service is down' }),
      }),
    );
  });

  it('does not expose an invalid email recipient in provider errors', async () => {
    const provider = new EmailProvider({ safeFetch: jest.fn() });

    await expect(provider.send({
      recipient: 'private-recipient',
      subject: 'Alert',
      body: 'Service is down',
    })).rejects.toMatchObject({ message: 'Invalid email recipient' });
  });

  it('rejects line breaks in email recipient and subject headers before delivery', async () => {
    const sendMail = jest.fn();
    const provider = new EmailProvider({ sendMail });

    await expect(provider.send({
      recipient: 'ops@example.com\r\nBcc: attacker@example.com',
      subject: 'Alert',
      body: 'Service is down',
    })).rejects.toThrow('Invalid email recipient');

    await expect(provider.send({
      recipient: 'ops@example.com',
      subject: 'Alert\r\nBcc: attacker@example.com',
      body: 'Service is down',
    })).rejects.toThrow('Invalid email subject');

    expect(sendMail).not.toHaveBeenCalled();
  });

  it('sends signed webhook requests through safeFetch', async () => {
    const safeFetch = jest.fn().mockResolvedValue(success(202));
    const provider = new WebhookProvider({ safeFetch });

    await provider.send({
      recipient: 'https://receiver.example/hook',
      signingSecret: 'test-signing-secret',
      subject: 'Service alert',
      body: 'The service is down',
      metadata: { event: 'MONITOR_DOWN' },
    });

    const [url, options] = safeFetch.mock.calls[0];
    const timestamp = options.headers['X-PulseWatch-Timestamp'];
    const expected = crypto
      .createHmac('sha256', 'test-signing-secret')
      .update(`${timestamp}.${options.body}`)
      .digest('hex');
    expect(url).toBe('https://receiver.example/hook');
    expect(options.timeoutMs).toBe(5000);
    expect(options.sensitiveHeaders).toEqual([
      'X-PulseWatch-Timestamp',
      'X-PulseWatch-Signature',
    ]);
    expect(options.headers['X-PulseWatch-Signature']).toBe(`sha256=${expected}`);
  });

  it('times out at five seconds and retries a network timeout once', async () => {
    const timeout = Object.assign(new Error('Request timed out'), { code: 'TIMEOUT' });
    const safeFetch = jest.fn().mockRejectedValue(timeout);
    const provider = new WebhookProvider({ safeFetch });

    await expect(provider.send({
      recipient: 'https://receiver.example/hook',
      signingSecret: 'signing-secret',
      subject: 'Alert',
      body: 'Body',
    })).rejects.toMatchObject({ code: 'TIMEOUT' });

    expect(safeFetch).toHaveBeenCalledTimes(2);
    expect(safeFetch).toHaveBeenNthCalledWith(
      1,
      'https://receiver.example/hook',
      expect.objectContaining({ timeoutMs: 5000 }),
    );
  });

  it('retries one 5xx response but does not retry a 4xx response', async () => {
    const retryableFetch = jest.fn()
      .mockResolvedValueOnce(success(503))
      .mockResolvedValueOnce(success(204));
    const provider = new WebhookProvider({ safeFetch: retryableFetch });

    await provider.send({
      recipient: 'https://receiver.example/hook',
      signingSecret: 'signing-secret',
      subject: 'Alert',
      body: 'Body',
    });
    expect(retryableFetch).toHaveBeenCalledTimes(2);

    const rejectedFetch = jest.fn().mockResolvedValue(success(429));
    await expect(new WebhookProvider({ safeFetch: rejectedFetch }).send({
      recipient: 'https://receiver.example/hook',
      signingSecret: 'signing-secret',
      subject: 'Alert',
      body: 'Body',
    })).rejects.toThrow(/HTTP 429/);
    expect(rejectedFetch).toHaveBeenCalledTimes(1);
  });

  it('retries once after a network error', async () => {
    const networkError = Object.assign(new Error('Connection refused'), { code: 'ECONNREFUSED' });
    const safeFetch = jest.fn()
      .mockRejectedValueOnce(networkError)
      .mockResolvedValueOnce(success());

    await new WebhookProvider({ safeFetch }).send({
      recipient: 'https://receiver.example/hook',
      signingSecret: 'signing-secret',
      subject: 'Alert',
      body: 'Body',
    });

    expect(safeFetch).toHaveBeenCalledTimes(2);
  });

  it('rejects Slack URLs outside the exact secure Slack hook host before sending', async () => {
    const safeFetch = jest.fn();
    const provider = new SlackProvider({ safeFetch });

    await expect(provider.send({
      recipient: 'https://hooks.slack.com.evil.example/services/a/b/c',
      subject: 'Alert',
      body: 'Body',
    })).rejects.toThrow(/Slack/i);

    expect(safeFetch).not.toHaveBeenCalled();
  });

  it('sends Slack alert text with Markdown formatting disabled', async () => {
    const safeFetch = jest.fn().mockResolvedValue(success());
    const provider = new SlackProvider({ safeFetch });

    await provider.send({
      recipient: 'https://hooks.slack.com/services/T000/B000/secret',
      subject: '*Not formatting*',
      body: '<script>alert(1)</script>',
    });

    expect(JSON.parse(safeFetch.mock.calls[0][1].body)).toEqual({
      text: '*Not formatting*\n<script>alert(1)</script>',
      mrkdwn: false,
    });
  });

  it('sends Telegram alerts as plain text using the environment bot token', async () => {
    const safeFetch = jest.fn().mockResolvedValue(success());
    const provider = new TelegramProvider({ safeFetch, botToken: 'telegram-token' });

    await provider.send({
      recipient: '12345',
      subject: '<Alert & "check">',
      body: 'Value < 3 & > 1',
    });

    const [url, options] = safeFetch.mock.calls[0];
    expect(url).toBe('https://api.telegram.org/bottelegram-token/sendMessage');
    const payload = JSON.parse(options.body);
    expect(payload.chat_id).toBe('12345');
    expect(payload.parse_mode).toBeUndefined();
    expect(payload.text).toContain('<Alert & "check">');
    expect(payload.text).toContain('Value < 3 & > 1');
    expect(options.body).not.toContain('telegram-token');
  });
});
