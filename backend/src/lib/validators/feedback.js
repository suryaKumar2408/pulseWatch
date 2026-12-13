'use strict';

const { z } = require('zod');

const createFeedbackSchema = z.object({
  message: z.string().trim().min(1).max(1000),
}).strict();

module.exports = { createFeedbackSchema };
