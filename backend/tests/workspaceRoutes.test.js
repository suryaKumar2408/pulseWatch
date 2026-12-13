'use strict';

const request = require('supertest');
const jwt = require('jsonwebtoken');
const createApp = require('../src/app');
const createMockDb = require('./helpers/mockDb');
const { hashInvitationToken } = require('../src/workspaces/invitations');

jest.mock('../src/lib/db', () => ({
  getDb: jest.fn(),
  disconnectDb: jest.fn().mockResolvedValue(undefined),
  pingDb: jest.fn().mockResolvedValue(true),
}));

jest.mock('../src/lib/redis', () => ({
  getRedis: jest.fn(),
  pingRedis: jest.fn().mockResolvedValue(true),
  disconnectRedis: jest.fn().mockResolvedValue(undefined),
}));

const { getDb } = require('../src/lib/db');

const USER_ID = 'workspace-user';
const TOKEN = jwt.sign({ sub: USER_ID }, process.env.JWT_SECRET, { expiresIn: '15m' });
const AUTH_HEADER = `Bearer ${TOKEN}`;

describe('workspace invitation API', () => {
  let app;
  let db;

  beforeEach(() => {
    db = createMockDb();
    getDb.mockReturnValue(db);
    app = createApp();
  });

  it('creates an email-bound invitation while persisting only a token hash', async () => {
    db.workspaceInvitation.create.mockImplementation(async ({ data }) => ({
      id: 'invitation-1',
      email: data.email,
      expiresAt: data.expiresAt,
    }));

    const response = await request(app)
      .post('/api/v1/workspaces/invitations')
      .set('Authorization', AUTH_HEADER)
      .send({ email: 'Member@Example.com' });

    expect(response.status).toBe(201);
    const stored = db.workspaceInvitation.create.mock.calls[0][0].data;
    expect(stored.email).toBe('member@example.com');
    expect(stored.tokenHash).toBe(hashInvitationToken(response.body.data.token));
    expect(stored.tokenHash).not.toBe(response.body.data.token);
    expect(stored.workspaceId).toBe('personal_workspace-user');
  });

  it('rejects invitation creation by a MEMBER', async () => {
    db.membership.findFirst.mockResolvedValue({
      workspaceId: 'workspace-test',
      userId: USER_ID,
      role: 'MEMBER',
    });

    const response = await request(app)
      .post('/api/v1/workspaces/invitations')
      .set('Authorization', AUTH_HEADER)
      .send({ email: 'Member@Example.com' });

    expect(response.status).toBe(403);
    expect(db.workspaceInvitation.create).not.toHaveBeenCalled();
  });

  it('returns 404 when the caller selects a workspace without membership', async () => {
    db.membership.findFirst.mockResolvedValue(null);

    const response = await request(app)
      .get('/api/v1/monitors')
      .set('Authorization', AUTH_HEADER)
      .set('X-Workspace-Id', 'workspace-b');

    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe('NOT_FOUND');
    expect(db.monitor.findMany).not.toHaveBeenCalled();
  });

  it('does not allow a MEMBER to change notification channels', async () => {
    db.membership.findFirst.mockResolvedValue({
      workspaceId: 'workspace-test',
      userId: USER_ID,
      role: 'MEMBER',
    });

    const response = await request(app)
      .post('/api/v1/notifications/channels')
      .set('Authorization', AUTH_HEADER)
      .send({ channel: 'EMAIL', name: 'Operations', recipient: 'ops@example.com' });

    expect(response.status).toBe(403);
    expect(db.notificationChannelEndpoint.create).not.toHaveBeenCalled();
  });

  it('does not allow a MEMBER to send a notification channel test delivery', async () => {
    db.membership.findFirst.mockResolvedValue({
      workspaceId: 'workspace-test',
      userId: USER_ID,
      role: 'MEMBER',
    });

    const response = await request(app)
      .post('/api/v1/notifications/channels/channel-a/test')
      .set('Authorization', AUTH_HEADER);

    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe('FORBIDDEN');
    expect(db.notificationChannelEndpoint.findFirst).not.toHaveBeenCalled();
  });

  it('does not allow a MEMBER to retry a notification delivery', async () => {
    db.membership.findFirst.mockResolvedValue({
      workspaceId: 'workspace-test',
      userId: USER_ID,
      role: 'MEMBER',
    });

    const response = await request(app)
      .post('/api/v1/notifications/notification-a/retry')
      .set('Authorization', AUTH_HEADER);

    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe('FORBIDDEN');
    expect(db.notification.findUnique).not.toHaveBeenCalled();
  });

  it('does not allow a MEMBER to change member roles or remove members', async () => {
    db.membership.findFirst.mockResolvedValue({
      workspaceId: 'workspace-test',
      userId: USER_ID,
      role: 'MEMBER',
    });
    db.membership.findUnique.mockResolvedValue({
      workspaceId: 'workspace-test',
      userId: 'target-user',
      role: 'MEMBER',
    });

    const roleResponse = await request(app)
      .patch('/api/v1/workspaces/members/target-user')
      .set('Authorization', AUTH_HEADER)
      .send({ role: 'OWNER' });
    const removeResponse = await request(app)
      .delete('/api/v1/workspaces/members/target-user')
      .set('Authorization', AUTH_HEADER);

    expect(roleResponse.status).toBe(403);
    expect(removeResponse.status).toBe(403);
    expect(db.membership.update).not.toHaveBeenCalled();
    expect(db.membership.delete).not.toHaveBeenCalled();
  });

  it('does not allow a MEMBER to export or delete a workspace', async () => {
    db.membership.findFirst.mockResolvedValue({
      workspaceId: 'workspace-test',
      userId: USER_ID,
      role: 'MEMBER',
    });

    const exportResponse = await request(app)
      .get('/api/v1/workspaces/export')
      .set('Authorization', AUTH_HEADER);
    const deleteResponse = await request(app)
      .delete('/api/v1/workspaces')
      .set('Authorization', AUTH_HEADER)
      .send({ confirmation: 'Example Workspace' });

    expect(exportResponse.status).toBe(403);
    expect(deleteResponse.status).toBe(403);
    expect(db.workspace.findMany).not.toHaveBeenCalled();
  });

  it('returns 404, not 403, for a channel id outside the MEMBER workspace', async () => {
    db.membership.findFirst.mockResolvedValue({
      workspaceId: 'workspace-test',
      userId: USER_ID,
      role: 'MEMBER',
    });
    db.notificationChannelEndpoint.findFirst.mockResolvedValue(null);

    const response = await request(app)
      .delete('/api/v1/notifications/channels/channel-b')
      .set('Authorization', AUTH_HEADER);

    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe('NOT_FOUND');
    expect(db.notificationChannelEndpoint.delete).not.toHaveBeenCalled();
  });

  it('does not allow the last OWNER to be demoted or removed', async () => {
    db.membership.findUnique.mockResolvedValue({
      workspaceId: 'personal_workspace-user',
      userId: USER_ID,
      role: 'OWNER',
    });
    db.membership.count.mockResolvedValue(1);

    const demoteResponse = await request(app)
      .patch(`/api/v1/workspaces/members/${USER_ID}`)
      .set('Authorization', AUTH_HEADER)
      .send({ role: 'MEMBER' });
    const removeResponse = await request(app)
      .delete(`/api/v1/workspaces/members/${USER_ID}`)
      .set('Authorization', AUTH_HEADER);

    expect(demoteResponse.status).toBe(409);
    expect(removeResponse.status).toBe(409);
    expect(db.membership.update).not.toHaveBeenCalled();
    expect(db.membership.delete).not.toHaveBeenCalled();
  });

  it.each([
    ['expired', new Date(Date.now() - 1), null, 'invitee@example.com'],
    ['already used', new Date(Date.now() + 60_000), new Date(), 'invitee@example.com'],
    ['wrong email', new Date(Date.now() + 60_000), null, 'someone-else@example.com'],
  ])('does not accept an %s invitation', async (_case, expiresAt, acceptedAt, email) => {
    const invitationToken = 'a1'.repeat(32);
    db.workspaceInvitation.findUnique.mockResolvedValue({
      id: 'invitation-1',
      workspaceId: 'workspace-b',
      email: 'invitee@example.com',
      tokenHash: hashInvitationToken(invitationToken),
      expiresAt,
      acceptedAt,
    });
    db.user.findUnique.mockResolvedValue({ id: USER_ID, email });

    const response = await request(app)
      .post('/api/v1/workspaces/invitations/accept')
      .set('Authorization', AUTH_HEADER)
      .send({ token: invitationToken });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('INVITATION_INVALID');
    expect(db.membership.create).not.toHaveBeenCalled();
  });

  it('claims a live invitation once and adds the authenticated email as MEMBER', async () => {
    const invitationToken = 'b2'.repeat(32);
    db.workspaceInvitation.findUnique.mockResolvedValue({
      id: 'invitation-2',
      workspaceId: 'workspace-b',
      email: 'invitee@example.com',
      tokenHash: hashInvitationToken(invitationToken),
      expiresAt: new Date(Date.now() + 60_000),
      acceptedAt: null,
    });
    db.user.findUnique.mockResolvedValue({ id: USER_ID, email: 'INVITEE@example.com' });

    const response = await request(app)
      .post('/api/v1/workspaces/invitations/accept')
      .set('Authorization', AUTH_HEADER)
      .send({ token: invitationToken });

    expect(response.status).toBe(201);
    expect(db.workspaceInvitation.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'invitation-2',
        workspaceId: 'workspace-b',
        acceptedAt: null,
        expiresAt: { gt: expect.any(Date) },
      },
      data: {
        acceptedAt: expect.any(Date),
        workspaceId: 'workspace-b',
      },
    });
    expect(db.membership.create).toHaveBeenCalledWith({
      data: {
        workspaceId: 'workspace-b',
        userId: USER_ID,
        role: 'MEMBER',
      },
    });
  });
});
