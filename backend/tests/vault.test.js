'use strict';

const pino = require('pino');
const {
  createVault,
  MASKED_SECRET,
  SecretString,
} = require('../src/lib/secretVault');

describe('encrypted secrets vault', () => {
  const oldKey = Buffer.alloc(32, 1);
  const currentKey = Buffer.alloc(32, 2);

  it('encrypts and decrypts a secret with AES-256-GCM', () => {
    const vault = createVault({ keys: { key1: oldKey }, currentKeyId: 'key1' });
    const secret = 'private-token-123';
    const encrypted = vault.encrypt(secret);

    expect(encrypted.keyId).toBe('key1');
    expect(Buffer.from(encrypted.iv, 'base64')).toHaveLength(12);
    expect(encrypted.iv).not.toBe(secret);
    expect(vault.encrypt(secret).iv).not.toBe(encrypted.iv);
    expect(encrypted.ciphertext).not.toContain(secret);
    expect(vault.decrypt(encrypted)).toBeInstanceOf(SecretString);
    expect(vault.decrypt(encrypted).withValue((value) => value)).toBe(secret);
  });

  it('rejects tampered ciphertext without exposing crypto details', () => {
    const vault = createVault({ keys: { key1: oldKey }, currentKeyId: 'key1' });
    const encrypted = vault.encrypt('sensitive-value');
    const tampered = { ...encrypted, ciphertext: `${encrypted.ciphertext.slice(0, -2)}AA` };

    let error;
    try {
      vault.decrypt(tampered);
    } catch (caught) {
      error = caught;
    }

    expect(error).toBeInstanceOf(Error);
    expect(error.message).toBe('Secret could not be decrypted');
    expect(error.message).not.toMatch(/sensitive-value|bad decrypt|auth/i);
  });

  it('rejects ciphertext encrypted with a key that is not configured', () => {
    const writer = createVault({ keys: { oldKey }, currentKeyId: 'oldKey' });
    const reader = createVault({ keys: { newKey: currentKey }, currentKeyId: 'newKey' });

    expect(() => reader.decrypt(writer.encrypt('sensitive-value'))).toThrow(
      'Secret could not be decrypted',
    );
  });

  it('rotates ciphertext to the current key while preserving the plaintext', () => {
    const writer = createVault({ keys: { oldKey }, currentKeyId: 'oldKey' });
    const rotatingVault = createVault(
      { keys: { oldKey, newKey: currentKey }, currentKeyId: 'newKey' },
    );
    const encrypted = writer.encrypt('rotation-secret');
    const rotated = rotatingVault.reencrypt(encrypted);

    expect(rotated.keyId).toBe('newKey');
    expect(rotated.iv).not.toBe(encrypted.iv);
    expect(rotated.ciphertext).not.toBe(encrypted.ciphertext);
    expect(rotatingVault.decrypt(rotated).withValue((value) => value)).toBe('rotation-secret');
  });

  it('re-encrypts stored records until every row uses the current key', async () => {
    const { rotateStoredSecrets } = require('../src/lib/rotateVaultSecrets');
    const writer = createVault({ keys: { oldKey }, currentKeyId: 'oldKey' });
    const vault = createVault(
      { keys: { oldKey, newKey: currentKey }, currentKeyId: 'newKey' },
    );
    const records = [{
      id: 'secret-rotation-1',
      ...writer.encrypt('stored-rotation-secret'),
    }];
    const db = {
      secret: {
        findMany: jest.fn(async () => records.filter((record) => record.keyId !== 'newKey')),
        update: jest.fn(async ({ where, data }) => {
          const record = records.find((item) => item.id === where.id);
          Object.assign(record, data);
          return record;
        }),
      },
    };

    const count = await rotateStoredSecrets(db, vault, 'newKey');

    expect(count).toBe(1);
    expect(records[0].keyId).toBe('newKey');
    expect(vault.decrypt(records[0]).withValue((value) => value)).toBe('stored-rotation-secret');
  });

  it('masks secrets in string conversion, JSON and structured logs', () => {
    const secret = new SecretString('must-never-appear');
    const chunks = [];
    const logger = pino({ level: 'info' }, { write: (chunk) => chunks.push(chunk) });

    logger.info({ value: secret }, 'secret check');

    expect(String(secret)).toBe(MASKED_SECRET);
    expect(JSON.stringify({ value: secret })).toBe(JSON.stringify({ value: MASKED_SECRET }));
    expect(chunks.join('')).toContain(MASKED_SECRET);
    expect(chunks.join('')).not.toContain('must-never-appear');
  });
});
