'use strict';

const { z } = require('zod');

const noOptions = z.object({}).strict();
const presets = Object.freeze({
  website_is_up: Object.freeze({
    label: 'Website is up',
    options: noOptions,
    buildRules: () => [{ type: 'status_code_in', value: [200] }],
  }),
  website_contains_keyword: Object.freeze({
    label: 'Website contains a keyword',
    options: z.object({ keyword: z.string().trim().min(1).max(500) }).strict(),
    buildRules: ({ keyword }) => [{ type: 'body_contains', value: keyword }],
  }),
  api_returns_field: Object.freeze({
    label: 'API returns a field',
    options: z.object({
      path: z.string().min(1).max(500),
      expectedValue: z.unknown(),
    }).strict().refine((options) => Object.prototype.hasOwnProperty.call(options, 'expectedValue')),
    buildRules: ({ path, expectedValue }) => [{
      type: 'json_path_equals',
      path,
      value: expectedValue,
    }],
  }),
  ssl_expiring: Object.freeze({
    label: 'SSL certificate expiring',
    options: noOptions,
    requiresHttps: true,
    buildRules: () => [],
  }),
  slow_response: Object.freeze({
    label: 'Slow response',
    options: z.object({ milliseconds: z.number().int().min(1).max(30_000) }).strict(),
    buildRules: ({ milliseconds }) => [{ type: 'latency_under', value: milliseconds }],
  }),
});

module.exports = { presets };
