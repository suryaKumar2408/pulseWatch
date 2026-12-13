'use strict';

const { isDeepStrictEqual } = require('util');

const MAX_RULES = 8;
const MAX_VALUE_LENGTH = 500;
const MAX_BODY_BYTES = 1024 * 1024;
const JSON_RULE_TYPES = new Set([
  'json_path_exists',
  'json_path_equals',
  'json_path_not_empty',
]);
const RULE_TYPES = new Set([
  'status_code_in',
  'latency_under',
  'body_contains',
  'body_not_contains',
  ...JSON_RULE_TYPES,
]);

function characterLength(value) {
  return [...value].length;
}

function isWithinValueLimit(value) {
  if (typeof value === 'string') return characterLength(value) <= MAX_VALUE_LENGTH;

  try {
    const serialized = JSON.stringify(value);
    return typeof serialized === 'string' && characterLength(serialized) <= MAX_VALUE_LENGTH;
  } catch {
    return false;
  }
}

function parsePath(path) {
  if (
    typeof path !== 'string'
    || path.length === 0
    || characterLength(path) > MAX_VALUE_LENGTH
  ) {
    return null;
  }

  const segments = [];
  let position = 0;
  while (position < path.length) {
    if (path[position] === '[') {
      position++;
      const start = position;
      while (position < path.length && path[position] >= '0' && path[position] <= '9') {
        position++;
      }
      if (position === start || path[position] !== ']') return null;

      const index = Number(path.slice(start, position));
      if (!Number.isSafeInteger(index)) return null;
      segments.push(index);
      position++;
    } else {
      const start = position;
      while (
        position < path.length
        && path[position] !== '.'
        && path[position] !== '['
        && path[position] !== ']'
      ) {
        position++;
      }
      if (position === start) return null;
      segments.push(path.slice(start, position));
    }

    if (position === path.length) break;
    if (path[position] === '[') continue;
    if (path[position] !== '.') return null;

    position++;
    if (
      position === path.length
      || path[position] === '.'
      || path[position] === '['
      || path[position] === ']'
    ) return null;
  }

  return segments;
}

function hasOnlyFields(rule, expectedFields) {
  const fields = Object.keys(rule);
  return fields.length === expectedFields.length
    && expectedFields.every((field) => Object.prototype.hasOwnProperty.call(rule, field));
}

function validateRule(rule) {
  if (!rule || typeof rule !== 'object' || Array.isArray(rule)) {
    return 'Rule must be an object.';
  }
  if (typeof rule.type !== 'string' || !RULE_TYPES.has(rule.type)) {
    return 'Unknown rule type.';
  }

  const expectedFields = JSON_RULE_TYPES.has(rule.type)
    ? (rule.type === 'json_path_equals' ? ['type', 'path', 'value'] : ['type', 'path'])
    : ['type', 'value'];
  if (!hasOnlyFields(rule, expectedFields)) return 'Rule fields are invalid.';

  if (rule.type === 'status_code_in') {
    if (
      !Array.isArray(rule.value)
      || rule.value.length === 0
      || !rule.value.every((code) => Number.isInteger(code) && code >= 100 && code <= 599)
      || !isWithinValueLimit(rule.value)
    ) return 'Status codes must be HTTP status codes from 100 to 599.';
    return null;
  }

  if (rule.type === 'latency_under') {
    if (typeof rule.value !== 'number' || !Number.isFinite(rule.value) || rule.value < 0) {
      return 'Latency limit must be a non-negative number.';
    }
    return null;
  }

  if (rule.type === 'body_contains' || rule.type === 'body_not_contains') {
    if (
      typeof rule.value !== 'string'
      || characterLength(rule.value) === 0
      || !isWithinValueLimit(rule.value)
    ) return 'Body match value must contain 1 to 500 characters.';
    return null;
  }

  if (typeof rule.path !== 'string' || !parsePath(rule.path)) {
    return 'JSON path must use dot notation and numeric array indexes.';
  }

  if (rule.type === 'json_path_equals' && !isWithinValueLimit(rule.value)) {
    return 'JSON comparison value must be serializable and no longer than 500 characters.';
  }
  return null;
}

function validateRules(rules) {
  if (!Array.isArray(rules)) {
    return {
      valid: false,
      errors: [{ index: null, message: 'Rules must be an array.' }],
    };
  }

  const errors = [];
  if (rules.length > MAX_RULES) {
    errors.push({ index: null, message: `At most ${MAX_RULES} rules are allowed.` });
  }
  rules.forEach((rule, index) => {
    const message = validateRule(rule);
    if (message) errors.push({ index, message });
  });

  return { valid: errors.length === 0, errors };
}

function truncateBodyForParsing(bodyText) {
  const bytes = Buffer.from(bodyText, 'utf8');
  if (bytes.length <= MAX_BODY_BYTES) return bodyText;

  let truncated = bytes.subarray(0, MAX_BODY_BYTES).toString('utf8');
  while (Buffer.byteLength(truncated, 'utf8') > MAX_BODY_BYTES) {
    truncated = truncated.slice(0, -1);
  }
  return truncated;
}

function lookupPath(root, segments) {
  let value = root;
  for (const segment of segments) {
    if (value === null || typeof value !== 'object') return { found: false };
    if (typeof segment === 'number') {
      if (
        !Array.isArray(value)
        || segment >= value.length
        || !Object.prototype.hasOwnProperty.call(value, segment)
      ) return { found: false };
    } else if (!Object.prototype.hasOwnProperty.call(value, segment)) {
      return { found: false };
    }
    value = value[segment];
  }
  return { found: true, value };
}

function isEmpty(value) {
  if (value === null || value === undefined) return true;
  if (typeof value === 'string') return value.length === 0;
  if (Array.isArray(value)) return value.length === 0;
  if (typeof value === 'object') return Object.keys(value).length === 0;
  return false;
}

function evaluateOne(rule, input, bodyText, parsedJson, jsonParseFailed) {
  if (rule.type === 'status_code_in') {
    const passed = rule.value.includes(input.statusCode);
    return { rule, passed, message: passed ? 'Status code matched.' : 'Status code did not match.' };
  }

  if (rule.type === 'latency_under') {
    const passed = Number.isFinite(input.latencyMs) && input.latencyMs < rule.value;
    return { rule, passed, message: passed ? 'Latency is below the limit.' : 'Latency is not below the limit.' };
  }

  if (rule.type === 'body_contains') {
    const passed = bodyText.includes(rule.value);
    return { rule, passed, message: passed ? 'Response body contains the text.' : 'Response body does not contain the text.' };
  }

  if (rule.type === 'body_not_contains') {
    const passed = !bodyText.includes(rule.value);
    return { rule, passed, message: passed ? 'Response body does not contain the text.' : 'Response body contains the text.' };
  }

  if (jsonParseFailed) {
    return { rule, passed: false, message: 'Response body is not valid JSON.' };
  }

  const found = lookupPath(parsedJson, parsePath(rule.path));
  if (rule.type === 'json_path_exists') {
    return {
      rule,
      passed: found.found,
      message: found.found ? 'JSON path exists.' : 'JSON path does not exist.',
    };
  }

  if (rule.type === 'json_path_equals') {
    const passed = found.found && isDeepStrictEqual(found.value, rule.value);
    return {
      rule,
      passed,
      message: passed ? 'JSON value matches.' : 'JSON value does not match.',
    };
  }

  const passed = found.found && !isEmpty(found.value);
  return {
    rule,
    passed,
    message: passed ? 'JSON value is not empty.' : 'JSON value is empty or missing.',
  };
}

function evaluateRules(input, rules) {
  const validation = validateRules(rules);
  if (!validation.valid) {
    if (!Array.isArray(rules)) return { passed: false, results: [] };
    const globalError = validation.errors.find((error) => error.index === null);
    const errorsByIndex = new Map(
      validation.errors
        .filter((error) => error.index !== null)
        .map((error) => [error.index, error.message]),
    );
    return {
      passed: false,
      results: rules.map((rule, index) => ({
        rule,
        passed: false,
        message: globalError ? globalError.message : errorsByIndex.get(index),
      })),
    };
  }

  const response = input && typeof input === 'object' ? input : {};
  const bodyText = typeof response.bodyText === 'string' ? response.bodyText : '';
  const hasJsonRules = rules.some((rule) => JSON_RULE_TYPES.has(rule.type));
  let parsedJson;
  let jsonParseFailed = false;
  if (hasJsonRules) {
    try {
      parsedJson = JSON.parse(truncateBodyForParsing(bodyText));
    } catch {
      jsonParseFailed = true;
    }
  }

  const results = rules.map((rule) => evaluateOne(
    rule,
    response,
    bodyText,
    parsedJson,
    jsonParseFailed,
  ));
  return {
    passed: results.every((result) => result.passed),
    results,
  };
}

module.exports = { evaluateRules, validateRules };
