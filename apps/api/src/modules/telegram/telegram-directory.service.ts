import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { PrismaService } from '../../database/prisma.service';
import type {
  DirectoryFinishDto,
  DirectoryQueryDto,
  DirectorySyncDto,
} from './telegram-directory.dto';

const ID_RE = /^-?\d{1,20}$/;
const CHAT_TYPES = new Set(['group', 'supergroup', 'channel']);
const MAX_KEYS = 3000;

const str = (value: unknown, max: number): string | null => {
  if (value === null || value === undefined) return null;
  const out = String(value)
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .trim()
    .slice(0, max);
  return out || null;
};
const id = (value: unknown, field: string): string => {
  const out = String(value ?? '');
  if (!ID_RE.test(out)) throw new BadRequestException(`${field} must be a numeric id`);
  return out;
};
const int = (value: unknown): number => {
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(0, Math.min(Math.trunc(n), 2_000_000_000)) : 0;
};
const date = (value: unknown): Date => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? new Date(Math.min(n, 4_000_000_000) * 1000) : new Date(0);
};

const USER_SORT: Record<string, string> = {
  name: 'firstName',
  username: 'username',
  userId: 'userId',
  bot: 'botLabel',
  lang: 'lang',
  started: 'started',
  seen: 'seenAt',
};
const CHAT_SORT: Record<string, string> = {
  title: 'title',
  type: 'type',
  bot: 'botLabel',
  members: 'memberCount',
  state: 'active',
  seen: 'seenAt',
  chatId: 'chatId',
};

@Injectable()
export class TelegramDirectoryService {
  constructor(private readonly prisma: PrismaService) {}

  async sync(dto: DirectorySyncDto) {
    const sweep = dto.sweep;
    const now = new Date();
    if (dto.kind === 'bots') {
      const ops = dto.rows.map((r) => {
        const botId = id(r.botId, 'botId');
        const data = {
          label: str(r.label, 120) ?? 'bot',
          isMain: r.isMain === true,
          active: r.active !== false,
          ownerId: r.ownerId ? id(r.ownerId, 'ownerId') : null,
          ownerLabel: str(r.ownerLabel, 120),
          userCount: int(r.userCount),
          groupCount: int(r.groupCount),
          channelCount: int(r.channelCount),
          sweep,
          syncedAt: now,
        };
        return this.prisma.telegramDirectoryBot.upsert({
          where: { botId },
          update: data,
          create: { botId, ...data },
        });
      });
      await this.prisma.$transaction(ops);
    } else if (dto.kind === 'users') {
      const ops = dto.rows.map((r) => {
        const botId = id(r.botId, 'botId');
        const userId = id(r.userId, 'userId');
        const data = {
          botLabel: str(r.botLabel, 120) ?? botId,
          isMain: r.isMain === true,
          firstName: str(r.firstName, 128),
          lastName: str(r.lastName, 128),
          username: str(r.username, 64),
          lang: str(r.lang, 16),
          started: r.started === true,
          seenAt: date(r.seenAt),
          sweep,
          syncedAt: now,
        };
        return this.prisma.telegramDirectoryUser.upsert({
          where: { botId_userId: { botId, userId } },
          update: data,
          create: { botId, userId, ...data },
        });
      });
      await this.prisma.$transaction(ops);
    } else if (dto.kind === 'chats') {
      const ops = dto.rows.map((r) => {
        const botId = id(r.botId, 'botId');
        const chatId = id(r.chatId, 'chatId');
        const type = String(r.type ?? '');
        if (!CHAT_TYPES.has(type))
          throw new BadRequestException('type must be group, supergroup, or channel');
        const data = {
          botLabel: str(r.botLabel, 120) ?? botId,
          isMain: r.isMain === true,
          title: str(r.title, 256),
          type,
          memberCount: int(r.memberCount),
          active: r.active !== false,
          banned: r.banned === true,
          seenAt: date(r.seenAt),
          sweep,
          syncedAt: now,
        };
        return this.prisma.telegramDirectoryChat.upsert({
          where: { botId_chatId: { botId, chatId } },
          update: data,
          create: { botId, chatId, ...data },
        });
      });
      await this.prisma.$transaction(ops);
    } else if (dto.kind === 'blocklist') {
      const ops = dto.rows.map((r) => {
        const userId = id(r.userId, 'userId');
        const data = {
          reason: str(r.reason, 300),
          until: BigInt(Math.max(0, Math.min(Math.trunc(Number(r.until) || 0), 9_000_000_000_000))),
          firstName: str(r.firstName, 128),
          username: str(r.username, 64),
          createdAt: date(r.createdAt),
          sweep,
          syncedAt: now,
        };
        return this.prisma.telegramDirectoryBlocklist.upsert({
          where: { userId },
          update: data,
          create: { userId, ...data },
        });
      });
      await this.prisma.$transaction(ops);
    } else if (dto.kind === 'state') {
      const row = dto.rows[0] ?? {};
      const whitelist = Array.isArray(row.whitelist)
        ? row.whitelist.slice(0, 500).map((v) => String(v).slice(0, 200))
        : [];
      await this.prisma.telegramBotState.upsert({
        where: { id: 'main' },
        update: { reduced: row.reduced === true, whitelist, syncedAt: now },
        create: { id: 'main', reduced: row.reduced === true, whitelist, syncedAt: now },
      });
    } else {
      const ops = dto.rows.map((r) => {
        const aid = Math.trunc(Number(r.id));
        if (!Number.isSafeInteger(aid) || aid <= 0)
          throw new BadRequestException('announcement id must be a positive integer');
        const aud = typeof r.audience === 'object' && r.audience !== null ? r.audience : {};
        const data = {
          snippet: str(r.snippet, 300) ?? '',
          hasMedia: r.hasMedia === true,
          hasButtons: r.hasButtons === true,
          audience: aud as Prisma.InputJsonValue,
          sent: int(r.sent),
          failed: int(r.failed),
          active: r.active !== false,
          createdAt: date(r.createdAt),
          lastAt: Number(r.lastAt) > 0 ? date(r.lastAt) : null,
          sweep,
          syncedAt: now,
        };
        return this.prisma.telegramDirectoryAnnouncement.upsert({
          where: { id: aid },
          update: data,
          create: { id: aid, ...data },
        });
      });
      await this.prisma.$transaction(ops);
    }
    return { kind: dto.kind, accepted: dto.rows.length };
  }

  async finish(dto: DirectoryFinishDto) {
    const where = { sweep: { not: dto.sweep } };
    if (dto.kind === 'state') return { kind: dto.kind, removed: 0 };
    const result =
      dto.kind === 'bots'
        ? await this.prisma.telegramDirectoryBot.deleteMany({ where })
        : dto.kind === 'users'
          ? await this.prisma.telegramDirectoryUser.deleteMany({ where })
          : dto.kind === 'blocklist'
            ? await this.prisma.telegramDirectoryBlocklist.deleteMany({ where })
            : dto.kind === 'announcements'
              ? await this.prisma.telegramDirectoryAnnouncement.deleteMany({ where })
              : await this.prisma.telegramDirectoryChat.deleteMany({ where });
    return { kind: dto.kind, removed: result.count };
  }

  private botFilter(bot?: string): { botId?: string; isMain?: boolean } {
    if (!bot || bot === 'all') return {};
    if (bot === 'main') return { isMain: true };
    if (bot === 'clones') return { isMain: false };
    if (!ID_RE.test(bot))
      throw new BadRequestException('bot must be all, main, clones, or a bot id');
    return { botId: bot };
  }

  private usersWhere(query: DirectoryQueryDto): Prisma.TelegramDirectoryUserWhereInput {
    const where: Prisma.TelegramDirectoryUserWhereInput = { ...this.botFilter(query.bot) };
    if (query.started) where.started = query.started === 'true';
    const q = query.q?.trim();
    if (q) {
      const like = { contains: q.replace(/^@/, ''), mode: 'insensitive' as const };
      where.OR = [
        { firstName: like },
        { lastName: like },
        { username: like },
        { userId: { contains: q } },
        { botLabel: like },
      ];
    }
    return where;
  }

  private chatsWhere(query: DirectoryQueryDto): Prisma.TelegramDirectoryChatWhereInput {
    const where: Prisma.TelegramDirectoryChatWhereInput = { ...this.botFilter(query.bot) };
    if (query.type === 'groups') where.type = { in: ['group', 'supergroup'] };
    else if (query.type === 'channel') where.type = 'channel';
    else if (query.type) throw new BadRequestException('type must be groups or channel');
    const q = query.q?.trim();
    if (q) {
      const like = { contains: q, mode: 'insensitive' as const };
      where.OR = [{ title: like }, { chatId: { contains: q } }, { botLabel: like }];
    }
    return where;
  }

  async summary() {
    const [bots, users, chats, lastUser, lastChat] = await Promise.all([
      this.prisma.telegramDirectoryBot.findMany({
        orderBy: [{ isMain: 'desc' }, { label: 'asc' }],
      }),
      this.prisma.telegramDirectoryUser.groupBy({ by: ['botId'], _count: { _all: true } }),
      this.prisma.telegramDirectoryChat.groupBy({ by: ['botId', 'type'], _count: { _all: true } }),
      this.prisma.telegramDirectoryUser.aggregate({ _max: { syncedAt: true } }),
      this.prisma.telegramDirectoryChat.aggregate({ _max: { syncedAt: true } }),
    ]);
    const userCount = new Map(users.map((u) => [u.botId, u._count._all]));
    const rows = bots.map((b) => {
      const mine = chats.filter((c) => c.botId === b.botId);
      const count = (pred: (type: string) => boolean) =>
        mine.filter((c) => pred(c.type)).reduce((n, c) => n + c._count._all, 0);
      return {
        botId: b.botId,
        label: b.label,
        isMain: b.isMain,
        active: b.active,
        ownerId: b.ownerId,
        ownerLabel: b.ownerLabel,
        users: userCount.get(b.botId) ?? 0,
        groups: count((t) => t !== 'channel'),
        channels: count((t) => t === 'channel'),
      };
    });
    const stamps = [
      ...bots.map((b) => b.syncedAt.getTime()),
      lastUser._max.syncedAt?.getTime() ?? 0,
      lastChat._max.syncedAt?.getTime() ?? 0,
    ];
    const latest = Math.max(0, ...stamps);
    return {
      bots: rows,
      totals: {
        users: rows.reduce((n, b) => n + b.users, 0),
        groups: rows.reduce((n, b) => n + b.groups, 0),
        channels: rows.reduce((n, b) => n + b.channels, 0),
      },
      lastSyncAt: latest ? new Date(latest).toISOString() : null,
    };
  }

  async listUsers(query: DirectoryQueryDto) {
    const where = this.usersWhere(query);
    const limit = query.limit ?? 25;
    const page = query.page ?? 1;
    const field = USER_SORT[query.sort ?? 'seen'] ?? 'seenAt';
    const dir = query.dir ?? 'desc';
    const [total, rows] = await Promise.all([
      this.prisma.telegramDirectoryUser.count({ where }),
      this.prisma.telegramDirectoryUser.findMany({
        where,
        orderBy: [{ [field]: dir }, { userId: 'asc' }, { botId: 'asc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
    ]);
    return {
      total,
      page,
      limit,
      rows: rows.map((r) => ({
        key: `${r.botId}:${r.userId}`,
        botId: r.botId,
        botLabel: r.botLabel,
        isMain: r.isMain,
        userId: r.userId,
        firstName: r.firstName,
        lastName: r.lastName,
        username: r.username,
        lang: r.lang,
        started: r.started,
        seenAt: r.seenAt.toISOString(),
      })),
    };
  }

  async listChats(query: DirectoryQueryDto) {
    const where = this.chatsWhere(query);
    const limit = query.limit ?? 25;
    const page = query.page ?? 1;
    const field = CHAT_SORT[query.sort ?? 'seen'] ?? 'seenAt';
    const dir = query.dir ?? 'desc';
    const [total, rows] = await Promise.all([
      this.prisma.telegramDirectoryChat.count({ where }),
      this.prisma.telegramDirectoryChat.findMany({
        where,
        orderBy: [{ [field]: dir }, { chatId: 'asc' }, { botId: 'asc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
    ]);
    return {
      total,
      page,
      limit,
      rows: rows.map((r) => ({
        key: `${r.botId}:${r.chatId}`,
        botId: r.botId,
        botLabel: r.botLabel,
        isMain: r.isMain,
        chatId: r.chatId,
        title: r.title,
        type: r.type,
        memberCount: r.memberCount,
        active: r.active,
        banned: r.banned,
        seenAt: r.seenAt.toISOString(),
        announceable: r.type !== 'channel',
      })),
    };
  }

  // One sorted feed of every entity the bots know: each bot first, then its
  // groups, channels and people - so the admin sees the whole audience in a
  // single table instead of four separate lists.
  async listAll(query: DirectoryQueryDto) {
    const limit = query.limit ?? 25;
    const page = query.page ?? 1;
    const dir = query.dir === 'desc' ? 'DESC' : 'ASC';
    const kinds: Record<string, string> = {
      bots: 'bot',
      groups: 'group',
      channels: 'channel',
      channel: 'channel',
      people: 'person',
      users: 'person',
    };
    const kind = query.type ? kinds[query.type] : null;
    if (query.type && !kind) {
      throw new BadRequestException('type must be bots, groups, channels, or people');
    }
    const bf = this.botFilter(query.bot);
    const raw = query.q?.trim();
    const like = raw ? `%${raw.replace(/^@/, '')}%` : null;

    const ORDER: Record<string, string> = {
      type: 'u.kind_order',
      name: 'u.label',
      bot: 'u.bot_label',
      members: 'u.members',
      seen: 'u.seen_at',
    };
    const sortCol = ORDER[query.sort ?? 'type'] ?? 'u.kind_order';
    const orderBy =
      query.sort && query.sort !== 'type'
        ? `${sortCol} ${dir}, u.kind_order ASC, u.is_main DESC, u.label ASC, u.bot_id ASC, u.ref ASC`
        : `u.kind_order ${dir === 'DESC' ? 'DESC' : 'ASC'}, u.is_main DESC, u.label ASC, u.bot_id ASC, u.ref ASC`;

    const union = Prisma.sql`
      SELECT 'bot' AS kind, 0 AS kind_order,
             b.bot_id AS ref, b.bot_id, b.label, COALESCE(b.owner_label, '') AS sub,
             b.label AS bot_label, b.is_main, 'bot' AS subtype,
             (b.user_count + b.group_count + b.channel_count) AS members,
             b.active, false AS banned, true AS started, b.synced_at AS seen_at
      FROM telegram_directory_bots b
      UNION ALL
      SELECT 'group', 1, c.chat_id, c.bot_id, COALESCE(c.title, 'Untitled'), '',
             c.bot_label, c.is_main, c.type, c.member_count,
             c.active, c.banned, true, c.seen_at
      FROM telegram_directory_chats c WHERE c.type <> 'channel'
      UNION ALL
      SELECT 'channel', 2, c.chat_id, c.bot_id, COALESCE(c.title, 'Untitled'), '',
             c.bot_label, c.is_main, c.type, c.member_count,
             c.active, c.banned, true, c.seen_at
      FROM telegram_directory_chats c WHERE c.type = 'channel'
      UNION ALL
      SELECT 'person', 3, u.user_id, u.bot_id,
             COALESCE(NULLIF(TRIM(COALESCE(u.first_name, '') || ' ' || COALESCE(u.last_name, '')), ''), u.username, u.user_id),
             COALESCE(u.username, ''), u.bot_label, u.is_main, 'user', 0,
             u.started, false, u.started, u.seen_at
      FROM telegram_directory_users u`;

    const rows = await this.prisma.$queryRaw<Array<{
      kind: string; kind_order: number; ref: string; bot_id: string; label: string;
      sub: string; bot_label: string; is_main: boolean; subtype: string;
      members: number; active: boolean; banned: boolean; started: boolean;
      seen_at: Date; total: bigint;
    }>>(Prisma.sql`
      SELECT u.*, COUNT(*) OVER() AS total FROM (${union}) u
      WHERE (${kind}::text IS NULL OR u.kind = ${kind ?? ''})
        AND (${bf.botId ?? null}::text IS NULL OR u.bot_id = ${bf.botId ?? ''})
        AND (${bf.isMain ?? null}::boolean IS NULL OR u.is_main = ${bf.isMain ?? false})
        AND (${like}::text IS NULL OR u.label ILIKE ${like ?? ''} OR u.sub ILIKE ${like ?? ''}
             OR u.ref ILIKE ${like ?? ''} OR u.bot_label ILIKE ${like ?? ''})
      ORDER BY ${Prisma.raw(orderBy)}
      LIMIT ${limit} OFFSET ${(page - 1) * limit}`);

    const total = rows.length ? Number(rows[0].total) : 0;
    return {
      total,
      page,
      limit,
      rows: rows.map((r) => ({
        kind: r.kind,
        key: `${r.bot_id}:${r.ref}`,
        ref: r.ref,
        botId: r.bot_id,
        botLabel: r.bot_label,
        isMain: r.is_main,
        label: r.label,
        sub: r.sub,
        subtype: r.subtype,
        members: r.members,
        active: r.active,
        banned: r.banned,
        started: r.started,
        seenAt: r.seen_at.toISOString(),
        selectable:
          r.kind === 'channel' ? null : r.kind === 'bot' ? 'bot' : r.kind === 'group' ? 'group' : 'person',
      })),
    };
  }

  async userKeys(query: DirectoryQueryDto) {
    const where = this.usersWhere(query);
    const [total, rows] = await Promise.all([
      this.prisma.telegramDirectoryUser.count({ where }),
      this.prisma.telegramDirectoryUser.findMany({
        where,
        select: { botId: true, userId: true },
        orderBy: [{ botId: 'asc' }, { userId: 'asc' }],
        take: MAX_KEYS,
      }),
    ]);
    return { total, limit: MAX_KEYS, keys: rows.map((r) => `${r.botId}:${r.userId}`) };
  }

  async groupIds(query: DirectoryQueryDto) {
    const where = { ...this.chatsWhere({ ...query, type: 'groups' }), active: true, banned: false };
    const [total, rows] = await Promise.all([
      this.prisma.telegramDirectoryChat.count({ where }),
      this.prisma.telegramDirectoryChat.findMany({
        where,
        select: { chatId: true },
        distinct: ['chatId'],
        orderBy: { chatId: 'asc' },
        take: 500,
      }),
    ]);
    return { total, limit: 500, chatIds: rows.map((r) => Number(r.chatId)) };
  }

  async blocklist() {
    const rows = await this.prisma.telegramDirectoryBlocklist.findMany({
      orderBy: { createdAt: 'desc' },
      take: 2000,
    });
    return {
      entries: rows.map((r) => ({
        userId: r.userId,
        reason: r.reason,
        until: Number(r.until),
        createdAt: r.createdAt.toISOString(),
        firstName: r.firstName,
        username: r.username,
      })),
      total: rows.length,
      syncedAt: rows[0]?.syncedAt.toISOString() ?? null,
    };
  }

  async state() {
    const row = await this.prisma.telegramBotState.findUnique({ where: { id: 'main' } });
    return {
      reduced: row?.reduced ?? false,
      whitelist: Array.isArray(row?.whitelist) ? row.whitelist : [],
      syncedAt: row?.syncedAt.toISOString() ?? null,
    };
  }

  async announcements() {
    const rows = await this.prisma.telegramDirectoryAnnouncement.findMany({
      orderBy: { id: 'desc' },
      take: 200,
    });
    return {
      announcements: rows.map((r) => ({
        id: r.id,
        snippet: r.snippet,
        hasMedia: r.hasMedia,
        hasButtons: r.hasButtons,
        audience: r.audience,
        sent: r.sent,
        failed: r.failed,
        active: r.active,
        createdAt: r.createdAt.toISOString(),
        lastAt: r.lastAt?.toISOString() ?? null,
      })),
      syncedAt: rows[0]?.syncedAt.toISOString() ?? null,
    };
  }
}
