'use strict';

const { z } = require('zod');
const { createError } = require('../middleware/errorHandler');
const { validateRequest } = require('../middleware/validateRequest');
const { requireWorkspacePermission } = require('../workspaces/middleware');
const {
  createMaintenanceWindowSchema,
  validateMaintenanceWindow,
  findOverlappingMaintenanceWindow,
} = require('../maintenance/maintenanceWindowService');

function registerMaintenanceWindowRoutes(router, {
  resource,
  model,
  targetField,
  readPermission,
  managePermission,
}) {
  const paramsSchema = z.object({ id: z.string().min(1) }).strict();
  const deleteParamsSchema = z.object({
    id: z.string().min(1),
    windowId: z.string().min(1),
  }).strict();

  async function getTarget(req) {
    const target = await req.db[model].findFirst({
      where: { id: req.params.id },
      select: { id: true },
    });
    if (!target) throw createError(`${resource} not found`, 404, 'NOT_FOUND');
    return target;
  }

  router.get(
    '/:id/maintenance-windows',
    requireWorkspacePermission(readPermission),
    validateRequest({ params: paramsSchema }),
    async (req, res) => {
      const target = await getTarget(req);
      const windows = await req.db.maintenanceWindow.findMany({
        where: { [targetField]: target.id },
        orderBy: { startAt: 'asc' },
      });
      return res.json({ data: windows });
    },
  );

  router.post(
    '/:id/maintenance-windows',
    requireWorkspacePermission(managePermission),
    validateRequest({ params: paramsSchema, body: createMaintenanceWindowSchema }),
    async (req, res) => {
      const target = await getTarget(req);
      const input = validateMaintenanceWindow(req.body);
      const overlap = await findOverlappingMaintenanceWindow(
        req.db,
        targetField,
        target.id,
        input,
      );
      if (overlap) {
        throw createError(
          'Maintenance windows for this resource cannot overlap',
          409,
          'MAINTENANCE_WINDOW_OVERLAP',
        );
      }

      const maintenanceWindow = await req.db.maintenanceWindow.create({
        data: {
          [targetField]: target.id,
          [targetField === 'monitorId' ? 'clientId' : 'monitorId']: null,
          ...input,
        },
      });
      return res.status(201).json({ data: maintenanceWindow });
    },
  );

  router.delete(
    '/:id/maintenance-windows/:windowId',
    requireWorkspacePermission(managePermission),
    validateRequest({ params: deleteParamsSchema }),
    async (req, res) => {
      const target = await getTarget(req);
      const maintenanceWindow = await req.db.maintenanceWindow.findFirst({
        where: {
          id: req.params.windowId,
          [targetField]: target.id,
        },
        select: { id: true },
      });
      if (!maintenanceWindow) {
        throw createError('Maintenance window not found', 404, 'NOT_FOUND');
      }
      await req.db.maintenanceWindow.delete({
        where: { id: maintenanceWindow.id },
      });
      return res.status(204).send();
    },
  );
}

module.exports = { registerMaintenanceWindowRoutes };
