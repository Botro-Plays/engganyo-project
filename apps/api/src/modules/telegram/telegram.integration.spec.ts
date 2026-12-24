/**
 * PostgreSQL-backed integration tests for the durable Telegram update
 * inbox and bot channel guards. Requires TEST_DATABASE_URL - skipped when unset.
 *
 * Proves:
 * - every claim issues a fencing claim token - a stale attempt is fenced
 *   even when the worker id is reused;
 * - effects are bound to the immutable input persisted at ingest;
 * - crash before effects, crash after effects, duplicate delivery,
 *   concurrent workers, out-of-order, and process-restart sweeps all
 *   recover without Telegram redelivery;
 * - attempts are bounded: exhausted claims go DEAD for inspection;
 * - the bot channel fails closed without a key, validates bodies over HTTP,
 *   and directory/attachment endpoints are key-protected.
 *
 * Account linking (challenges, claims, site unlink) was removed - user
 * commands resolve to a generic 'info' outcome.
 */
import { ConflictException, INestApplication, NotFoundException, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { AddressInfo } from 'net';
import { PrismaClient, TelegramUpdateInboxStatus } from '@prisma/client';

import { PrismaService } from '../../database/prisma.service';
import { TelegramBotService } from './telegram-bot.service';
import { TelegramAdminService } from './telegram-admin.service';
import { TelegramDirectoryService } from './telegram-directory.service';
import { TelegramAttachmentService } from './telegram-attachment.service';
import { TelegramBotController } from './telegram.controller';
import { TelegramFeatureGuard, TelegramBotKeyGuard } from './telegram.guards';

const TEST_DB = process.env.TEST_DATABASE_URL;
const run = TEST_DB ? describe : describe.skip;

const cfg = (over: Record<string, unknown> = {}) =>
  new ConfigService({
    app: {
      features: { telegramLinking: true },
      telegram: {
        botServiceKey: 'svc-key-test',
        botUsername: 'EngganyoBot',
        challengeTtlMs: 600_000,
        inboxLeaseMs: 60_000,
        inboxMaxAttempts: 3,
        ...over,
      },
    },
  });

run('telegram phase 1 - real PostgreSQL', () => {
  jest.setTimeout(90000);

  let prisma: PrismaClient;
  let bot: TelegramBotService;
  let tgSeq = 9_000_000_000_000;
  const tgId = () => {
    tgSeq += 1;
    return BigInt(tgSeq);
  };

  // The immutable command input the bot persists at ingest. Identity and
  // reply destination are required by the DTO now.
  const ingestInput = (telegramUserId: bigint, args?: string) => ({
    args,
    telegramUserId: Number(telegramUserId),
    telegramUsername: `tg${telegramUserId}`,
    telegramFirstName: 'T',
    chatId: Number(telegramUserId),
  });

  // Full bot round-trip: ingest (claim + fresh token) -> apply -> complete.
  const botRoundTrip = async (
    updateId: number,
    command: 'connect' | 'disconnect' | 'status',
    telegramUserId: bigint,
    args?: string,
    workerId = 'w1',
  ) => {
    const ing = await bot.ingest({ updateId, workerId, command, ...ingestInput(telegramUserId, args) });
    if (ing.action !== 'process') return { ingest: ing, result: null };
    const result = await bot.applyCommand({ updateId, claimToken: ing.claimToken });
    await bot.complete({ updateId, claimToken: ing.claimToken });
    return { ingest: ing, result };
  };

  const expireLease = (updateId: number) =>
    prisma.telegramUpdateInbox.updateMany({
      where: { updateId: BigInt(updateId) },
      data: { leaseUntil: new Date(Date.now() - 1000) },
    });

  beforeAll(async () => {
    prisma = new PrismaClient({ datasources: { db: { url: TEST_DB } } });
    await prisma.$connect();
    const prismaSvc = prisma as unknown as PrismaService;
    bot = new TelegramBotService(prismaSvc, cfg());
  });

  afterAll(async () => {
    await prisma.telegramUpdateInbox.deleteMany({});
    await prisma.$disconnect();
  });

  // ─── Durable inbox ─────────────────────────────────────────
  // ─── Challenges ─────────────────────────────────────────────

  it('duplicate delivery of a claimed update is skipped, never re-processed', async () => {
    const first = await bot.ingest({ updateId: 200, workerId: 'w1', command: 'status', ...ingestInput(tgId()) });
    expect(first.action).toBe('process');
    const dup = await bot.ingest({ updateId: 200, workerId: 'w2', command: 'status', ...ingestInput(tgId()) });
    expect(dup.action).toBe('claimed');
  });

  it('crash before effects: expired lease makes the update reclaimable', async () => {
    const tg = tgId();
    await bot.ingest({ updateId: 210, workerId: 'w1', command: 'status', ...ingestInput(tg) });
    await expireLease(210);
    const retry = await bot.ingest({ updateId: 210, workerId: 'w2', command: 'status', ...ingestInput(tg) });
    expect(retry.action).toBe('process');
    if (retry.action === 'process') expect(retry.attempt).toBe(2);
  });

  it('crash after effects before ack: redelivery replays stored result, then completes', async () => {
    const tg = tgId();

    const claim = await bot.ingest({ updateId: 220, workerId: 'w1', command: 'status', ...ingestInput(tg) });
    expect(claim.action).toBe('process');
    if (claim.action !== 'process') throw new Error('unreachable');
    const r1 = await bot.applyCommand({ updateId: 220, claimToken: claim.claimToken });
    expect(r1.outcome).toBe('info');
    // "crash": no complete() call.

    await expireLease(220);
    const retry = await bot.ingest({ updateId: 220, workerId: 'w2', command: 'status', ...ingestInput(tg) });
    expect(retry.action).toBe('process');
    if (retry.action !== 'process') throw new Error('unreachable');
    // Redelivered effects replay the stored result - apply never double-runs.
    const r2 = await bot.applyCommand({ updateId: 220, claimToken: retry.claimToken });
    expect(r2).toEqual(r1);
    await bot.complete({ updateId: 220, claimToken: retry.claimToken });
    const done = await bot.ingest({ updateId: 220, workerId: 'w3', command: 'status', ...ingestInput(tg) });
    expect(done.action).toBe('skip');
  });

  it('claim token fences attempts: a stale token cannot act even with a reused workerId', async () => {
    const tg = tgId();
    const first = await bot.ingest({ updateId: 230, workerId: 'w1', command: 'status', ...ingestInput(tg) });
    expect(first.action).toBe('process');
    if (first.action !== 'process') throw new Error('unreachable');

    await expireLease(230);
    // Same workerId reclaims the update - the old token is now stale.
    const second = await bot.ingest({ updateId: 230, workerId: 'w1', command: 'status', ...ingestInput(tg) });
    expect(second.action).toBe('process');
    if (second.action !== 'process') throw new Error('unreachable');

    await expect(bot.applyCommand({ updateId: 230, claimToken: first.claimToken })).rejects.toBeInstanceOf(ConflictException);
    await expect(bot.complete({ updateId: 230, claimToken: first.claimToken })).rejects.toBeInstanceOf(ConflictException);
    await expect(bot.fail({ updateId: 230, claimToken: first.claimToken, error: 'stale' })).rejects.toBeInstanceOf(ConflictException);

    const r = await bot.applyCommand({ updateId: 230, claimToken: second.claimToken });
    expect(r.outcome).toBe('info');
    await bot.complete({ updateId: 230, claimToken: second.claimToken });
  });

  it('effects are bound to the immutable ingested input - replacement params cannot apply', async () => {
    const tg = tgId();

    const claim = await bot.ingest({ updateId: 235, workerId: 'w1', command: 'status', ...ingestInput(tg, 'REAL-ARGS') });
    expect(claim.action).toBe('process');
    if (claim.action !== 'process') throw new Error('unreachable');
    await expireLease(235);

    // A redelivery carrying DIFFERENT params cannot substitute them: the
    // row keeps the immutable input from first sight.
    const retry = await bot.ingest({ updateId: 235, workerId: 'w2', command: 'disconnect', args: 'DECOY-ARGS', telegramUserId: 111, chatId: 111 });
    expect(retry.action).toBe('process');
    if (retry.action !== 'process') throw new Error('unreachable');
    const row = await prisma.telegramUpdateInbox.findFirst({ where: { updateId: 235n } });
    expect(row?.command).toBe('status');
    expect(row?.commandArgs).toBe('REAL-ARGS');

    const r = await bot.applyCommand({ updateId: 235, claimToken: retry.claimToken });
    expect(r.outcome).toBe('info');
    await bot.complete({ updateId: 235, claimToken: retry.claimToken });
  });

  it('recovery sweep finishes a crash-abandoned update - no Telegram redelivery needed', async () => {
    const tg = tgId();

    // Worker process A claims the update, then "dies" (lease expiry) -
    // Telegram already acknowledged this update and will never resend it.
    const first = await bot.ingest({ updateId: 240, workerId: 'proc-a', command: 'status', ...ingestInput(tg, 'SWP') });
    expect(first.action).toBe('process');
    await expireLease(240);

    // Worker process B (post-restart) sweeps: the row is returned with
    // its immutable input and a fresh fencing token.
    const sweep = await bot.recover({ workerId: 'proc-b' });
    const row = sweep.updates.find((u) => u.updateId === '240');
    expect(row).toBeTruthy();
    expect(row!.command).toBe('status');
    expect(row!.commandArgs).toBe('SWP');
    expect(row!.telegramUserId).toBe(tg.toString());
    expect(row!.chatId).toBe(tg.toString());
    expect(row!.claimToken).toBeTruthy();

    const r = await bot.applyCommand({ updateId: 240, claimToken: row!.claimToken });
    expect(r.outcome).toBe('info');
    await bot.complete({ updateId: 240, claimToken: row!.claimToken });

    const done = await prisma.telegramUpdateInbox.findFirst({ where: { updateId: 240n } });
    expect(done?.status).toBe(TelegramUpdateInboxStatus.DONE);
  });

  it('recovery after effects replays the stored result - apply never double-runs', async () => {
    const tg = tgId();
    const first = await bot.ingest({ updateId: 242, workerId: 'proc-a', command: 'status', ...ingestInput(tg) });
    expect(first.action).toBe('process');
    if (first.action !== 'process') throw new Error('unreachable');
    const r1 = await bot.applyCommand({ updateId: 242, claimToken: first.claimToken });
    expect(r1.outcome).toBe('info');
    // Crash after effects, before ack.
    await expireLease(242);

    const sweep = await bot.recover({ workerId: 'proc-b' });
    const row = sweep.updates.find((u) => u.updateId === '242');
    expect(row).toBeTruthy();
    // The stored result is on the sweep payload so the bot can re-reply.
    expect(row!.result).toEqual(r1);

    const r2 = await bot.applyCommand({ updateId: 242, claimToken: row!.claimToken });
    expect(r2).toEqual(r1);
    await bot.complete({ updateId: 242, claimToken: row!.claimToken });
  });

  it('out-of-order updates process independently - order is never assumed', async () => {
    const tg = tgId();
    for (const id of [245, 241, 243]) {
      const { result } = await botRoundTrip(id, 'status', tg);
      expect(result?.outcome).toBe('info');
    }
    const rows = await prisma.telegramUpdateInbox.findMany({
      where: { updateId: { in: [245n, 241n, 243n] } },
    });
    expect(rows.every((r) => r.status === TelegramUpdateInboxStatus.DONE)).toBe(true);
  });

  it('attempts are bounded: exhausted claims go DEAD with observable state', async () => {
    const tg = tgId();
    for (let i = 0; i < 3; i += 1) {
      const ing = await bot.ingest({ updateId: 250, workerId: 'w1', command: 'status', ...ingestInput(tg) });
      expect(ing.action).toBe('process');
      if (ing.action !== 'process') throw new Error('unreachable');
      await bot.fail({ updateId: 250, claimToken: ing.claimToken, error: 'simulated' });
    }
    const dead = await bot.ingest({ updateId: 250, workerId: 'w1', command: 'status', ...ingestInput(tg) });
    expect(dead.action).toBe('dead');
    const row = await prisma.telegramUpdateInbox.findFirst({ where: { updateId: 250n } });
    expect(row?.status).toBe(TelegramUpdateInboxStatus.DEAD);
    const health = await bot.inboxHealth();
    expect(health.counts.DEAD).toBeGreaterThanOrEqual(1);
  });
});

// ─── Guards (no DB needed) ────────────────────────────────────
describe('telegram guards', () => {
  it('feature flag off hides every telegram endpoint', () => {
    const off = new TelegramFeatureGuard(
      new ConfigService({ app: { features: { telegramLinking: false } } }),
    );
    expect(() => off.canActivate({} as never)).toThrow(NotFoundException);
  });

  it('bot channel fails closed without a configured key, rejects wrong keys', () => {
    const noKey = new TelegramBotKeyGuard(new ConfigService({ app: { telegram: { botServiceKey: '' } } }));
    expect(() => noKey.canActivate({ switchToHttp: () => ({ getRequest: () => ({ headers: {} }) }) } as never))
      .toThrow();

    const guard = new TelegramBotKeyGuard(cfg());
    const ctx = (key: string) =>
      ({ switchToHttp: () => ({ getRequest: () => ({ headers: { 'x-telegram-bot-key': key } }) }) }) as never;
    expect(() => guard.canActivate(ctx('wrong'))).toThrow();
    expect(guard.canActivate(ctx('svc-key-test'))).toBe(true);
  });
});

// ─── Bot boundary: real controller validation path ──────────
// Exercises the actual Nest pipeline (guards + ValidationPipe as wired in
// main.ts), not just the service: malformed ingest bodies must 400 before
// a command row is persisted.
run('telegram bot controller - runtime validation over HTTP', () => {
  jest.setTimeout(60000);

  let app: INestApplication;
  let base: string;
  let prisma: PrismaClient;
  let tgSeq = 9_100_000_000_000;
  const tgId = () => BigInt(tgSeq += 1);

  const post = (path: string, body: unknown, key = 'svc-key-test') =>
    fetch(`${base}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-telegram-bot-key': key },
      body: JSON.stringify(body),
    });

  beforeAll(async () => {
    prisma = new PrismaClient({ datasources: { db: { url: TEST_DB } } });
    await prisma.$connect();
    const prismaSvc = prisma as unknown as PrismaService;
    const botSvc = new TelegramBotService(prismaSvc, cfg());

    const moduleRef = await Test.createTestingModule({
      controllers: [TelegramBotController],
      providers: [
        { provide: TelegramBotService, useValue: botSvc },
        { provide: TelegramAdminService, useValue: new TelegramAdminService(prismaSvc, cfg()) },
        { provide: TelegramDirectoryService, useValue: new TelegramDirectoryService(prismaSvc) },
        { provide: TelegramAttachmentService, useValue: new TelegramAttachmentService(prismaSvc) },
        TelegramFeatureGuard,
        TelegramBotKeyGuard,
        { provide: ConfigService, useValue: cfg() },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: false }));
    await app.init();
    await app.listen(0);
    base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await app?.close();
    await prisma?.$disconnect();
  });

  const validBody = (updateId: number, tg: bigint) => ({
    updateId,
    workerId: 'w1',
    command: 'status',
    telegramUserId: Number(tg),
    telegramUsername: `tg${tg}`,
    chatId: Number(tg),
  });

  it('missing sender identity or reply destination is a 400, not a persisted no-op', async () => {
    const uid = 900;
    for (const body of [
      { updateId: uid, workerId: 'w1', command: 'status', chatId: 1 },
      { updateId: uid, workerId: 'w1', command: 'status', telegramUserId: 5 },
      { updateId: uid, workerId: 'w1', command: 'status', telegramUserId: 5, chatId: 0 },
      { updateId: uid, workerId: 'w1', command: 'status', telegramUserId: -3, chatId: 5 },
      { updateId: -1, workerId: 'w1', command: 'status', telegramUserId: 5, chatId: 5 },
      { updateId: uid, workerId: 'w1', command: 'status', telegramUserId: 'abc', chatId: 5 },
      { updateId: uid, workerId: 'w1', command: 'nuke', telegramUserId: 5, chatId: 5 },
      { updateId: uid, workerId: 'w1', command: 'status', telegramUserId: Number.MAX_SAFE_INTEGER + 1, chatId: 5 },
    ]) {
      const r = await post('/telegram/bot/updates', body);
      expect(r.status).toBe(400);
    }
    // None of the malformed bodies reached the inbox.
    expect(await prisma.telegramUpdateInbox.count({ where: { updateId: BigInt(uid) } })).toBe(0);
  });

  it('wrong key is 401 before body validation; valid body ingests', async () => {
    const tg = tgId();
    expect((await post('/telegram/bot/updates', validBody(901, tg), 'bad-key')).status).toBe(401);

    const r = await post('/telegram/bot/updates', validBody(902, tg));
    expect(r.status).toBe(200);
    const json = (await r.json()) as { action: string; claimToken: string };
    expect(json.action).toBe('process');
    expect(json.claimToken).toBeTruthy();

    // apply/complete through the same HTTP path with the fencing token.
    const ap = await post('/telegram/bot/commands', { updateId: 902, claimToken: json.claimToken });
    expect(ap.status).toBe(200);
    expect(((await ap.json()) as { outcome: string }).outcome).toBe('info');
    expect((await post('/telegram/bot/updates/complete', { updateId: 902, claimToken: json.claimToken })).status).toBe(200);

    // A non-UUID token is a 400, not a service-level miss.
    expect((await post('/telegram/bot/commands', { updateId: 902, claimToken: 'nope' })).status).toBe(400);
  });

  it('directory sync and attachment download are bot-key protected and validated', async () => {
    const row = { botId: 4242, userId: 7, botLabel: '@HttpBot', isMain: false, firstName: 'Zed', started: true, seenAt: 1770000000 };
    const body = { kind: 'users', sweep: 'http-sweep', rows: [row] };
    expect((await post('/telegram/bot/directory/sync', body, 'bad-key')).status).toBe(401);
    expect((await post('/telegram/bot/directory/sync', body)).status).toBe(200);
    expect(await prisma.telegramDirectoryUser.count({ where: { botId: '4242', userId: '7' } })).toBe(1);
    expect((await post('/telegram/bot/directory/sync', { ...body, rows: [{ ...row, botId: 'x' }] })).status).toBe(400);
    expect((await post('/telegram/bot/directory/sync', { ...body, kind: 'secrets' })).status).toBe(400);
    const tooMany = Array.from({ length: 251 }, (_, i) => ({ ...row, userId: 1000 + i }));
    expect((await post('/telegram/bot/directory/sync', { ...body, rows: tooMany })).status).toBe(400);
    const done = await post('/telegram/bot/directory/finish', { kind: 'users', sweep: 'http-sweep-2' });
    expect(done.status).toBe(200);
    expect(await prisma.telegramDirectoryUser.count({ where: { botId: '4242' } })).toBe(0);

    const missing = await fetch(`${base}/telegram/bot/attachments/zzzzzzzzzzzzzzzzzzzzzzzz`, {
      headers: { 'x-telegram-bot-key': 'svc-key-test' },
    });
    expect(missing.status).toBe(404);
    const bad = await fetch(`${base}/telegram/bot/attachments/..%2Fetc`, {
      headers: { 'x-telegram-bot-key': 'svc-key-test' },
    });
    expect([400, 404]).toContain(bad.status);
    const file = await prisma.telegramAnnouncementFile.create({
      data: { filename: 'a.txt', mimeType: 'text/plain', size: 2, data: Buffer.from('hi') },
    });
    const ok = await fetch(`${base}/telegram/bot/attachments/${file.id}`, { headers: { 'x-telegram-bot-key': 'svc-key-test' } });
    expect(ok.status).toBe(200);
    const json = (await ok.json()) as { filename: string; dataBase64: string };
    expect(json.filename).toBe('a.txt');
    expect(Buffer.from(json.dataBase64, 'base64').toString()).toBe('hi');
    const noKey = await fetch(`${base}/telegram/bot/attachments/${file.id}`);
    expect(noKey.status).toBe(401);
    await prisma.telegramAnnouncementFile.delete({ where: { id: file.id } });
  });
});
