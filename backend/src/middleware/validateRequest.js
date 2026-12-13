'use strict';

const { z } = require('zod');

const emptyObjectSchema = z.object({}).strict();
const idParamsSchema = z.object({ id: z.string().min(1) }).strict();

function validateRequest({ params, query, body } = {}) {
  const schemas = {
    params: params || emptyObjectSchema,
    query: query || emptyObjectSchema,
    body: body || emptyObjectSchema,
  };

  function requestValidation(req, _res, next) {
    schemas.params.parse(req.params);
    schemas.query.parse(req.query);
    schemas.body.parse(req.body || {});
    next();
  }

  requestValidation.isRequestValidator = true;
  return requestValidation;
}

module.exports = { validateRequest, idParamsSchema };
