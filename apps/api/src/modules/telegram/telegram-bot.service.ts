import {
  ConflictException, Injectable, Logger, NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, TelegramUpdateInboxStatus } from '@prisma/client';
import { randomUUID } from 'crypto';

import { PrismaService } from '../../database/prisma.service';
import type { BotIngestDto, BotApplyDto, BotAckDto, BotFailDto, BotRecoverDto, BotSocialLoginDto } from './telegram.dto';

type Tx = Prisma.TransactionClient;

export type { BotCommand } from './telegram.dto';

export type BotCommandOutcome = { outcome: 'info' };

// Input captured once at ingest and never rewritten. Command execution is
// bound to these stored fields - later calls may not substitute params.
interface ImmutableInput {
  command: string | null;
  commandArgs: string | null;
  telegramUserId: bigint | null;
  telegramUsername: string | null;
  telegramFirstName: string | null;
}

interface ClaimedUpdate extends ImmutableInput {
  updateId: bigint;
  chatId: bigint | null;
  claimToken: string;
  attempt: number;
  result: Prisma.JsonValue | null;
}

// Serialized form returned to the bot (BigInt cannot cross JSON).
export interface RecoveredUpdate {
  updateId: string;
  chatId: string | null;
  command: string | null;
  commandArgs: string | null;
  telegramUserId: string | null;
  telegramUsername: string | null;
  telegramFirstName: string | null;
  claimToken: string;
  attempt: number;
  result: Prisma.JsonValue | null;
}

@Injectable()
export class TelegramBotService {
  private readonly logger = new Logger(TelegramBotService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  private get botUsername(): string {
    return this.config.get<string>('app.telegram.botUsername') ?? 'EngganyoBot';
  }

  private get leaseMs(): number {
    return this.config.get<number>('app.telegram.inboxLeaseMs') ?? 60_000;
  }

  private get maxAttempts(): number {
    return this.config.get<number>('app.telegram.inboxMaxAttempts') ?? 5;
  }

  // ─── Durable inbox: enqueue + atomic claim ──────────────────────────────────
  // (botUsername, updateId) is the dedup identity. The full immutable
  // command input is persisted on first sight - a row can always be
  // recovered without Telegram re-delivering the update. Each successful
  // claim issues a fresh claimToken that fences effects/ack to exactly
  // this attempt.
  async ingest(body: BotIngestDto) {
    const botUsername = this.botUsername;
    const updateId = BigInt(body.updateId);
    const now = Date.now();

    return this.prisma.$transaction(async (tx) => {
      // Insert-first dedup via ON CONFLICT DO NOTHING: a thrown P2002
      // inside a transaction would abort it, so the insert must be
      // conflict-safe instead of catch-based. The immutable input is
      // written exactly here and never updated afterwards.
      await tx.telegramUpdateInbox.createMany({
        data: [{
          botUsername,
          updateId,
          chatId: body.chatId != null ? BigInt(body.chatId) : null,
          command: body.command,
          commandArgs: body.args ?? null,
          telegramUserId: body.telegramUserId != null ? BigInt(body.telegramUserId) : null,
          telegramUsername: body.telegramUsername ?? null,
          telegramFirstName: body.telegramFirstName ?? null,
          receivedAt: new Date(),
        }],
        skipDuplicates: true,
      });

      const rows = await tx.$queryRaw<Array<{
        id: string; status: TelegramUpdateInboxStatus; attempts: number; lease_until: Date | null;
      }>>`
        SELECT id, status, attempts, lease_until
        FROM telegram_update_inbox
        WHERE bot_username = ${botUsername} AND update_id = ${updateId}
        FOR UPDATE`;
      const row = rows[0];
      if (!row) throw new NotFoundException('Inbox row missing after upsert');

      const claimed = await this.claimRow(tx, row.id, row.status, row.attempts, row.lease_until, body.workerId, now);
      if (claimed.action !== 'process') return claimed;

      return { action: 'process' as const, claimToken: claimed.claimToken, attempt: claimed.attempt };
    });
  }

  // Atomically transitions a row to CLAIMED with a fresh claim token.
  // Claimable when PENDING or when a prior CLAIMED lease expired (worker
  // crashed). A DONE update is skipped; a DEAD update is terminal.
  private async claimRow(
    tx: Tx,
    rowId: string,
    status: TelegramUpdateInboxStatus,
    attempts: number,
    leaseUntil: Date | null,
    workerId: string,
    now: number,
  ): Promise<
    | { action: 'skip' | 'claimed' | 'dead' }
    | { action: 'process'; claimToken: string; attempt: number }
  > {
    if (status === TelegramUpdateInboxStatus.DONE) return { action: 'skip' };
    if (status === TelegramUpdateInboxStatus.DEAD) return { action: 'dead' };
    if (status === TelegramUpdateInboxStatus.CLAIMED && leaseUntil && leaseUntil.getTime() > now) {
      // Another live worker owns it - the duplicate stays recoverable.
      return { action: 'claimed' };
    }

    const attempt = attempts + 1;
    if (attempt > this.maxAttempts) {
      await tx.telegramUpdateInbox.updateMany({
        where: { id: rowId },
        data: { status: TelegramUpdateInboxStatus.DEAD, lastError: 'max attempts reached' },
      });
      this.logger.warn(`Telegram inbox DEAD: row=${rowId} after ${this.maxAttempts} attempts`);
      return { action: 'dead' };
    }

    const claimToken = randomUUID();
    await tx.telegramUpdateInbox.updateMany({
      where: { id: rowId },
      data: {
        status: TelegramUpdateInboxStatus.CLAIMED,
        attempts: attempt,
        workerId,
        claimToken,
        leaseUntil: new Date(now + this.leaseMs),
      },
    });
    return { action: 'process', claimToken, attempt };
  }

  // ─── Autonomous recovery sweep ──────────────────────────────────────────────
  // Claims reclaimable rows without waiting for Telegram redelivery:
  // polling acknowledges updates via its offset, so a worker that crashes
  // after ack would never see the update again. The sweeper recovers it
  // from persisted state instead. FOR UPDATE SKIP LOCKED lets multiple
  // sweepers share the backlog.
  async recover(body: BotRecoverDto): Promise<{ updates: RecoveredUpdate[] }> {
    const botUsername = this.botUsername;
    const limit = body.limit ?? 25;
    const now = Date.now();

    const updates = await this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<Array<{
        id: string; update_id: bigint; status: TelegramUpdateInboxStatus; attempts: number;
        lease_until: Date | null; command: string | null; command_args: string | null;
        telegram_user_id: bigint | null; telegram_username: string | null;
        telegram_first_name: string | null; chat_id: bigint | null; result: Prisma.JsonValue | null;
      }>>`
        SELECT id, update_id, status, attempts, lease_until, command, command_args,
               telegram_user_id, telegram_username, telegram_first_name, chat_id, result
        FROM telegram_update_inbox
        WHERE bot_username = ${botUsername}
          AND (status = 'PENDING'::"TelegramUpdateInboxStatus"
               OR (status = 'CLAIMED'::"TelegramUpdateInboxStatus" AND lease_until <= now()))
        ORDER BY received_at ASC
        LIMIT ${limit}
        FOR UPDATE SKIP LOCKED`;

      const out: ClaimedUpdate[] = [];
      for (const row of rows) {
        const claimed = await this.claimRow(tx, row.id, row.status, row.attempts, row.lease_until, body.workerId, now);
        if (claimed.action !== 'process') continue;
        out.push({
          updateId: row.update_id,
          chatId: row.chat_id,
          command: row.command,
          commandArgs: row.command_args,
          telegramUserId: row.telegram_user_id,
          telegramUsername: row.telegram_username,
          telegramFirstName: row.telegram_first_name,
          claimToken: claimed.claimToken,
          attempt: claimed.attempt,
          result: row.result,
        });
      }
      return out;
    });

    // BigInt cannot serialize to JSON - normalize to strings at the edge.
    return {
      updates: updates.map((u) => ({
        updateId: u.updateId.toString(),
        chatId: u.chatId?.toString() ?? null,
        command: u.command,
        commandArgs: u.commandArgs,
        telegramUserId: u.telegramUserId?.toString() ?? null,
        telegramUsername: u.telegramUsername,
        telegramFirstName: u.telegramFirstName,
        claimToken: u.claimToken,
        attempt: u.attempt,
        result: u.result,
      })),
    };
  }

  // ─── Idempotent command effects ─────────────────────────────────────────────
  // Effects are keyed by the update itself: once applied, the result is
  // stored on the inbox row and replayed verbatim on redelivery, so a
  // crash between effects and acknowledgement can never double-apply.
  // Execution is bound to the immutable input persisted at ingest - the
  // request carries only the update id and the fencing claim token.
  async applyCommand(body: BotApplyDto): Promise<BotCommandOutcome> {
    const updateId = BigInt(body.updateId);

    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<Array<{
        id: string; status: TelegramUpdateInboxStatus; claim_token: string | null;
        result: Prisma.JsonValue | null; command: string | null; command_args: string | null;
        telegram_user_id: bigint | null; telegram_username: string | null; telegram_first_name: string | null;
      }>>`
        SELECT id, status, claim_token, result, command, command_args,
               telegram_user_id, telegram_username, telegram_first_name
        FROM telegram_update_inbox
        WHERE bot_username = ${this.botUsername}
          AND update_id = ${updateId}
        FOR UPDATE`;
      const row = rows[0];
      if (!row) throw new NotFoundException('Update is not in the inbox');
      if (row.status !== TelegramUpdateInboxStatus.CLAIMED) {
        throw new ConflictException(`Update is ${row.status.toLowerCase()}, not claimed`);
      }
      if (!row.claim_token || row.claim_token !== body.claimToken) {
        // Lease expired and another attempt reclaimed it - this caller is
        // stale and must not observe or modify the update.
        throw new ConflictException('Update claimed by another attempt');
      }
      if (row.result) return row.result as BotCommandOutcome;

      const result = await this.dispatchCommand(tx, {
        command: row.command,
        commandArgs: row.command_args,
        telegramUserId: row.telegram_user_id,
        telegramUsername: row.telegram_username,
        telegramFirstName: row.telegram_first_name,
      });
      await tx.telegramUpdateInbox.update({
        where: { id: row.id },
        data: { result: result as unknown as Prisma.InputJsonValue },
      });
      return result;
    });
  }

  private async dispatchCommand(_tx: Tx, _input: ImmutableInput): Promise<BotCommandOutcome> {
    // Account linking was removed - the user-facing connect/disconnect/status
    // commands answer 'info' so the bot shows its generic reply.
    return { outcome: 'info' };
  }

  // Social Studio Telegram login: a /start ss<CODE> deep link arrives here
  // with the verified Telegram identity, binds it to the pending web
  // challenge, and records the durable TelegramLink so chat listing can be
  // scoped to chats that user actually admins.
  async socialLogin(body: BotSocialLoginDto) {
    const challenge = await this.prisma.telegramLinkChallenge.findUnique({
      where: { code: body.code },
    });
    if (!challenge || challenge.status !== 'PENDING') {
      return { outcome: 'code_invalid' as const };
    }
    if (challenge.expiresAt < new Date()) {
      await this.prisma.telegramLinkChallenge.update({
        where: { id: challenge.id },
        data: { status: 'EXPIRED' },
      });
      return { outcome: 'code_expired' as const };
    }
    const tgUserId = BigInt(body.telegramUserId);
    await this.prisma.$transaction(async (tx) => {
      await tx.telegramLinkChallenge.update({
        where: { id: challenge.id },
        data: {
          status: 'CLAIMED',
          telegramUserId: tgUserId,
          telegramUsername: body.telegramUsername ?? null,
          telegramFirstName: body.telegramFirstName ?? null,
          claimedAt: new Date(),
        },
      });
      // A relink supersedes any previous binding for this account or this
      // Telegram identity; old rows stay as history (soft-unlinked).
      await tx.telegramLink.updateMany({
        where: { userId: challenge.userId, unlinkedAt: null },
        data: { unlinkedAt: new Date() },
      });
      await tx.telegramLink.updateMany({
        where: { telegramUserId: tgUserId, unlinkedAt: null },
        data: { unlinkedAt: new Date() },
      });
      await tx.telegramLink.create({
        data: {
          userId: challenge.userId,
          telegramUserId: tgUserId,
          telegramUsername: body.telegramUsername ?? null,
          telegramFirstName: body.telegramFirstName ?? null,
        },
      });
    });
    return { outcome: 'linked' as const };
  }

  // ─── Acknowledgement ────────────────────────────────────────────────────────
  // Both ack paths fence on the per-attempt claim token, not the worker
  // id - a stale attempt cannot acknowledge or modify a reclaimed update
  // even when workerIds are reused. complete marks DONE atomically with
  // the recorded result; fail releases the lease so the row is
  // reclaimable on the next delivery or sweep (bounded by maxAttempts).
  async complete(body: BotAckDto) {
    const updated = await this.prisma.telegramUpdateInbox.updateMany({
      where: {
        botUsername: this.botUsername,
        updateId: BigInt(body.updateId),
        status: TelegramUpdateInboxStatus.CLAIMED,
        claimToken: body.claimToken,
      },
      data: { status: TelegramUpdateInboxStatus.DONE, processedAt: new Date() },
    });
    if (updated.count === 0) {
      throw new ConflictException('Update is not claimed by this attempt');
    }
    return { completed: true };
  }

  async fail(body: BotFailDto) {
    const updated = await this.prisma.telegramUpdateInbox.updateMany({
      where: {
        botUsername: this.botUsername,
        updateId: BigInt(body.updateId),
        status: TelegramUpdateInboxStatus.CLAIMED,
        claimToken: body.claimToken,
      },
      // Releasing the lease makes the update immediately reclaimable; the
      // attempt count already incremented at claim bounds the retries.
      data: { leaseUntil: new Date(), lastError: body.error?.slice(0, 500) ?? null },
    });
    if (updated.count === 0) {
      throw new ConflictException('Update is not claimed by this attempt');
    }
    return { released: true };
  }

  // ─── Observability ──────────────────────────────────────────────────────────
  async inboxHealth() {
    const grouped = await this.prisma.telegramUpdateInbox.groupBy({
      by: ['status'],
      _count: { _all: true },
    });
    const counts: Record<string, number> = { PENDING: 0, CLAIMED: 0, DONE: 0, DEAD: 0 };
    for (const g of grouped) counts[g.status] = g._count._all;
    const dead = await this.prisma.telegramUpdateInbox.findMany({
      where: { status: TelegramUpdateInboxStatus.DEAD },
      orderBy: { createdAt: 'desc' },
      take: 10,
      select: { updateId: true, command: true, attempts: true, lastError: true, createdAt: true },
    });
    return {
      counts,
      dead: dead.map((d) => ({
        updateId: d.updateId.toString(),
        command: d.command,
        attempts: d.attempts,
        lastError: d.lastError,
        createdAt: d.createdAt.toISOString(),
      })),
    };
  }
}
