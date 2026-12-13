'use strict';

const { validateEnvironment } = require('../src/config/envSchema');

describe('startup environment validation', () => {
  const validEnvironment = {
    NODE_ENV: 'production',
    DATABASE_URL: 'postgresql://pulsewatch:secret@postgres:5432/pulsewatch',
    REDIS_URL: 'redis://redis:6379',
    JWT_SECRET: require('crypto').randomBytes(32).toString('hex'),
    VAULT_KEYS: JSON.stringify({ key1: Buffer.alloc(32, 1).toString('base64') }),
    VAULT_CURRENT_KEY_ID: 'key1',
  };

  it('parses valid settings and applies schema defaults', () => {
    const config = validateEnvironment(validEnvironment);

    expect(config.NODE_ENV).toBe('production');
    expect(config.PORT).toBe(3000);
    expect(config.JWT_EXPIRES_IN).toBe('15m');
    expect(config.MAX_CLIENTS_PER_WORKSPACE).toBe(25);
    expect(config.MAX_MONITORS_PER_WORKSPACE).toBe(100);
    expect(config.MIN_MONITOR_INTERVAL_SECONDS).toBe(30);
    expect(config.MAX_MEMBERS_PER_WORKSPACE).toBe(10);
    expect(config.WORKSPACE_REQUEST_LIMIT).toBe(300);
  });

  it('accepts environment overrides for safety limits and parses platform admin IDs', () => {
    const config = validateEnvironment({
      ...validEnvironment,
      MAX_CLIENTS_PER_WORKSPACE: '8',
      MAX_MONITORS_PER_WORKSPACE: '42',
      MIN_MONITOR_INTERVAL_SECONDS: '90',
      MAX_MEMBERS_PER_WORKSPACE: '5',
      WORKSPACE_REQUEST_LIMIT: '250',
      PLATFORM_ADMIN_USER_IDS: 'admin-a, admin-b',
    });

    expect(config).toEqual(expect.objectContaining({
      MAX_CLIENTS_PER_WORKSPACE: 8,
      MAX_MONITORS_PER_WORKSPACE: 42,
      MIN_MONITOR_INTERVAL_SECONDS: 90,
      MAX_MEMBERS_PER_WORKSPACE: 5,
      WORKSPACE_REQUEST_LIMIT: 250,
      PLATFORM_ADMIN_USER_IDS: ['admin-a', 'admin-b'],
    }));
  });

  it('accepts bounded retention settings', () => {
    const config = validateEnvironment({
      ...validEnvironment,
      DATA_RETENTION_DAYS: '30',
      DATA_RETENTION_BATCH_SIZE: '75',
    });

    expect(config).toEqual(expect.objectContaining({
      DATA_RETENTION_DAYS: 30,
      DATA_RETENTION_BATCH_SIZE: 75,
      DATA_RETENTION_TICK_INTERVAL_MS: 86_400_000,
    }));
    expect(() => validateEnvironment({
      ...validEnvironment,
      DATA_RETENTION_DAYS: '0',
    })).toThrow(/DATA_RETENTION_DAYS/);
  });

  it('rejects invalid safety-limit environment values', () => {
    expect(() => validateEnvironment({
      ...validEnvironment,
      MAX_CLIENTS_PER_WORKSPACE: '0',
      MIN_MONITOR_INTERVAL_SECONDS: '86401',
    })).toThrow(/MAX_CLIENTS_PER_WORKSPACE[\s\S]*MIN_MONITOR_INTERVAL_SECONDS/);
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
