/**
 * PostgreSQL-backed integration tests for the live Telegram bot directory.
 * Requires TEST_DATABASE_URL - skipped when unset.
 *
 * Proves sweep upsert + stale row removal, main/clone filtering, search,
 * sorting, pagination, select-all keys, and that channels are listed but
 * never flagged as announceable.
 */
import { PrismaClient } from '@prisma/client';

import { PrismaService } from '../../database/prisma.service';
import { TelegramDirectoryService } from './telegram-directory.service';

const TEST_DB = process.env.TEST_DATABASE_URL;
const run = TEST_DB ? describe : describe.skip;

run('telegram directory (PostgreSQL)', () => {
  let prisma: PrismaClient;
  let service: TelegramDirectoryService;

  beforeAll(async () => {
    prisma = new PrismaClient({ datasources: { db: { url: TEST_DB } } });
    await prisma.$connect();
    service = new TelegramDirectoryService(prisma as unknown as PrismaService);
    await prisma.telegramDirectoryUser.deleteMany();
    await prisma.telegramDirectoryChat.deleteMany();
    await prisma.telegramDirectoryBot.deleteMany();
  });

  afterAll(async () => {
    await prisma.telegramDirectoryUser.deleteMany();
    await prisma.telegramDirectoryChat.deleteMany();
    await prisma.telegramDirectoryBot.deleteMany();
    await prisma.$disconnect();
  });

  const bots = [
    { botId: '999', label: '@MainBot (main)', isMain: true, active: true, userCount: 2, groupCount: 1, channelCount: 0 },
    { botId: '202', label: '@CloneBot', isMain: false, active: true, ownerId: '101', userCount: 1, groupCount: 1, channelCount: 1 },
  ];
  const users = [
    { botId: '999', userId: '101', botLabel: '@MainBot (main)', isMain: true, firstName: 'Ada', lastName: 'Lovelace', username: 'ada', lang: 'en', started: true, seenAt: 1_770_000_300 },
    { botId: '999', userId: '102', botLabel: '@MainBot (main)', isMain: true, firstName: 'Bob', username: 'bob', lang: 'tl', started: true, seenAt: 1_770_000_200 },
    { botId: '202', userId: '101', botLabel: '@CloneBot', isMain: false, firstName: 'Ada', lastName: 'Lovelace', username: 'ada', lang: 'en', started: true, seenAt: 1_770_000_100 },
  ];
  const chats = [
    { botId: '999', chatId: '-1001', botLabel: '@MainBot (main)', isMain: true, title: 'Main Group', type: 'supergroup', memberCount: 42, active: true, banned: false, seenAt: 1_770_000_000 },
    { botId: '202', chatId: '-1002', botLabel: '@CloneBot', isMain: false, title: 'Clone Group', type: 'group', memberCount: 7, active: true, banned: false, seenAt: 1_770_000_000 },
    { botId: '202', chatId: '-2002', botLabel: '@CloneBot', isMain: false, title: 'Clone Channel', type: 'channel', memberCount: 500, active: true, banned: false, seenAt: 1_770_000_000 },
  ];

  it('syncs a sweep and lists main and clone rows', async () => {
    await service.sync({ kind: 'bots', sweep: 's1', rows: bots });
    await service.sync({ kind: 'users', sweep: 's1', rows: users });
    await service.sync({ kind: 'chats', sweep: 's1', rows: chats });
    for (const kind of ['bots', 'users', 'chats'] as const) await service.finish({ kind, sweep: 's1' });

    const summary = await service.summary();
    expect(summary.bots.map((b) => b.label)).toEqual(['@MainBot (main)', '@CloneBot']);
    expect(summary.totals).toEqual({ users: 3, groups: 2, channels: 1 });
    expect(summary.bots.find((b) => b.botId === '202')).toMatchObject({ users: 1, groups: 1, channels: 1, isMain: false });

    expect((await service.listUsers({ bot: 'main' })).total).toBe(2);
    expect((await service.listUsers({ bot: 'clones' })).total).toBe(1);
    expect((await service.listUsers({ bot: '202' })).rows[0].key).toBe('202:101');
  });

  it('searches, sorts, and paginates', async () => {
    expect((await service.listUsers({ q: '@bob' })).rows.map((r) => r.userId)).toEqual(['102']);
    expect((await service.listUsers({ q: 'clonebot' })).total).toBe(1);
    const byName = await service.listUsers({ sort: 'name', dir: 'asc', limit: 2 });
    expect(byName.rows.map((r) => r.firstName)).toEqual(['Ada', 'Ada']);
    const page2 = await service.listUsers({ sort: 'name', dir: 'asc', limit: 2, page: 2 });
    expect(page2.rows.map((r) => r.firstName)).toEqual(['Bob']);
    const bySeen = await service.listUsers({ sort: 'seen', dir: 'desc' });
    expect(bySeen.rows[0].userId).toBe('101');
    expect(bySeen.rows[0].botId).toBe('999');
  });

  it('lists channels as not announceable and keeps them out of group ids', async () => {
    const all = await service.listChats({});
    expect(all.total).toBe(3);
    expect(all.rows.find((r) => r.type === 'channel')?.announceable).toBe(false);
    expect(all.rows.filter((r) => r.type !== 'channel').every((r) => r.announceable)).toBe(true);
    expect((await service.listChats({ type: 'channel' })).total).toBe(1);
    expect((await service.listChats({ type: 'groups', sort: 'members', dir: 'desc' })).rows[0].title).toBe('Main Group');
    const ids = await service.groupIds({});
    expect(ids.chatIds.sort()).toEqual([-1002, -1001].sort());
  });

  it('returns select-all keys for the active filter', async () => {
    const everyone = await service.userKeys({});
    expect(everyone.keys.sort()).toEqual(['202:101', '999:101', '999:102']);
    expect((await service.userKeys({ bot: 'clones' })).keys).toEqual(['202:101']);
  });

  it('removes rows a finished sweep no longer contains', async () => {
    await service.sync({ kind: 'users', sweep: 's2', rows: users.slice(0, 2) });
    const removed = await service.finish({ kind: 'users', sweep: 's2' });
    expect(removed.removed).toBe(1);
    expect((await service.listUsers({})).total).toBe(2);
  });

  it('rejects malformed rows', async () => {
    await expect(
      service.sync({ kind: 'users', sweep: 's3', rows: [{ botId: 'abc', userId: '1' }] }),
    ).rejects.toThrow('botId must be a numeric id');
    await expect(
      service.sync({ kind: 'chats', sweep: 's3', rows: [{ botId: '1', chatId: '-5', type: 'private' }] }),
    ).rejects.toThrow('type must be group, supergroup, or channel');
  });
});
