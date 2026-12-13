'use strict';

const { getCertificateInfo } = require('../net/certificateInfo');
const { dispatchCertificateNotification } = require('../notifications/notificationService');

const CERTIFICATE_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
const CERTIFICATE_ALERT_THRESHOLDS = [30, 7, 1];

function certificateIdentity(certificateInfo) {
  return `${certificateInfo.validTo || ''}:${JSON.stringify(certificateInfo.issuer || null)}`;
}

async function checkMonitorCertificate(monitor, dependencies = {}) {
  const url = new URL(monitor.url);
  if (url.protocol !== 'https:') return { skipped: true, reason: 'HTTPS_REQUIRED' };

  const now = dependencies.now
    ? new Date(typeof dependencies.now === 'function' ? dependencies.now() : dependencies.now)
    : new Date();
  const checkedAt = now.toISOString();
  const cutoff = new Date(now.getTime() - CERTIFICATE_CHECK_INTERVAL_MS);
  const db = dependencies.db;
  const claim = await db.monitor.updateMany({
    where: {
      id: monitor.id,
      OR: [
        { certificateCheckedAt: null },
        { certificateCheckedAt: { lte: cutoff } },
      ],
    },
    data: { certificateCheckedAt: checkedAt },
  });
  if (claim.count === 0) return { skipped: true, reason: 'CERTIFICATE_CHECK_NOT_DUE' };

  const certificateInfo = await (dependencies.getCertificateInfo || getCertificateInfo)(
    url.hostname,
    Number(url.port || 443),
  );
  const previous = monitor.certificateAlertState;
  const hasCertificate = Boolean(certificateInfo.validTo);
  const identity = hasCertificate
    ? certificateIdentity(certificateInfo)
    : (previous?.certificateIdentity ?? null);
  const state = !hasCertificate || previous?.certificateIdentity === identity
    ? {
      thresholds: Array.isArray(previous?.thresholds) ? [...previous.thresholds] : [],
      invalid: previous?.invalid === true,
    }
    : { thresholds: [], invalid: false };
  const alerts = [];

  if (hasCertificate && !certificateInfo.valid) {
    if (!state.invalid) {
      alerts.push({ invalid: true, daysRemaining: certificateInfo.daysRemaining, error: certificateInfo.error });
      state.invalid = true;
    }
  } else if (hasCertificate && certificateInfo.valid && Number.isFinite(certificateInfo.daysRemaining)) {
    for (const threshold of CERTIFICATE_ALERT_THRESHOLDS) {
      if (certificateInfo.daysRemaining <= threshold && !state.thresholds.includes(threshold)) {
        alerts.push({ threshold, daysRemaining: certificateInfo.daysRemaining, invalid: false });
        state.thresholds.push(threshold);
      }
    }
  }

  await db.monitor.update({
    where: { id: monitor.id },
    data: {
      certificateInfo,
      certificateAlertState: {
        certificateIdentity: identity,
        thresholds: state.thresholds,
        invalid: state.invalid,
      },
    },
  });

  const notify = dependencies.dispatchCertificateNotification || dispatchCertificateNotification;
  if (!dependencies.suppressNotifications) {
    for (const alert of alerts) {
      await notify({ monitor, certificateInfo, alert, db, registry: dependencies.registry });
    }
  }

  return {
    checked: true,
    certificateInfo,
    alerts: dependencies.suppressNotifications ? [] : alerts,
    suppressedAlertCount: dependencies.suppressNotifications ? alerts.length : 0,
  };
}

module.exports = {
  CERTIFICATE_CHECK_INTERVAL_MS,
  CERTIFICATE_ALERT_THRESHOLDS,
  checkMonitorCertificate,
};
