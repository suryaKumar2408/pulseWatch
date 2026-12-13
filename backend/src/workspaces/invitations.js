'use strict';

const crypto = require('crypto');

const INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function createInvitationToken() {
  return crypto.randomBytes(32).toString('hex');
}

function hashInvitationToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function validateInvitation(invitation, token, email, now = new Date()) {
  if (!invitation || hashInvitationToken(token) !== invitation.tokenHash) {
    return { valid: false, reason: 'INVALID' };
  }
  if (invitation.acceptedAt) return { valid: false, reason: 'USED' };
  if (new Date(invitation.expiresAt).getTime() <= now.getTime()) {
    return { valid: false, reason: 'EXPIRED' };
  }
  if (invitation.email.toLowerCase() !== email.toLowerCase()) {
    return { valid: false, reason: 'EMAIL_MISMATCH' };
  }
  return { valid: true };
}

module.exports = {
  INVITATION_TTL_MS,
  createInvitationToken,
  hashInvitationToken,
  validateInvitation,
};
