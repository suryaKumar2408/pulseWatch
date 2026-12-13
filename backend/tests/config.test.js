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
    })).toThrow(/VAULT_CURRENT_KEY_ID/);
  });

  it('does not disclose environment values in validation errors', () => {
    const markers = [
      'unique-node-env-marker-7f2a',
      'unique-database-url-marker-8b3c',
      'unique-redis-url-marker-9d4e',
      'unique-jwt-secret-marker-1a5f',
    ];
    let message = '';

    try {
      validateEnvironment({
        ...validEnvironment,
        NODE_ENV: markers[0],
        DATABASE_URL: markers[1],
        REDIS_URL: markers[2],
        JWT_SECRET: markers[3],
      });
    } catch (error) {
      message = error.message;
    }

    expect(message).toContain('NODE_ENV');
    expect(message).toContain('DATABASE_URL');
    expect(message).toContain('REDIS_URL');
    expect(message).toContain('JWT_SECRET');
    for (const marker of markers) {
      expect(message).not.toContain(marker);
    }
  });
});
