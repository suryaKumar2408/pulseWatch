'use strict';

const { Router } = require('express');
const { workspaceRequestRateLimiter } = require('../middleware/rateLimiter');
const { getVault, MASKED_SECRET } = require('../lib/secretVault');
const { requireAuth } = require('../middleware/auth');
const { createError } = require('../middleware/errorHandler');
const { validateRequest, idParamsSchema } = require('../middleware/validateRequest');
const {
  createSecretSchema,
  updateSecretSchema,
  listSecretsSchema,
} = require('../lib/validators/secret');
const {
  requireWorkspaceScope,
  requireWorkspacePermission,
  assertWorkspacePermission,
} = require('../workspaces/middleware');

const router = Router();

router.use(requireAuth, requireWorkspaceScope, workspaceRequestRateLimiter);
router.workspaceScoped = true;

function toSecretResponse(secret) {
  return {
    id: secret.id,
    name: secret.name,
    kind: secret.kind,
    value: MASKED_SECRET,
    createdAt: secret.createdAt,
    updatedAt: secret.updatedAt,
  };
}

async function findOwnedSecret(db, secretId, userId, workspaceId) {
  const secret = await db.secret.findFirst({
    where: { id: secretId, userId },
  });
  if (!secret || (secret.workspaceId && secret.workspaceId !== workspaceId)) {
    throw createError('Secret not found', 404, 'NOT_FOUND');
  }
  return secret;
}

router.post('/', requireWorkspacePermission('secret:manage'), validateRequest({ body: createSecretSchema }), async (req, res) => {
  const data = createSecretSchema.parse(req.body);
  const encrypted = getVault().encrypt(data.value);
  const secret = await req.db.secret.create({
    data: {
      userId: req.user.id,
      name: data.name,
      kind: data.kind,
      ...encrypted,
    },
  });

  return res.status(201).json({ data: toSecretResponse(secret) });
});

router.get('/', requireWorkspacePermission('secret:read'), validateRequest({ query: listSecretsSchema }), async (req, res) => {
  const secrets = await req.db.secret.findMany({
    where: { userId: req.user.id },
    orderBy: { createdAt: 'desc' },
    select: {
      id: true,
      name: true,
      kind: true,
      createdAt: true,
      updatedAt: true,
    },
  });
  return res.json({ data: secrets.map(toSecretResponse) });
});

router.get('/:id', requireWorkspacePermission('secret:read'), validateRequest({ params: idParamsSchema }), async (req, res) => {
  const secret = await findOwnedSecret(req.db, req.params.id, req.user.id, req.workspaceId);
  return res.json({ data: toSecretResponse(secret) });
});

router.patch(
  '/:id',
  validateRequest({ params: idParamsSchema, body: updateSecretSchema }),
  async (req, res) => {
    const data = updateSecretSchema.parse(req.body);
    const db = req.db;
    await findOwnedSecret(db, req.params.id, req.user.id, req.workspaceId);
    assertWorkspacePermission(req, 'secret:manage');

    const update = {};
    if (data.name !== undefined) update.name = data.name;
    if (data.value !== undefined) Object.assign(update, getVault().encrypt(data.value));

    const secret = await db.secret.update({
      where: { id: req.params.id },
      data: update,
    });
    return res.json({ data: toSecretResponse(secret) });
  },
);

router.delete('/:id', validateRequest({ params: idParamsSchema }), async (req, res) => {
  const db = req.db;
  await findOwnedSecret(db, req.params.id, req.user.id, req.workspaceId);
  assertWorkspacePermission(req, 'secret:manage');
  await db.secret.delete({ where: { id: req.params.id } });
  return res.status(204).send();
});

module.exports = router;
