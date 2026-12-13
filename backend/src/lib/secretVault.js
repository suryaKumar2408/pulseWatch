'use strict';

const crypto = require('crypto');

const MASKED_SECRET = '[REDACTED]';
const SECRET_IV_BYTES = 12;
const SECRET_KEY_BYTES = 32;

class SecretString {
  #value;

  constructor(value) {
    if (typeof value !== 'string') throw new TypeError('SecretString requires a string');
    this.#value = value;
  }

  withValue(callback) {
    if (typeof callback !== 'function') throw new TypeError('A callback is required');
    return callback(this.#value);
  }

  toJSON() {
    return MASKED_SECRET;
  }

  toString() {
    return MASKED_SECRET;
  }

  [Symbol.toPrimitive]() {
    return MASKED_SECRET;
  }

  [Symbol.for('nodejs.util.inspect.custom')]() {
    return MASKED_SECRET;
  }
}

function decodeKey(value) {
  if (Buffer.isBuffer(value)) {
    if (value.length !== SECRET_KEY_BYTES) throw new Error('Vault keys must be 32 bytes');
    return Buffer.from(value);
  }
  if (typeof value !== 'string') throw new Error('Vault keys must be base64 strings');
  const decoded = Buffer.from(value, 'base64');
  if (
    decoded.length !== SECRET_KEY_BYTES
    || decoded.toString('base64') !== value
  ) throw new Error('Vault keys must be base64-encoded 32-byte values');
  return decoded;
}

function parseVaultKeys(serializedKeys) {
  let parsed;
  try {
    parsed = JSON.parse(serializedKeys);
  } catch {
    throw new Error('VAULT_KEYS must be a JSON object of key ids and base64 values');
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('VAULT_KEYS must be a JSON object of key ids and base64 values');
  }

  const keys = Object.create(null);
  for (const [keyId, value] of Object.entries(parsed)) {
    if (!/^[A-Za-z0-9._-]{1,64}$/.test(keyId)) {
      throw new Error('VAULT_KEYS contains an invalid key id');
    }
    keys[keyId] = decodeKey(value);
  }
  if (Object.keys(keys).length === 0) throw new Error('VAULT_KEYS must contain at least one key');
  return keys;
}

function createVault({ keys, currentKeyId }) {
  if (!keys || typeof keys !== 'object' || Array.isArray(keys)) {
    throw new Error('A vault key map is required');
  }

  const normalizedKeys = Object.create(null);
  for (const [keyId, value] of Object.entries(keys)) {
    if (!/^[A-Za-z0-9._-]{1,64}$/.test(keyId)) throw new Error('Vault key id is invalid');
    normalizedKeys[keyId] = decodeKey(value);
  }
  if (!currentKeyId || !Object.prototype.hasOwnProperty.call(normalizedKeys, currentKeyId)) {
    throw new Error('The current vault key id must identify a configured key');
  }

  function encrypt(value) {
    if (typeof value !== 'string' || value.length === 0) {
      throw new TypeError('Secret value must be a non-empty string');
    }

    const iv = crypto.randomBytes(SECRET_IV_BYTES);
    const cipher = crypto.createCipheriv('aes-256-gcm', normalizedKeys[currentKeyId], iv);
    const ciphertext = Buffer.concat([
      cipher.update(value, 'utf8'),
      cipher.final(),
    ]);

    return {
      ciphertext: ciphertext.toString('base64'),
      iv: iv.toString('base64'),
      authTag: cipher.getAuthTag().toString('base64'),
      keyId: currentKeyId,
    };
  }

  function decrypt(record) {
    try {
      const key = normalizedKeys[record?.keyId];
      if (!key) throw new Error();
      const iv = Buffer.from(record.iv, 'base64');
      const authTag = Buffer.from(record.authTag, 'base64');
      const ciphertext = Buffer.from(record.ciphertext, 'base64');
      if (
        iv.length !== SECRET_IV_BYTES
        || authTag.length !== 16
        || ciphertext.toString('base64') !== record.ciphertext
      ) throw new Error();

      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAuthTag(authTag);
      const plaintext = Buffer.concat([
        decipher.update(ciphertext),
        decipher.final(),
      ]).toString('utf8');
      return new SecretString(plaintext);
    } catch {
      throw new Error('Secret could not be decrypted');
    }
  }

  function reencrypt(record) {
    if (record.keyId === currentKeyId) return record;
    return decrypt(record).withValue(encrypt);
  }

  return Object.freeze({ encrypt, decrypt, reencrypt, currentKeyId });
}

let defaultVault;

function getVault() {
  if (!defaultVault) {
    const config = require('../config');
    defaultVault = createVault({
      keys: parseVaultKeys(config.VAULT_KEYS),
      currentKeyId: config.VAULT_CURRENT_KEY_ID,
    });
  }
  return defaultVault;
}

module.exports = {
  MASKED_SECRET,
  SecretString,
  createVault,
  getVault,
  parseVaultKeys,
};
