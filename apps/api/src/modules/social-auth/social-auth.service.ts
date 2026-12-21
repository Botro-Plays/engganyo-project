import {
  Injectable, Logger, BadRequestException, NotFoundException,
} from '@nestjs/common';
import { SocialPlatform, TaskType } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { SocialIdentityService } from '../../database/social-identity.service';
import { CryptoUtil } from '../../common/utils/crypto.util';

// ─── Map task types to platforms ─────────────────────────────────────────────
const TASK_TYPE_PLATFORM: Partial<Record<TaskType, SocialPlatform>> = {
  [TaskType.YOUTUBE_SUBSCRIBE]: SocialPlatform.YOUTUBE,
  [TaskType.YOUTUBE_LIKE]:      SocialPlatform.YOUTUBE,
  [TaskType.YOUTUBE_COMMENT]:   SocialPlatform.YOUTUBE,
  [TaskType.YOUTUBE_WATCH]:     SocialPlatform.YOUTUBE,
  [TaskType.TIKTOK_FOLLOW]:     SocialPlatform.TIKTOK,
  [TaskType.TIKTOK_LIKE]:       SocialPlatform.TIKTOK,
  [TaskType.TIKTOK_COMMENT]:    SocialPlatform.TIKTOK,
  [TaskType.INSTAGRAM_FOLLOW]:  SocialPlatform.INSTAGRAM,
  [TaskType.INSTAGRAM_LIKE]:    SocialPlatform.INSTAGRAM,
  [TaskType.INSTAGRAM_COMMENT]: SocialPlatform.INSTAGRAM,
  [TaskType.TWITTER_FOLLOW]:    SocialPlatform.TWITTER,
  [TaskType.TWITTER_LIKE]:      SocialPlatform.TWITTER,
  [TaskType.TWITTER_RETWEET]:   SocialPlatform.TWITTER,
  [TaskType.TWITTER_REPLY]:     SocialPlatform.TWITTER,
  [TaskType.FACEBOOK_PAGE_LIKE]: SocialPlatform.FACEBOOK,
  [TaskType.FACEBOOK_POST_LIKE]: SocialPlatform.FACEBOOK,
  [TaskType.FACEBOOK_SHARE]:    SocialPlatform.FACEBOOK,
  [TaskType.FACEBOOK_GROUP_JOIN]: SocialPlatform.FACEBOOK,
  [TaskType.TWITCH_FOLLOW]:     SocialPlatform.TWITCH,
  [TaskType.SPOTIFY_FOLLOW]:    SocialPlatform.SPOTIFY,
  [TaskType.SPOTIFY_STREAM]:    SocialPlatform.SPOTIFY,
  [TaskType.TRUSTPILOT_REVIEW]: SocialPlatform.TRUSTPILOT,
  [TaskType.GOOGLE_REVIEW]:     SocialPlatform.GOOGLE,
};

@Injectable()
export class SocialAuthService {
  private readonly logger = new Logger(SocialAuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly socialIdentity: SocialIdentityService,
    private readonly crypto: CryptoUtil,
  ) {}

  // ─── Check if user has a saved profile for a platform ─────────────────────

  async hasLinkedAccount(userId: string, platform: SocialPlatform): Promise<boolean> {
    const account = await this.prisma.socialAccount.findUnique({
      where: { userId_platform: { userId, platform } },
      select: { id: true },
    });
    return !!account;
  }

  // ─── Save a profile link or @handle (all platforms - no OAuth) ──────────
  // The saved handle is the accountability signal for auto-verify claims:
  // reversal audits and abuse review key off it. It is self-declared, so
  // isVerified stays false.

  async manualLink(userId: string, platform: SocialPlatform, input: string) {
    const enabled = await this.isPlatformEnabled(platform);
    if (!enabled) {
      throw new BadRequestException(`${platform} tasks are currently disabled.`);
    }

    const { profileUrl, username } = this.normalizeInput(platform, input);

    await this.prisma.socialAccount.upsert({
      where: { userId_platform: { userId, platform } },
      create: {
        userId,
        platform,
        platformUserId: `manual_${userId}_${platform}`,
        platformUsername: username,
        profileUrl,
        isVerified: false,
        lastSyncedAt: new Date(),
      },
      update: {
        platformUsername: username,
        profileUrl,
        isVerified: false,
        lastSyncedAt: new Date(),
      },
    });

    return { linked: true, platform, profileUrl, username, verified: false };
  }

  private normalizeInput(
    platform: SocialPlatform,
    input: string,
  ): { profileUrl: string | null; username: string | null } {
    const trimmed = input.trim();

    // Already a full URL - keep it and extract username
    if (/^https?:\/\//i.test(trimmed)) {
      return { profileUrl: trimmed, username: this.extractUsernameFromUrl(trimmed) };
    }

    // Handle or bare username (strip leading @)
    const handle = trimmed.startsWith('@') ? trimmed.slice(1) : trimmed;

    switch (platform) {
      case SocialPlatform.TWITTER:
        return { profileUrl: `https://x.com/${handle}`, username: handle };
      case SocialPlatform.INSTAGRAM:
        return { profileUrl: `https://instagram.com/${handle}`, username: handle };
      case SocialPlatform.TIKTOK:
        return { profileUrl: `https://tiktok.com/@${handle}`, username: handle };
      case SocialPlatform.FACEBOOK:
        return { profileUrl: `https://facebook.com/${handle}`, username: handle };
      case SocialPlatform.YOUTUBE:
        return { profileUrl: `https://youtube.com/@${handle}`, username: handle };
      case SocialPlatform.TWITCH:
        return { profileUrl: `https://twitch.tv/${handle}`, username: handle };
      case SocialPlatform.SPOTIFY:
        return { profileUrl: `https://open.spotify.com/user/${handle}`, username: handle };
      case SocialPlatform.TRUSTPILOT:
        return { profileUrl: `https://trustpilot.com/users/${handle}`, username: handle };
      case SocialPlatform.GOOGLE:
        // Google reviews attach to the user profile URL when given as a
        // full link; a bare handle is kept as-is (no canonical URL).
        return { profileUrl: null, username: handle };
      case SocialPlatform.TELEGRAM:
        return { profileUrl: `https://t.me/${handle}`, username: handle };
      case SocialPlatform.DISCORD:
        if (/^discord\.gg\//i.test(trimmed)) {
          return { profileUrl: `https://${trimmed}`, username: null };
        }
        // Discord has no canonical profile URL derivable from a username
        return { profileUrl: null, username: handle };
      default:
        return { profileUrl: trimmed, username: this.extractUsernameFromUrl(trimmed) };
    }
  }

  private extractUsernameFromUrl(url: string): string | null {
    // e.g. https://twitter.com/username  https://tiktok.com/@username  https://instagram.com/username
    // Skip scheme+host so the hostname itself is never captured as the username.
    const match = url.match(/^[a-z][a-z0-9+.-]*:\/\/[^/?#]+\/(?:@)?([\w.-]+)(?:[/?#]|$)/i);
    return match ? match[1] : null;
  }

  /**
   * Transactional verified-identity link - the canonical write path for an
   * identity the platform itself verified (Telegram link challenges run the
   * same ordering in TelegramService). Not reachable from OAuth any more;
   * kept as the single authority for verified-identity writes.
   *
   * Lock ordering (consistent across all social-identity writers):
   *   1. SELECT ... FOR UPDATE on the (userId, platform) slot row -
   *      serializes against profile edits and same-user unlink/reconnect.
   *   2. socialAccount.upsert - the partial unique index on
   *      (platform, platform_user_id) WHERE is_verified serializes
   *      against concurrent claims/unlinks of the same stable identity.
   *   3. claimVerifiedIdentity - runs AFTER the upsert so the reservation
   *      read sees the settled post-conflict state.
   *   4. releaseVerifiedIdentity for the previous verified id when the
   *      user switches identities.
   *   5. consumeReservation for the newly held identity.
   */
  async linkVerifiedAccount(
    userId: string,
    platform: SocialPlatform,
    profile: { platformUserId: string; username: string; profileUrl?: string; avatarUrl?: string },
    tokens: { accessToken: string; refreshToken: string | null; expiresIn?: number },
  ): Promise<void> {
    const tokenExpiresAt = tokens.expiresIn
      ? new Date(Date.now() + tokens.expiresIn * 1000)
      : null;
    const encryptedAccessToken = this.crypto.encrypt(tokens.accessToken);
    const encryptedRefreshToken = tokens.refreshToken
      ? this.crypto.encrypt(tokens.refreshToken)
      : null;

    await this.prisma.$transaction(async (tx) => {
      const slot = await tx.$queryRaw<
        Array<{ id: string; is_verified: boolean; platform_user_id: string }>
      >`
        SELECT id, is_verified, platform_user_id
        FROM social_accounts
        WHERE user_id = ${userId} AND platform = ${platform}::"SocialPlatform"
        FOR UPDATE`;
      const existing = slot[0];

      await tx.socialAccount.upsert({
        where: { userId_platform: { userId, platform } },
        create: {
          userId,
          platform,
          platformUserId: profile.platformUserId,
          platformUsername: profile.username,
          profileUrl: profile.profileUrl,
          avatarUrl: profile.avatarUrl,
          accessToken: encryptedAccessToken,
          refreshToken: encryptedRefreshToken,
          tokenExpiresAt,
          isVerified: true,
          lastSyncedAt: new Date(),
        },
        update: {
          platformUserId: profile.platformUserId,
          platformUsername: profile.username,
          profileUrl: profile.profileUrl,
          avatarUrl: profile.avatarUrl,
          accessToken: encryptedAccessToken,
          refreshToken: encryptedRefreshToken,
          tokenExpiresAt,
          isVerified: true,
          lastSyncedAt: new Date(),
        },
      });

      await this.socialIdentity.claimVerifiedIdentity(tx, {
        platform,
        identityKey: profile.platformUserId,
        userId,
      });

      if (
        existing?.is_verified &&
        existing.platform_user_id !== profile.platformUserId
      ) {
        await this.socialIdentity.releaseVerifiedIdentity(tx, {
          platform,
          identityKey: existing.platform_user_id,
          releasedByUserId: userId,
        });
      }

      await this.socialIdentity.consumeReservation(tx, {
        platform,
        identityKey: profile.platformUserId,
      });
    });
  }

  // ─── List connected accounts ────────────────────────────────────────────────

  async getConnectedAccounts(userId: string) {
    return this.prisma.socialAccount.findMany({
      where: { userId },
      select: {
        id: true,
        platform: true,
        platformUserId: true,
        platformUsername: true,
        profileUrl: true,
        avatarUrl: true,
        followerCount: true,
        isVerified: true,
        lastSyncedAt: true,
        createdAt: true,
      },
      orderBy: { createdAt: 'asc' },
    });
  }

  // ─── Disconnect account ─────────────────────────────────────────────────────

  async disconnect(userId: string, platform: SocialPlatform) {
    const result = await this.prisma.$transaction(async (tx) => {
      // Lock the (user, platform) slot row - serializes against a
      // concurrent link/reconnect on the same slot.
      const rows = await tx.$queryRaw<
        Array<{ id: string; platform_user_id: string; is_verified: boolean }>
      >`
        SELECT id, platform_user_id, is_verified
        FROM social_accounts
        WHERE user_id = ${userId} AND platform = ${platform}::"SocialPlatform"
        FOR UPDATE`;
      const account = rows[0];
      if (!account) throw new NotFoundException('Social account not connected');

      // Verified identities get a 24h reservation so the same social
      // account cannot be claimed by a different Engganyo user right
      // away. Unverified declarations reserve nothing.
      let reservedUntil: Date | null = null;
      if (account.is_verified) {
        reservedUntil = await this.socialIdentity.releaseVerifiedIdentity(tx, {
          platform,
          identityKey: account.platform_user_id,
          releasedByUserId: userId,
        });
      }

      await tx.socialAccount.delete({ where: { id: account.id } });
      if (platform === SocialPlatform.TELEGRAM) {
        // Single authority: the link/history/challenge side state detaches
        // in the same tx, so bot-visible status can never outlive identity.
        await this.socialIdentity.detachTelegramLinkState(tx, userId);
      }

      return { reservedUntil };
    });

    return {
      disconnected: true,
      platform,
      ...(result.reservedUntil && { reservedUntil: result.reservedUntil.toISOString() }),
    };
  }

  /** Expose the platform→taskType mapping for use in other services */
  static getPlatformForTaskType(taskType: TaskType): SocialPlatform | null {
    return TASK_TYPE_PLATFORM[taskType] ?? null;
  }

  /** Return all task types that belong to a given platform */
  static getTaskTypesForPlatform(platform: SocialPlatform): TaskType[] {
    return (Object.entries(TASK_TYPE_PLATFORM) as [TaskType, SocialPlatform][])
      .filter(([, p]) => p === platform)
      .map(([taskType]) => taskType);
  }

  /** Check whether a social platform is enabled for tasks */
  async isPlatformEnabled(platform: SocialPlatform): Promise<boolean> {
    const cfg = await this.prisma.oAuthConfig.findUnique({
      where: { platform },
      select: { enabled: true },
    });
    // Default to true if no config row exists (backward compatible)
    return cfg?.enabled ?? true;
  }
}
