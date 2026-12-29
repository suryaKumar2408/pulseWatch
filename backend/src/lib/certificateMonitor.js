'use strict';

const {
  getCertificateInfo,
  notApplicableCertificateInfo,
  CERT_STATUS,
} = require('../net/certificateInfo');
const { dispatchCertificateNotification } = require('../notifications/notificationService');

const CERTIFICATE_CHECK_INTERVAL_MS = 12 * 60 * 60 * 1000;
const CERTIFICATE_ALERT_THRESHOLDS = [30, 14, 7, 1];

function certificateIdentity(certificateInfo) {
  const expiry = certificateInfo.expiresAt || certificateInfo.validTo || '';
  if (certificateInfo.fingerprint256) {
    return `${expiry}:${certificateInfo.fingerprint256}`;
  }
  return `${expiry}:${JSON.stringify(certificateInfo.issuer || null)}`;
}

async function isMonitorUnderMaintenance(db, monitor, now) {
  if (!db?.maintenanceWindow || typeof db.maintenanceWindow.findFirst !== 'function') {
    return false;
  }
  const scopes = [{ monitorId: monitor.id }];
  if (monitor.clientId) scopes.push({ clientId: monitor.clientId });
  const active = await db.maintenanceWindow.findFirst({
    where: {
      ...(monitor.workspaceId ? { workspaceId: monitor.workspaceId } : {}),
      startAt: { lte: now },
      endAt: { gt: now },
      OR: scopes,
    },
    select: { id: true },
  });
  return Boolean(active);
}

async function checkMonitorCertificate(monitor, dependencies = {}) {
  if (!monitor || monitor.enabled === false) {
    return { skipped: true, reason: 'MONITOR_DISABLED' };
  }

  const now = dependencies.now
    ? new Date(typeof dependencies.now === 'function' ? dependencies.now() : dependencies.now)
    : new Date();
  const checkedAt = now.toISOString();
  const db = dependencies.db;

  let url;
  try {
    url = new URL(monitor.url);
  } catch {
    return { skipped: true, reason: 'INVALID_URL' };
  }

  if (url.protocol !== 'https:') {
    if (monitor.certificateInfo?.status !== CERT_STATUS.NOT_APPLICABLE && db?.monitor?.update) {
      const info = notApplicableCertificateInfo(now);
      await db.monitor.update({
        where: { id: monitor.id },
        data: {
          certificateCheckedAt: checkedAt,
          certificateInfo: info,
          certificateAlertState: null,
        },
      });
      return {
        checked: true,
        certificateInfo: info,
        alerts: [],
        suppressedAlertCount: 0,
      };
    }
    return { skipped: true, reason: 'HTTPS_REQUIRED' };
  }

  if (!dependencies.force) {
    const cutoff = new Date(now.getTime() - CERTIFICATE_CHECK_INTERVAL_MS);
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
  } else if (typeof db.monitor.updateMany === 'function') {
    await db.monitor.updateMany({
      where: { id: monitor.id },
      data: { certificateCheckedAt: checkedAt },
    });
  }

  const certificateInfo = await (dependencies.getCertificateInfo || getCertificateInfo)(
    url.hostname,
    Number(url.port || 443),
    { now: () => now },
  );
  const previous = monitor.certificateAlertState;
  const hasCertificate = Boolean(certificateInfo.expiresAt || certificateInfo.validTo);
  const identity = hasCertificate
    ? certificateIdentity(certificateInfo)
    : (previous?.certificateIdentity ?? null);
  const state = !hasCertificate || previous?.certificateIdentity === identity
    ? {
      thresholds: Array.isArray(previous?.thresholds) ? [...previous.thresholds] : [],
      expired: previous?.expired === true,
      invalid: previous?.invalid === true,
    }
    : { thresholds: [], expired: false, invalid: false };
  const alerts = [];

  const isCheckFailed = certificateInfo.status === CERT_STATUS.CHECK_FAILED || !hasCertificate;
  const isExpired = hasCertificate && (
    certificateInfo.status === CERT_STATUS.EXPIRED
    || (
      certificateInfo.status === undefined
      && Number.isFinite(certificateInfo.daysRemaining)
      && certificateInfo.daysRemaining <= 0
    )
    || (
      certificateInfo.status === undefined
      && certificateInfo.error === 'Certificate has expired'
    )
  );
  const isInvalid = hasCertificate && !isExpired && (
    certificateInfo.status === CERT_STATUS.INVALID
    || (certificateInfo.status === undefined && !certificateInfo.valid)
  );

  if (isCheckFailed) {
    // CHECK_FAILED must never be reported as an expired or invalid certificate.
  } else if (isExpired) {
    if (!state.expired) {
      alerts.push({
        expired: true,
        invalid: false,
        daysRemaining: certificateInfo.daysRemaining,
        error: certificateInfo.error || 'Certificate has expired',
        errorCode: certificateInfo.errorCode || 'CERT_EXPIRED',
      });
      state.expired = true;
    }
  } else if (isInvalid) {
    if (!state.invalid) {
      alerts.push({
        expired: false,
        invalid: true,
        daysRemaining: certificateInfo.daysRemaining,
        error: certificateInfo.error || 'Certificate is invalid',
        errorCode: certificateInfo.errorCode || 'CERT_UNTRUSTED',
      });
      state.invalid = true;
    }
  } else if (certificateInfo.valid && Number.isFinite(certificateInfo.daysRemaining)) {
    for (const threshold of CERTIFICATE_ALERT_THRESHOLDS) {
      if (certificateInfo.daysRemaining <= threshold && !state.thresholds.includes(threshold)) {
        alerts.push({
          threshold,
          daysRemaining: certificateInfo.daysRemaining,
          expired: false,
          invalid: false,
        });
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
        expired: state.expired,
        invalid: state.invalid,
      },
    },
  });

  const suppressNotifications = dependencies.suppressNotifications !== undefined
    ? Boolean(dependencies.suppressNotifications)
    : (alerts.length > 0 ? await isMonitorUnderMaintenance(db, monitor, now) : false);

  const notify = dependencies.dispatchCertificateNotification || dispatchCertificateNotification;
  if (!suppressNotifications) {
    for (const alert of alerts) {
      await notify({ monitor, certificateInfo, alert, db, registry: dependencies.registry });
    }
  }

  return {
    checked: true,
    certificateInfo,
    alerts: suppressNotifications ? [] : alerts,
    suppressedAlertCount: suppressNotifications ? alerts.length : 0,
  };
}

module.exports = {
  CERTIFICATE_CHECK_INTERVAL_MS,
  CERTIFICATE_ALERT_THRESHOLDS,
  checkMonitorCertificate,
  isMonitorUnderMaintenance,
};
