import { describe, expect, it } from 'vitest';
import { getNearestSslExpiryDays, getSslDisplay } from './ssl.js';

describe('ssl display helper', () => {
  it('formats all explicit SSL statuses for monitor cards', () => {
    expect(getSslDisplay({ url: 'https://a.test', certificateInfo: { status: 'VALID', daysRemaining: 45 } }).cardText)
      .toBe('SSL · 45 days');
    expect(getSslDisplay({ url: 'https://a.test', certificateInfo: { status: 'EXPIRING_SOON', daysRemaining: 6 } }).cardText)
      .toBe('SSL · Expiring in 6 days');
    expect(getSslDisplay({ url: 'https://a.test', certificateInfo: { status: 'EXPIRING_SOON', daysRemaining: 1 } }).cardText)
      .toBe('SSL · Expiring in 1 day');
    expect(getSslDisplay({ url: 'https://a.test', certificateInfo: { status: 'EXPIRED', daysRemaining: -2 } }).cardText)
      .toBe('SSL · Expired');
    expect(getSslDisplay({ url: 'https://a.test', certificateInfo: { status: 'INVALID', daysRemaining: 30 } }).cardText)
      .toBe('SSL · Invalid');
    expect(getSslDisplay({ url: 'https://a.test', certificateInfo: { status: 'CHECK_FAILED', error: 'Timeout' } }).cardText)
      .toBe('SSL · Check failed');
    expect(getSslDisplay({ url: 'https://a.test', certificateInfo: null }).cardText)
      .toBe('SSL · Not checked');
    expect(getSslDisplay({ url: 'http://a.test', certificateInfo: { status: 'NOT_APPLICABLE' } }).status)
      .toBe('NOT_APPLICABLE');
  });

  it('computes nearest SSL expiry across HTTPS monitors only', () => {
    const monitors = [
      { url: 'https://a.test', certificateInfo: { status: 'VALID', daysRemaining: 45 } },
      { url: 'https://b.test', certificateInfo: { status: 'EXPIRING_SOON', daysRemaining: 6 } },
      { url: 'http://c.test', certificateInfo: { status: 'NOT_APPLICABLE', daysRemaining: 1 } },
      { url: 'https://d.test', certificateInfo: { status: 'CHECK_FAILED', daysRemaining: null } },
    ];
    expect(getNearestSslExpiryDays(monitors)).toBe(6);
    expect(getNearestSslExpiryDays([{ url: 'http://only-http.test' }])).toBeNull();
  });
});
