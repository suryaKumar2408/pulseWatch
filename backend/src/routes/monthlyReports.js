'use strict';

const { Router } = require('express');
const { z } = require('zod');
const config = require('../config');
const { getDb } = require('../lib/db');
const { requireAuth } = require('../middleware/auth');
const { createError } = require('../middleware/errorHandler');
const { validateRequest } = require('../middleware/validateRequest');
const { workspaceRequestRateLimiter } = require('../middleware/rateLimiter');
const { clientIdParamsSchema } = require('../lib/validators/client');
const {
  getCalendarMonthPeriod,
  getMonthlyReportPeriod,
  loadClientReport,
  sendMonthlyReport,
  verifyUnsubscribeToken,
} = require('../reports/monthlyReportService');
const {
  requireWorkspaceScope,
  requireWorkspacePermission,
} = require('../workspaces/middleware');

const router = Router();
const reportQuerySchema = z.object({
  year: z.coerce.number().int().min(1).optional(),
  month: z.coerce.number().int().min(1).max(12).optional(),
}).strict().refine(
  ({ year, month }) => (year === undefined) === (month === undefined),
  'year and month must be provided together',
);
const reportSettingsSchema = z.object({ enabled: z.boolean() }).strict();
const unsubscribeQuerySchema = z.object({ token: z.string().min(1).max(2048) }).strict();

router.get(
  '/clients/:id',
  requireAuth,
  requireWorkspaceScope,
  workspaceRequestRateLimiter,
  requireWorkspacePermission('client:read'),
  validateRequest({ params: clientIdParamsSchema, query: reportQuerySchema }),
  async (req, res) => {
    const client = await req.db.client.findFirst({
      where: { id: req.params.id },
      select: {
        id: true,
        name: true,
        monthlyReportsEnabled: true,
      },
    });
    if (!client) throw createError('Client not found', 404, 'NOT_FOUND');

    const now = new Date();
    const query = reportQuerySchema.parse(req.query);
    const period = query.year === undefined
      ? getMonthlyReportPeriod(now)
      : getCalendarMonthPeriod(query.year, query.month);
    const isMonthToDate = period.from < now && now < period.to;
    const { report } = await loadClientReport(req.db, {
      id: client.id,
      workspaceId: req.workspaceId,
    }, period, now);
    return res.json({
      data: {
        client,
        workspaceName: req.membership.workspace.name,
        canManageReports: req.membership.role === 'OWNER',
        period: {
          year: period.year,
          month: period.month,
          from: period.from.toISOString(),
          to: period.to.toISOString(),
          timezone: period.timezone,
          isMonthToDate,
        },
        report,
      },
    });
  },
);

router.patch(
  '/clients/:id/settings',
  requireAuth,
  requireWorkspaceScope,
  workspaceRequestRateLimiter,
  requireWorkspacePermission('report:manage'),
  validateRequest({ params: clientIdParamsSchema, body: reportSettingsSchema }),
  async (req, res) => {
    const data = reportSettingsSchema.parse(req.body);
    if (data.enabled && !config.ENABLE_MONTHLY_REPORT_EMAILS) {
      throw createError('Email reports are coming soon', 503, 'COMING_SOON');
    }
    const client = await req.db.client.findFirst({
      where: { id: req.params.id },
      select: { id: true, contactEmail: true },
    });
    if (!client) throw createError('Client not found', 404, 'NOT_FOUND');
    if (data.enabled && !client.contactEmail) {
      throw createError('Add a client contact email before enabling monthly reports', 400, 'RECIPIENT_REQUIRED');
    }

    const updated = await req.db.client.update({
      where: { id: client.id },
      data: { monthlyReportsEnabled: data.enabled },
      select: { id: true, monthlyReportsEnabled: true },
    });
    return res.json({ data: updated });
  },
);

router.post(
  '/clients/:id/send',
  requireAuth,
  requireWorkspaceScope,
  workspaceRequestRateLimiter,
  requireWorkspacePermission('report:manage'),
  validateRequest({ params: clientIdParamsSchema, body: reportQuerySchema }),
  async (req, res) => {
    if (!config.ENABLE_MONTHLY_REPORT_EMAILS) {
      throw createError('Email reports are coming soon', 503, 'COMING_SOON');
    }
    const client = await req.db.client.findFirst({
      where: { id: req.params.id },
      select: { id: true },
    });
    if (!client) throw createError('Client not found', 404, 'NOT_FOUND');
    const body = reportQuerySchema.parse(req.body || {});
    const period = body.year === undefined
      ? getMonthlyReportPeriod()
      : getCalendarMonthPeriod(body.year, body.month);
    const result = await sendMonthlyReport({
      db: req.db,
      clientId: client.id,
      year: period.year,
      month: period.month,
    });
    if (result.reason === 'REPORTS_DISABLED') {
      throw createError('Enable monthly reports before sending a report', 409, 'REPORTS_DISABLED');
    }
    if (result.reason === 'RECIPIENT_MISSING') {
      throw createError('Add a client contact email before sending a report', 400, 'RECIPIENT_REQUIRED');
    }
    return res.json({ data: result });
  },
);

router.get(
  '/unsubscribe',
  validateRequest({ query: unsubscribeQuerySchema }),
  async (req, res) => {
    const { token } = unsubscribeQuerySchema.parse(req.query);
    const verified = verifyUnsubscribeToken(token);
    if (!verified) throw createError('Unsubscribe link is invalid', 400, 'INVALID_UNSUBSCRIBE_TOKEN');

    await getDb().client.updateMany({
      where: { id: verified.clientId, monthlyReportsEnabled: true },
      data: { monthlyReportsEnabled: false },
    });
    res.set('Cache-Control', 'no-store');
    return res.status(200).type('html').send(
      '<!doctype html><html lang="en"><meta charset="utf-8"><title>Unsubscribed</title><body><h1>Unsubscribed</h1><p>Monthly client reports are turned off.</p></body></html>',
    );
  },
);

module.exports = router;
