import {
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
  ConflictException,
} from '@nestjs/common';
import * as argon2 from 'argon2';
import { randomUUID } from 'node:crypto';
import { SocialPlatform, StoreCategory } from '@prisma/client';

import { PrismaService } from '../../database/prisma.service';
import { RedisService } from '../../database/redis.service';
import { SocialIdentityService } from '../../database/social-identity.service';
import type { UpdateProfileDto } from './dto/update-profile.dto';
import type { UpdatePasswordDto } from './dto/update-password.dto';
import type { UpsertSocialDto } from './dto/upsert-social.dto';

// ─── Shared select fragments ───────────────────────────────────
const USER_BASE_SELECT = {
  id: true,
  email: true,
  username: true,
  displayName: true,
  avatarUrl: true,
  bio: true,
  role: true,
  status: true,
  xp: true,
  level: true,
  vp: true,
  vipTierId: true,
  creditBalance: true,
  reputationScore: true,
  currentStreak: true,
  longestStreak: true,
  referralCode: true,
  createdAt: true,
} as const;

const PROFILE_SELECT = {
  websiteUrl: true,
  location: true,
  timezone: true,
  niche: true,
  languages: true,
  totalFollowers: true,
  totalTasksDone: true,
  totalCampaigns: true,
  completionRate: true,
  isPublic: true,
} as const;

const SOCIAL_SELECT = {
  id: true,
  platform: true,
  platformUsername: true,
  profileUrl: true,
  avatarUrl: true,
  followerCount: true,
  isVerified: true,
  createdAt: true,
} as const;

@Injectable()
export class UsersService {
  private readonly logger = new Logger(UsersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redisService: RedisService,
    private readonly socialIdentity: SocialIdentityService,
  ) {}

  // ─── Get full profile (private, own user) ──────────────────

  async getMe(userId: string) {
    const cacheKey = `user:profile:${userId}`;
    // Cache failures degrade to a fresh DB read - a Redis outage must not
    // turn a successful read into an error.
    const cached = await this.redisService.getJson<{
      socialAccounts: unknown[];
      equippedCosmetics: unknown[];
      creditBalance?: number;
      nextTierProgress?: number;
    } & Record<string, unknown>>(cacheKey).catch((err: unknown) => {
      this.logger.warn(`user:profile cache read failed for userId=${userId}: ${err instanceof Error ? err.message : String(err)}`);
      return null;
    });
    if (cached) {
      // creditBalance is volatile: wallet mutations never invalidate this
      // cache, so always resolve it from the ledger-backed wallet row.
      const wallet = await this.prisma.wallet.findUnique({
        where: { userId },
        select: { balance: true },
      });
      return {
        ...cached,
        creditBalance: wallet?.balance ?? cached.creditBalance,
        socialAccounts: Array.isArray(cached.socialAccounts) ? cached.socialAccounts : [],
        equippedCosmetics: cached.equippedCosmetics ?? [],
      };
    }

    const user = await this.prisma.user.findUnique({
      where: { id: userId, deletedAt: null },
      select: {
        ...USER_BASE_SELECT,
        profile: { select: PROFILE_SELECT },
        socialAccounts: { select: SOCIAL_SELECT, orderBy: { platform: 'asc' } },
        inventory: {
          where: { equipped: true },
          select: {
            id: true,
            equipped: true,
            item: { select: { id: true, name: true, category: true, metadata: true } },
          },
        },
        vipTier: { select: { name: true, displayName: true, level: true, perks: true, requirementVp: true } },
        wallet: { select: { balance: true } },
      },
    });
    if (!user) throw new NotFoundException('User not found');
    const { inventory, wallet, ...rest } = user;

    // Compute VIP progress % to next tier
    let nextTierProgress = 0;
    const currentVp = rest.vp ?? 0;
    const currentReq = rest.vipTier?.requirementVp ?? 0;
    const nextTier = await this.prisma.vipTier.findFirst({
      where: { requirementVp: { gt: currentVp } },
      orderBy: { level: 'asc' },
    });
    if (nextTier) {
      const range = nextTier.requirementVp - currentReq;
      const earned = currentVp - currentReq;
      nextTierProgress = range > 0 ? Math.min(Math.round((earned / range) * 100), 100) : Math.min(Math.round((currentVp / nextTier.requirementVp) * 100), 100);
    } else {
      nextTierProgress = 100;
    }

    const result = {
      ...rest,
      socialAccounts: Array.isArray(rest.socialAccounts) ? rest.socialAccounts : [],
      equippedCosmetics: inventory,
      nextTierProgress,
      // wallet.balance is authoritative (ledger-backed); user.creditBalance
      // is only a denormalized mirror and can lag.
      creditBalance: wallet?.balance ?? rest.creditBalance,
    };
    // Best-effort cache write - a Redis failure must not fail the request.
    await this.redisService.setJson(cacheKey, result, 3600).catch((err: unknown) => {
      this.logger.warn(`user:profile cache write failed for userId=${userId}: ${err instanceof Error ? err.message : String(err)}`);
    });
    return result;
  }

  // ─── Update profile ────────────────────────────────────────

  async updateProfile(userId: string, dto: UpdateProfileDto) {
    const { displayName, bio, avatarUrl, websiteUrl, location, timezone, niche, languages, isPublic } = dto;

    const user = await this.prisma.user.findUnique({
      where: { id: userId, deletedAt: null },
      select: { id: true },
    });
    if (!user) throw new NotFoundException('User not found');

    await this.prisma.withTransaction(async (tx) => {
      await tx.user.update({
        where: { id: userId },
        data: {
          ...(displayName !== undefined && { displayName }),
          ...(bio !== undefined && { bio }),
          ...(avatarUrl !== undefined && { avatarUrl }),
        },
      });

      await tx.userProfile.upsert({
        where: { userId },
        create: {
          userId,
          ...(websiteUrl !== undefined && { websiteUrl }),
          ...(location !== undefined && { location }),
          ...(timezone !== undefined && { timezone }),
          ...(niche !== undefined && { niche }),
          ...(languages !== undefined && { languages }),
          ...(isPublic !== undefined && { isPublic }),
        },
        update: {
          ...(websiteUrl !== undefined && { websiteUrl }),
          ...(location !== undefined && { location }),
          ...(timezone !== undefined && { timezone }),
          ...(niche !== undefined && { niche }),
          ...(languages !== undefined && { languages }),
          ...(isPublic !== undefined && { isPublic }),
        },
      });
    });

    await this.redisService.invalidateUserCaches(userId);
    return this.getMe(userId);
  }

  // ─── Batch: equipped cosmetics for many users ──────────────
  // Used by list surfaces (leaderboard, forum, search, chat) to render avatar
  // frames. Single findMany across all IDs - no per-user queries.

  async getEquippedCosmeticsForUsers(userIds: string[]) {
    const ids = [...new Set(userIds.filter((id) => typeof id === 'string' && id.length > 0))].slice(0, 100);
    if (ids.length === 0) return {};

    const rows = await this.prisma.userInventory.findMany({
      where: {
        userId: { in: ids },
        equipped: true,
        item: { category: StoreCategory.COSMETIC },
      },
      select: {
        userId: true,
        id: true,
        equipped: true,
        item: { select: { id: true, name: true, category: true, metadata: true } },
      },
    });

    const map: Record<string, Array<Omit<(typeof rows)[number], 'userId'>>> = {};
    for (const { userId, ...entry } of rows) {
      (map[userId] ??= []).push(entry);
    }
    return map;
  }

  // ─── Get public profile ────────────────────────────────────

  async getPublicProfile(username: string) {
    const user = await this.prisma.user.findUnique({
      where: { username, deletedAt: null },
      select: {
        ...USER_BASE_SELECT,
        profile: { select: PROFILE_SELECT },
        socialAccounts: {
          select: SOCIAL_SELECT,
          orderBy: { platform: 'asc' },
        },
        trustScore: {
          select: { score: true, level: true },
        },
        vipTier: { select: { name: true, displayName: true, level: true, perks: true, requirementVp: true } },
        inventory: {
          where: { equipped: true },
          select: {
            id: true,
            equipped: true,
            item: { select: { id: true, name: true, category: true, metadata: true } },
          },
        },
      },
    });

    if (!user) throw new NotFoundException('User not found');
    if (user.profile && !user.profile.isPublic) {
      throw new NotFoundException('Profile is private');
    }

    // Compute VIP progress % to next tier
    let nextTierProgress = 0;
    const currentVp = user.vp ?? 0;
    const currentReq = user.vipTier?.requirementVp ?? 0;
    const nextTier = await this.prisma.vipTier.findFirst({
      where: { requirementVp: { gt: currentVp } },
      orderBy: { level: 'asc' },
    });
    if (nextTier) {
      const range = nextTier.requirementVp - currentReq;
      const earned = currentVp - currentReq;
      nextTierProgress = range > 0 ? Math.min(Math.round((earned / range) * 100), 100) : Math.min(Math.round((currentVp / nextTier.requirementVp) * 100), 100);
    } else {
      nextTierProgress = 100;
    }

    // Strip email from public view
    const { email: _, inventory, ...publicUser } = user;
    return {
      ...publicUser,
      socialAccounts: Array.isArray(publicUser.socialAccounts) ? publicUser.socialAccounts : [],
      trustScore: publicUser.trustScore ?? null,
      equippedCosmetics: inventory,
      nextTierProgress,
    };
  }

  // ─── Upsert social link ────────────────────────────────────

  async upsertSocialLink(userId: string, dto: UpsertSocialDto) {
    // Serialized transaction: the (user, platform) slot row is locked
    // FOR UPDATE and verification state is re-read under the lock, so a
    // profile edit can never overwrite platformUserId on a row that an
    // OAuth callback verified concurrently.
    const result = await this.prisma.$transaction(async (tx) => {
      // Ensure the slot row exists atomically - INSERT ... ON CONFLICT
      // DO NOTHING cannot hit the (user_id, platform) unique key the way
      // Prisma's non-atomic upsert can when an OAuth link inserts the row
      // concurrently (that race surfaced as a spurious P2002 abort).
      const now = new Date();
      await tx.$executeRaw`
        INSERT INTO social_accounts
          (id, user_id, platform, platform_user_id, platform_username, profile_url, created_at, updated_at)
        VALUES
          (${randomUUID()}, ${userId}, ${dto.platform}::"SocialPlatform",
           ${dto.platformUsername}, ${dto.platformUsername},
           ${dto.profileUrl ?? null}, ${now}, ${now})
        ON CONFLICT (user_id, platform) DO NOTHING`;

      const locked = await tx.$queryRaw<
        Array<{ id: string; is_verified: boolean }>
      >`
        SELECT id, is_verified
        FROM social_accounts
        WHERE user_id = ${userId} AND platform = ${dto.platform}::"SocialPlatform"
        FOR UPDATE`;
      const row = locked[0];

      return tx.socialAccount.update({
        where: { id: row.id },
        select: SOCIAL_SELECT,
        data: {
          platformUsername: dto.platformUsername,
          ...(dto.profileUrl !== undefined && { profileUrl: dto.profileUrl }),
          // Never rewrite the stable platform id on a verified (OAuth)
          // row - it is the exclusive-ownership key. Unverified
          // declarations keep the legacy username-as-id behavior.
          ...(row.is_verified ? {} : { platformUserId: dto.platformUsername }),
        },
      });
    });

    await this.redisService.del(`user:profile:${userId}`);
    return result;
  }

  // ─── Remove social link ────────────────────────────────────

  async removeSocialLink(userId: string, platform: SocialPlatform) {
    const reservedUntil = await this.prisma.$transaction(async (tx) => {
      // Lock the (user, platform) slot row - serializes against a
      // concurrent OAuth link/reconnect on the same slot.
      const locked = await tx.$queryRaw<
        Array<{ id: string; platform_user_id: string; is_verified: boolean }>
      >`
        SELECT id, platform_user_id, is_verified
        FROM social_accounts
        WHERE user_id = ${userId} AND platform = ${platform}::"SocialPlatform"
        FOR UPDATE`;
      const existing = locked[0];
      if (!existing) throw new NotFoundException('Social account not linked');

      let until: Date | null = null;
      if (existing.is_verified) {
        until = await this.socialIdentity.releaseVerifiedIdentity(tx, {
          platform,
          identityKey: existing.platform_user_id,
          releasedByUserId: userId,
        });
      }
      await tx.socialAccount.delete({ where: { id: existing.id } });
      if (platform === SocialPlatform.TELEGRAM) {
        // Single authority: telegram link/history/challenge side state
        // detaches atomically with the identity row.
        await this.socialIdentity.detachTelegramLinkState(tx, userId);
      }
      return until;
    });
    await this.redisService.del(`user:profile:${userId}`);
    return {
      removed: true,
      platform,
      ...(reservedUntil && { reservedUntil: reservedUntil.toISOString() }),
    };
  }

  // ─── Change password ───────────────────────────────────────

  async updatePassword(userId: string, dto: UpdatePasswordDto): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId, deletedAt: null },
      select: { id: true, passwordHash: true },
    });
    if (!user) throw new NotFoundException('User not found');

    const valid = await argon2.verify(user.passwordHash, dto.currentPassword);
    if (!valid) throw new UnauthorizedException('Current password is incorrect');

    const newHash = await argon2.hash(dto.newPassword);
    await this.prisma.user.update({
      where: { id: userId },
      data: { passwordHash: newHash },
    });
  }

  // ─── Check username availability ──────────────────────────

  async checkUsername(username: string, excludeUserId?: string) {
    const user = await this.prisma.user.findUnique({
      where: { username: username.toLowerCase() },
      select: { id: true },
    });
    if (user && user.id !== excludeUserId) {
      throw new ConflictException('Username already taken');
    }
    return { available: true };
  }

  // ─── Search users for mentions ─────────────────────────────

  async searchUsers(currentUserId: string, query: string, limit: number = 10) {
    if (!query || query.length < 2) {
      return [];
    }

    const users = await this.prisma.user.findMany({
      where: {
        deletedAt: null,
        status: 'ACTIVE',
        id: { not: currentUserId },
        OR: [
          { username: { contains: query, mode: 'insensitive' } },
          { displayName: { contains: query, mode: 'insensitive' } },
        ],
      },
      select: {
        id: true,
        username: true,
        displayName: true,
        avatarUrl: true,
        profile: {
          select: {
            allowMentions: true,
          },
        },
      },
      take: limit,
    });

    // Filter out users who have disabled mentions (unless current user is admin)
    const currentUser = await this.prisma.user.findUnique({
      where: { id: currentUserId },
      select: { role: true },
    });

    const isAdmin = currentUser?.role === 'ADMIN' || currentUser?.role === 'SUPER_ADMIN' || currentUser?.role === 'MODERATOR';

    return users.filter((user) => isAdmin || user.profile?.allowMentions !== false);
  }

  async getEmailPreferences(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { weeklyDigestEnabled: true, marketingEmailsEnabled: true },
    });
    if (!user) throw new NotFoundException('User not found');
    return user;
  }

  async updateEmailPreferences(userId: string, dto: { weeklyDigestEnabled?: boolean; marketingEmailsEnabled?: boolean }) {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { id: true } });
    if (!user) throw new NotFoundException('User not found');

    const data: Record<string, boolean> = {};
    if (dto.weeklyDigestEnabled !== undefined) {
      data.weeklyDigestEnabled = dto.weeklyDigestEnabled;
    }
    if (dto.marketingEmailsEnabled !== undefined) {
      data.marketingEmailsEnabled = dto.marketingEmailsEnabled;
    }

    return this.prisma.user.update({
      where: { id: userId },
      data,
      select: { weeklyDigestEnabled: true, marketingEmailsEnabled: true },
    });
  }
}
