function dayWord(days) {
  return days === 1 ? 'day' : 'days';
}

export function formatSslIssuer(issuer) {
  if (!issuer) return null;
  if (typeof issuer === 'string') return issuer;
  return issuer.O || issuer.CN || issuer.C || null;
}

export function getSslDisplay(monitor) {
  const info = monitor?.certificateInfo || null;
  const isHttp = typeof monitor?.url === 'string' && monitor.url.toLowerCase().startsWith('http://');
  const status = info?.status;
  const days = typeof info?.daysRemaining === 'number' && Number.isFinite(info.daysRemaining)
    ? info.daysRemaining
    : null;

  if (status === 'NOT_APPLICABLE' || (!info && isHttp)) {
    return {
      status: 'NOT_APPLICABLE',
      text: 'Not applicable',
      cardText: 'SSL · Not applicable',
      detailText: 'Not applicable (HTTP URL)',
      tone: 'muted',
      daysRemaining: null,
    };
  }

  if (status === 'CHECK_FAILED') {
    return {
      status: 'CHECK_FAILED',
      text: 'Check failed',
      cardText: 'SSL · Check failed',
      detailText: info?.error ? `Check failed (${info.error})` : 'Check failed',
      tone: 'warn',
      daysRemaining: null,
    };
  }

  if (status === 'EXPIRED') {
    return {
      status: 'EXPIRED',
      text: 'Expired',
      cardText: 'SSL · Expired',
      detailText: info?.error || 'Certificate has expired',
      tone: 'danger',
      daysRemaining: days,
    };
  }

  if (status === 'INVALID') {
    return {
      status: 'INVALID',
      text: 'Invalid',
      cardText: 'SSL · Invalid',
      detailText: info?.error || 'Certificate is invalid',
      tone: 'danger',
      daysRemaining: days,
    };
  }

  if (status === 'EXPIRING_SOON') {
    const label = days !== null ? `Expiring in ${days} ${dayWord(days)}` : 'Expiring soon';
    return {
      status: 'EXPIRING_SOON',
      text: label,
      cardText: `SSL · ${label}`,
      detailText: days !== null ? `Expiring in ${days} ${dayWord(days)}` : 'Expiring soon',
      tone: 'warn',
      daysRemaining: days,
    };
  }

  if (status === 'VALID') {
    const label = days !== null ? `${days} ${dayWord(days)}` : 'Valid';
    return {
      status: 'VALID',
      text: label,
      cardText: `SSL · ${label}`,
      detailText: days !== null ? `${days} ${dayWord(days)} remaining` : 'Valid',
      tone: 'ok',
      daysRemaining: days,
    };
  }

  // Fallback for legacy certificateInfo records written before status field was added
  if (info?.valid === false && (info?.validTo || info?.expiresAt)) {
    const expired = (days !== null && days <= 0) || info?.error === 'Certificate has expired';
    return expired
      ? {
        status: 'EXPIRED',
        text: 'Expired',
        cardText: 'SSL · Expired',
        detailText: info?.error || 'Certificate has expired',
        tone: 'danger',
        daysRemaining: days,
      }
      : {
        status: 'INVALID',
        text: 'Invalid',
        cardText: 'SSL · Invalid',
        detailText: info?.error || 'Certificate is invalid',
        tone: 'danger',
        daysRemaining: days,
      };
  }

  if (info?.valid === false && info?.error) {
    return {
      status: 'CHECK_FAILED',
      text: 'Check failed',
      cardText: 'SSL · Check failed',
      detailText: `Check failed (${info.error})`,
      tone: 'warn',
      daysRemaining: null,
    };
  }

  if (days !== null) {
    const label = `${days} ${dayWord(days)}`;
    return {
      status: days <= 0 ? 'EXPIRED' : days <= 14 ? 'EXPIRING_SOON' : 'VALID',
      text: label,
      cardText: `SSL · ${label}`,
      detailText: `${days} ${dayWord(days)} remaining`,
      tone: days <= 7 ? 'danger' : days <= 14 ? 'warn' : 'ok',
      daysRemaining: days,
    };
  }

  return {
    status: 'UNCHECKED',
    text: 'Not checked',
    cardText: 'SSL · Not checked',
    detailText: 'waiting for first check',
    tone: 'muted',
    daysRemaining: null,
  };
}

export function getNearestSslExpiryDays(monitors = []) {
  const daysList = monitors
    .filter((monitor) => {
      if (monitor?.certificateInfo?.status === 'NOT_APPLICABLE') return false;
      if (typeof monitor?.url === 'string' && !monitor.url.toLowerCase().startsWith('https://')) {
        return false;
      }
      return true;
    })
    .map((monitor) => monitor?.certificateInfo?.daysRemaining)
    .filter((days) => typeof days === 'number' && Number.isFinite(days));

  return daysList.length ? Math.min(...daysList) : null;
}
