'use strict';

const { evaluateRules, validateRules } = require('../src/rules/evaluateRules');

describe('evaluateRules', () => {
  const response = {
    statusCode: 201,
    latencyMs: 120,
    headers: { 'content-type': 'application/json' },
    bodyText: JSON.stringify({
      status: 'ready',
      count: 2,
      nullable: null,
      emptyArray: [],
      emptyObject: {},
      emptyString: '',
      text: 'ready',
      nonEmptyObject: { key: 'value' },
      items: [{ id: 'item-1', active: true }],
    }),
  };

  it.each([
    ['status_code_in', { type: 'status_code_in', value: [200, 201] }, true],
    ['status_code_in mismatch', { type: 'status_code_in', value: [200, 204] }, false],
    ['latency_under', { type: 'latency_under', value: 121 }, true],
    ['latency_under boundary', { type: 'latency_under', value: 120 }, false],
    ['body_contains', { type: 'body_contains', value: 'ready' }, true],
    ['body_contains mismatch', { type: 'body_contains', value: 'failed' }, false],
    ['body_not_contains', { type: 'body_not_contains', value: 'failed' }, true],
    ['body_not_contains match', { type: 'body_not_contains', value: 'ready' }, false],
    ['json_path_exists', { type: 'json_path_exists', path: 'items[0].id' }, true],
    ['json_path_exists missing', { type: 'json_path_exists', path: 'items[1].id' }, false],
    ['json_path_equals', { type: 'json_path_equals', path: 'status', value: 'ready' }, true],
    ['json_path_equals mismatch', { type: 'json_path_equals', path: 'count', value: 3 }, false],
    ['json_path_not_empty', { type: 'json_path_not_empty', path: 'items' }, true],
    ['json_path_not_empty empty array', { type: 'json_path_not_empty', path: 'emptyArray' }, false],
    ['json_path_not_empty empty object', { type: 'json_path_not_empty', path: 'emptyObject' }, false],
    ['json_path_not_empty empty string', { type: 'json_path_not_empty', path: 'emptyString' }, false],
    ['json_path_not_empty non-empty string', { type: 'json_path_not_empty', path: 'text' }, true],
    ['json_path_not_empty non-empty object', { type: 'json_path_not_empty', path: 'nonEmptyObject' }, true],
    ['json_path_not_empty zero', { type: 'json_path_not_empty', path: 'count' }, true],
    ['json_path_not_empty false', { type: 'json_path_not_empty', path: 'items[0].active' }, true],
    ['json_path_not_empty null', { type: 'json_path_not_empty', path: 'nullable' }, false],
  ])('%s evaluates to the expected result', (_description, rule, expected) => {
    const result = evaluateRules(response, [rule]);

    expect(result.passed).toBe(expected);
    expect(result.results).toHaveLength(1);
    expect(result.results[0]).toEqual(expect.objectContaining({
      rule,
      passed: expected,
      message: expect.any(String),
    }));
  });

  it('evaluates every rule and passes only when every result passes', () => {
    const rules = [
      { type: 'status_code_in', value: [201] },
      { type: 'latency_under', value: 500 },
      { type: 'json_path_equals', path: 'items[0].active', value: true },
    ];

    expect(evaluateRules(response, rules)).toEqual({
      passed: true,
      results: rules.map((rule) => ({
        rule,
        passed: true,
        message: expect.any(String),
      })),
    });

    const mixed = evaluateRules(response, [
      ...rules,
      { type: 'body_contains', value: 'missing' },
    ]);
    expect(mixed.passed).toBe(false);
    expect(mixed.results.map((result) => result.passed)).toEqual([true, true, true, false]);
  });

  it('treats a present null JSON value as existing and supports strict null equality', () => {
    expect(evaluateRules(response, [
      { type: 'json_path_exists', path: 'nullable' },
      { type: 'json_path_equals', path: 'nullable', value: null },
    ]).passed).toBe(true);
  });

  it('returns a failed JSON rule for invalid JSON without throwing', () => {
    const result = evaluateRules({ ...response, bodyText: '{"broken":' }, [
      { type: 'json_path_exists', path: 'broken' },
    ]);

    expect(result.passed).toBe(false);
    expect(result.results[0].message).toMatch(/valid JSON/i);
  });

  it('limits JSON parsing to the first 1 MB of body text', () => {
    const bodyText = JSON.stringify({
      large: 'x'.repeat(1024 * 1024),
      trailing: 'present',
    });
    const result = evaluateRules({ ...response, bodyText }, [
      { type: 'json_path_exists', path: 'trailing' },
    ]);

    expect(result.passed).toBe(false);
    expect(result.results[0].message).toMatch(/valid JSON/i);
  });

  it('truncates a multi-byte character at the 1 MB boundary without throwing', () => {
    const bodyText = `${'a'.repeat(1024 * 1024 - 1)}😀`;
    const result = evaluateRules({ ...response, bodyText }, [
      { type: 'json_path_exists', path: 'after' },
    ]);

    expect(result.passed).toBe(false);
    expect(result.results[0].message).toMatch(/valid JSON/i);
  });

  it('returns an invalid-rule result for unknown types', () => {
    const rule = { type: 'body_matches', value: '.*' };
    const result = evaluateRules(response, [rule]);

    expect(result).toEqual({
      passed: false,
      results: [{
        rule,
        passed: false,
        message: expect.stringMatching(/unknown rule type/i),
      }],
    });
  });

  it('rejects invalid dot/bracket paths and safely handles null or missing intermediates', () => {
    const malformedPaths = [
      'items..id',
      'items[abc]',
      'items[-1]',
      'items[0]suffix',
      'items[0].',
      ']',
      'items[9007199254740992]',
    ];
    const invalid = malformedPaths.map((path) => ({ type: 'json_path_exists', path }));

    expect(validateRules(invalid).valid).toBe(false);
    expect(evaluateRules(response, invalid).results.every((result) => !result.passed)).toBe(true);
    expect(evaluateRules({ ...response, bodyText: '{"node":null}' }, [
      { type: 'json_path_exists', path: 'node.child' },
    ]).passed).toBe(false);
    expect(evaluateRules({ ...response, bodyText: '{}' }, [
      { type: 'json_path_exists', path: 'missing.value' },
    ]).passed).toBe(false);
  });
});

describe('validateRules', () => {
  it('accepts an empty rule list and rejects a non-array input', () => {
    expect(validateRules([])).toEqual({ valid: true, errors: [] });
    expect(validateRules(null)).toEqual({
      valid: false,
      errors: [{ index: null, message: expect.stringMatching(/array/i) }],
    });
    expect(evaluateRules(null, null)).toEqual({ passed: false, results: [] });
    expect(evaluateRules(42, [{ type: 'latency_under', value: 1 }]).passed).toBe(false);
  });

  it('enforces the eight-rule maximum', () => {
    const rules = Array.from({ length: 9 }, () => ({
      type: 'body_contains',
      value: 'ok',
    }));

    expect(validateRules(rules)).toEqual({
      valid: false,
      errors: [{ index: null, message: expect.stringMatching(/8 rules/i) }],
    });
    expect(evaluateRules({}, rules).results).toHaveLength(9);
    expect(evaluateRules({}, rules).results.every((result) => !result.passed)).toBe(true);
  });

  it.each([
    ['non-object rule', null],
    ['unknown rule type', { type: 'user_regex', value: '.*' }],
    ['extra field', { type: 'body_contains', value: 'ok', pattern: '.*' }],
    ['missing type', { value: 'ok' }],
    ['status codes empty', { type: 'status_code_in', value: [] }],
    ['status code outside HTTP range', { type: 'status_code_in', value: [99] }],
    ['status code not integer', { type: 'status_code_in', value: [200.5] }],
    ['status codes exceed serialized limit', { type: 'status_code_in', value: Array(200).fill(200) }],
    ['latency negative', { type: 'latency_under', value: -1 }],
    ['latency non-number', { type: 'latency_under', value: '100' }],
    ['body value empty', { type: 'body_contains', value: '' }],
    ['body value too long', { type: 'body_not_contains', value: 'x'.repeat(501) }],
    ['path empty', { type: 'json_path_exists', path: '' }],
    ['path too long', { type: 'json_path_not_empty', path: 'a'.repeat(501) }],
    ['equals missing value', { type: 'json_path_equals', path: 'a' }],
    ['equals value too long', { type: 'json_path_equals', path: 'a', value: 'x'.repeat(501) }],
    ['equals missing JSON value', { type: 'json_path_equals', path: 'a', value: undefined }],
    ['equals oversized JSON value', { type: 'json_path_equals', path: 'a', value: { text: 'x'.repeat(500) } }],
  ])('rejects %s', (_description, rule) => {
    expect(validateRules([rule]).valid).toBe(false);
    expect(evaluateRules({}, [rule]).results[0].passed).toBe(false);
  });

  it('accepts every rule type and string values at the 500-character limit', () => {
    expect(validateRules([
      { type: 'status_code_in', value: [200, 201] },
      { type: 'latency_under', value: 0 },
      { type: 'body_contains', value: 'x'.repeat(500) },
      { type: 'body_not_contains', value: 'x'.repeat(500) },
      { type: 'json_path_exists', path: 'a[0].b' },
      { type: 'json_path_equals', path: 'a', value: { expected: true } },
      { type: 'json_path_not_empty', path: 'a' },
    ])).toEqual({ valid: true, errors: [] });
  });

  it('accepts a JSON path exactly at the 500-character limit', () => {
    expect(validateRules([
      { type: 'json_path_exists', path: 'a'.repeat(500) },
    ]).valid).toBe(true);
  });

  it('counts Unicode code points for the 500-character value limit', () => {
    expect(validateRules([
      { type: 'body_contains', value: '😀'.repeat(500) },
    ]).valid).toBe(true);
    expect(validateRules([
      { type: 'body_contains', value: '😀'.repeat(501) },
    ]).valid).toBe(false);
  });

  it('rejects cyclic comparison values without throwing', () => {
    const cyclic = {};
    cyclic.self = cyclic;

    expect(validateRules([
      { type: 'json_path_equals', path: 'a', value: cyclic },
    ]).valid).toBe(false);
  });
});
