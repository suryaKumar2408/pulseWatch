'use strict';

const { validateEnvironment } = require('../src/config/envSchema');

describe('startup environment validation', () => {
  const validEnvironment = {
    NODE_ENV: 'production',
    DATABASE_URL: 'postgresql://pulsewatch:secret@postgres:5432/pulsewatch',
    REDIS_URL: 'redis://redis:6379',
    JWT_SECRET: 'aB3dE7gH2kM5pQ9sV4xZ8cN1rT6wY0uL',
    VAULT_KEYS: JSON.stringify({ key1: Buffer.alloc(32, 1).toString('base64') }),
    VAULT_CURRENT_KEY_ID: 'key1',
  };

  it('parses valid settings and applies schema defaults', () => {
    const config = validateEnvironment(validEnvironment);

    expect(config.NODE_ENV).toBe('production');
    expect(config.PORT).toBe(3000);
    expect(config.JWT_EXPIRES_IN).toBe('15m');
  });

  it('reports all missing and invalid required settings together', () => {
    expect(() => validateEnvironment({
      NODE_ENV: 'invalid',
      DATABASE_URL: 'not-a-database-url',
      REDIS_URL: '',
    })).toThrow(/NODE_ENV[\s\S]*DATABASE_URL[\s\S]*REDIS_URL[\s\S]*JWT_SECRET/);
  });

  it('fails startup validation when the vault key configuration is missing', () => {
    const environment = { ...validEnvironment };
    delete environment.VAULT_KEYS;
    delete environment.VAULT_CURRENT_KEY_ID;

    expect(() => validateEnvironment(environment)).toThrow(/VAULT_KEYS[\s\S]*VAULT_CURRENT_KEY_ID/);
  });

  it('requires the current vault key id to exist in VAULT_KEYS', () => {
    expect(() => validateEnvironment({
      ...validEnvironment,
      VAULT_CURRENT_KEY_ID: 'not-configured',
    })).toThrow(/VAULT_CURRENT_KEY_ID must match an id in VAULT_KEYS/);
  });
});
