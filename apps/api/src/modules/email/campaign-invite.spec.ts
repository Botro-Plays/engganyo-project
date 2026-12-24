import { BadRequestException } from '@nestjs/common';

import { CampaignInviteService } from './campaign-invite.service';
import { UnsubscribeService } from './unsubscribe.service';

const config = (secret = 'unit-test-access-secret') =>
  ({
    get: (key: string, fallback?: string) =>
      key === 'jwt.accessSecret' ? secret : key === 'app.frontendUrl' ? 'https://engganyo.com' : fallback,
  }) as never;

describe('UnsubscribeService', () => {
  const prisma = { user: { updateMany: jest.fn(), findUnique: jest.fn() } };
  let svc: UnsubscribeService;

  beforeEach(() => {
    jest.resetAllMocks();
    svc = new UnsubscribeService(config(), prisma as never);
  });

  it('round-trips a signed token', () => {
    expect(svc.verify(svc.sign('user_123'))).toBe('user_123');
  });

  it('rejects tampered, truncated and empty tokens', () => {
    const [id, sig] = svc.sign('user_123').split('.');
    const forgedId = Buffer.from('user_999').toString('base64url');
    expect(svc.verify(`${forgedId}.${sig}`)).toBeNull();
    expect(svc.verify(`${id}.${sig.slice(0, -2)}`)).toBeNull();
    expect(svc.verify(id)).toBeNull();
    expect(svc.verify('')).toBeNull();
    expect(svc.verify(undefined)).toBeNull();
  });

  it('rejects a token signed with a different secret', () => {
    const other = new UnsubscribeService(config('another-secret'), prisma as never);
    expect(svc.verify(other.sign('user_123'))).toBeNull();
  });

  it('builds a web page link and an RFC 8058 one-click header', () => {
    const headers = svc.headers('user_123');
    expect(svc.pageUrl('user_123')).toMatch(/^https:\/\/engganyo\.com\/unsubscribe\?token=/);
    expect(headers['List-Unsubscribe']).toMatch(/^<https:\/\/engganyo\.com\/api\/email\/unsubscribe\?token=.+>$/);
    expect(headers['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
  });

  it('opts the user out only for an authentic token', async () => {
    await expect(svc.unsubscribe('garbage')).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.user.updateMany).not.toHaveBeenCalled();

    await svc.unsubscribe(svc.sign('user_123'));
    expect(prisma.user.updateMany).toHaveBeenCalledWith({
      where: { id: 'user_123' },
      data: { marketingEmailsEnabled: false },
    });
  });

  it('re-checks opt-in, status and deletion before a queued send', async () => {
    prisma.user.findUnique.mockResolvedValueOnce({ marketingEmailsEnabled: true, status: 'ACTIVE', deletedAt: null });
    expect(await svc.canReceiveMarketing('u')).toBe(true);
    prisma.user.findUnique.mockResolvedValueOnce({ marketingEmailsEnabled: false, status: 'ACTIVE', deletedAt: null });
    expect(await svc.canReceiveMarketing('u')).toBe(false);
    prisma.user.findUnique.mockResolvedValueOnce({ marketingEmailsEnabled: true, status: 'BANNED', deletedAt: null });
    expect(await svc.canReceiveMarketing('u')).toBe(false);
    prisma.user.findUnique.mockResolvedValueOnce({ marketingEmailsEnabled: true, status: 'ACTIVE', deletedAt: new Date() });
    expect(await svc.canReceiveMarketing('u')).toBe(false);
    prisma.user.findUnique.mockResolvedValueOnce(null);
    expect(await svc.canReceiveMarketing('u')).toBe(false);
  });
});

describe('CampaignInviteService', () => {
  const users = [
    { id: 'a', email: 'a@x.com', username: 'ann' },
    { id: 'b', email: 'b@x.com', username: 'bob' },
    { id: 'c', email: 'c@x.com', username: 'cat' },
    { id: 'd', email: null, username: 'no-email' },
  ];
  const prisma = { user: { findMany: jest.fn(), findUnique: jest.fn() }, auditLog: { create: jest.fn() } };
  const redis = { sismember: jest.fn(), sadd: jest.fn() };
  const emailService = { queueCampaignInvite: jest.fn(), sendTemplateSampleDirect: jest.fn() };
  const unsubscribe = { pageUrl: jest.fn(), headers: jest.fn() };
  let svc: CampaignInviteService;

  beforeEach(() => {
    jest.resetAllMocks();
    prisma.user.findMany.mockResolvedValue(users);
    redis.sismember.mockImplementation(async (_set: string, id: string) => id === 'a');
    svc = new CampaignInviteService(prisma as never, redis as never, emailService as never, unsubscribe as never);
  });

  it('previews counts without queueing anything', async () => {
    const result = await svc.preview('ALL_ACTIVE');
    expect(result).toEqual({ segment: 'ALL_ACTIVE', audience: 4, alreadySent: 1, wouldSend: 2 });
    expect(emailService.queueCampaignInvite).not.toHaveBeenCalled();
  });

  it('only targets opted-in active users, and narrows to users with no campaign', async () => {
    await svc.preview('NO_CAMPAIGN');
    const where = prisma.user.findMany.mock.calls[0][0].where;
    expect(where).toMatchObject({ deletedAt: null, status: 'ACTIVE', marketingEmailsEnabled: true, campaigns: { none: {} } });
    await svc.preview('ALL_ACTIVE');
    expect(prisma.user.findMany.mock.calls[1][0].where.campaigns).toBeUndefined();
  });

  it('skips already-sent users and users without an email, staggers the rest, records them and audits', async () => {
    const result = await svc.send('admin1', 'ALL_ACTIVE', 200);
    expect(result.queued).toBe(2);
    expect(emailService.queueCampaignInvite).toHaveBeenNthCalledWith(1, 'b@x.com', { userId: 'b', username: 'bob' }, 0);
    expect(emailService.queueCampaignInvite).toHaveBeenNthCalledWith(2, 'c@x.com', { userId: 'c', username: 'cat' }, 400);
    expect(redis.sadd).toHaveBeenCalledWith('email:campaign-invite:sent', 'b');
    expect(redis.sadd).toHaveBeenCalledWith('email:campaign-invite:sent', 'c');
    expect(redis.sadd).not.toHaveBeenCalledWith('email:campaign-invite:sent', 'a');
    expect(prisma.auditLog.create.mock.calls[0][0].data).toMatchObject({
      userId: 'admin1',
      action: 'email.campaign_invite_sent',
      metadata: { segment: 'ALL_ACTIVE', queued: 2, remaining: 0 },
    });
  });

  it('honours the per-run limit and reports what is left', async () => {
    const result = await svc.send('admin1', 'ALL_ACTIVE', 1);
    expect(result).toMatchObject({ queued: 1, remaining: 1 });
    expect(emailService.queueCampaignInvite).toHaveBeenCalledTimes(1);
  });

  it('refuses to send when nobody is eligible', async () => {
    redis.sismember.mockResolvedValue(true);
    await expect(svc.send('admin1', 'ALL_ACTIVE', 200)).rejects.toBeInstanceOf(BadRequestException);
    expect(emailService.queueCampaignInvite).not.toHaveBeenCalled();
    expect(prisma.auditLog.create).not.toHaveBeenCalled();
  });

  it('test-sends with a real unsubscribe link and headers for the admin', async () => {
    prisma.user.findUnique.mockResolvedValue({ email: 'admin@x.com' });
    unsubscribe.pageUrl.mockReturnValue('https://engganyo.com/unsubscribe?token=t');
    unsubscribe.headers.mockReturnValue({ 'List-Unsubscribe': '<u>' });
    await svc.sendTest('admin1');
    expect(emailService.sendTemplateSampleDirect).toHaveBeenCalledWith('admin@x.com', 'campaign-invite', {
      unsubscribeUrl: 'https://engganyo.com/unsubscribe?token=t',
      headers: { 'List-Unsubscribe': '<u>' },
    });
  });
});
