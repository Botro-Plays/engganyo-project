import {
  Injectable,
  ConflictException,
  UnauthorizedException,
  BadRequestException,
  NotFoundException,
  ServiceUnavailableException,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import * as argon2 from 'argon2';
import { nanoid } from 'nanoid';
import type { Request, Response } from 'express';
import { UserStatus } from '@prisma/client';

import { PrismaService } from '../../database/prisma.service';
import { RedisService } from '../../database/redis.service';
import { EmailService } from '../email/email.service';
import { AntiAbuseService } from '../anti-abuse/anti-abuse.service';
import { NotificationsService } from '../notifications/notifications.service';
import { ReferralsService } from '../referrals/referrals.service';
import { NotificationType } from '@prisma/client';
import type { RegisterDto } from './dto/register.dto';
import type { LoginDto } from './dto/login.dto';
import type { ForgotPasswordDto } from './dto/forgot-password.dto';
import type { JwtPayload } from './interfaces/jwt-payload.interface';
import { TwoFactorService } from './two-factor.service';
import type { TwoFactorRequiredResult } from './two-factor.service';

// ─── Internal types ────────────────────────────────────────────
interface TokenPair {
  accessToken: string;
  refreshToken: string;
}

export interface SafeUser {
  id: string;
  email: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  bio: string | null;
  role: string;
  status: string;
  xp: number;
  level: number;
  vp: number;
  vipTier: { name: string; level: number; displayName: string; perks: unknown } | null;
  creditBalance: number;
  reputationScore: number;
  currentStreak: number;
  longestStreak: number;
  referralCode: string;
  referredBy: { username: string; displayName: string | null } | null;
  createdAt: Date;
  twoFactorEnabled: boolean;
  nextTierProgress?: number;
  trustScore?: { score: number; level: string } | null;
}

export interface AuthResult {
  user: SafeUser;
  accessToken: string;
}

export type LoginResult = AuthResult | TwoFactorRequiredResult;

// ─── Constants ─────────────────────────────────────────────────
const REFRESH_COOKIE = 'refresh_token';
const REFERRAL_CODE_LENGTH = 8;
const WELCOME_CREDITS = 200;

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly emailService: EmailService,
    private readonly antiAbuse: AntiAbuseService,
    private readonly twoFactor: TwoFactorService,
    private readonly notificationsService: NotificationsService,
    private readonly redisService: RedisService,
    private readonly referralsService: ReferralsService,
  ) {}

  // ─── Register ──────────────────────────────────────────────

  async register(dto: RegisterDto, res: Response, registrationIp?: string, userAgent?: string): Promise<AuthResult> {
    // Validate reCAPTCHA if enabled (config read from DB with 30s cache)
    await this.assertRecaptcha(dto.recaptchaToken, 'register');

    // Block disposable email addresses
    if (await this.isDisposableEmail(dto.email)) {
      throw new BadRequestException('Disposable email addresses are not allowed');
    }

    const [existingEmail, existingUsername] = await Promise.all([
      this.prisma.user.findUnique({ where: { email: dto.email }, select: { id: true } }),
      this.prisma.user.findUnique({ where: { username: dto.username }, select: { id: true } }),
    ]);

    if (existingEmail) throw new ConflictException('Email already registered');
    if (existingUsername) throw new ConflictException('Username already taken');

    let referredById: string | undefined;
    if (dto.referralCode) {
      const referrer = await this.prisma.user.findUnique({
        where: { referralCode: dto.referralCode },
        select: { id: true },
      });
      if (referrer) referredById = referrer.id;
    }

    const [passwordHash, referralCode] = await Promise.all([
      argon2.hash(dto.password),
      this.generateUniqueReferralCode(),
    ]);

    const emailVerificationEnabled = this.configService.get<boolean>(
      'app.features.emailVerification',
      false,
    );
    const initialStatus = emailVerificationEnabled
      ? UserStatus.PENDING_VERIFICATION
      : UserStatus.ACTIVE;
    const emailVerToken = emailVerificationEnabled ? nanoid(32) : null;

    const user = await this.prisma.withTransaction(async (tx) => {
      const newUser = await tx.user.create({
        data: {
          email: dto.email,
          username: dto.username,
          passwordHash,
          referralCode,
          referredById,
          status: initialStatus,
          creditBalance: WELCOME_CREDITS,
          ...(registrationIp && { registrationIp }),
        },
      });

      const wallet = await tx.wallet.create({
        data: {
          userId: newUser.id,
          balance: WELCOME_CREDITS,
          lifetimeEarned: WELCOME_CREDITS,
        },
      });

      await tx.transaction.create({
        data: {
          walletId: wallet.id,
          type: 'EARN_ADMIN_GRANT',
          status: 'COMPLETED',
          amount: WELCOME_CREDITS,
          balanceBefore: 0,
          balanceAfter: WELCOME_CREDITS,
          description: 'Welcome bonus credits',
        },
      });

      await tx.userProfile.create({ data: { userId: newUser.id } });
      await tx.trustScore.create({ data: { userId: newUser.id } });

      if (referredById) {
        await tx.referral.create({
          data: { referrerId: referredById, refereeId: newUser.id },
        });
      }

      if (emailVerificationEnabled && emailVerToken) {
        await tx.emailVerification.create({
          data: {
            userId: newUser.id,
            email: dto.email,
            token: emailVerToken,
            expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
          },
        });
      }

      return newUser;
    });

    // Sprint 7: Award sign-up referral milestone (outside tx to avoid lock contention)
    if (referredById) {
      void this.referralsService.awardSignUpBonus(user.id).catch(() => null);
    }

    if (emailVerificationEnabled && emailVerToken) {
      this.emailService.queueVerificationEmail(dto.email, emailVerToken).catch((err: Error) => {
        this.logger.warn(`Failed to queue verification email: ${err.message}`);
      });
    }

    // Welcome notification (non-blocking)
    void this.notificationsService.createNotification(
      user.id,
      NotificationType.WELCOME,
      'Welcome to Engganyo!',
      'Thanks for joining. Complete tasks, earn credits, and grow your presence. Check out available campaigns to get started!',
      { href: '/dashboard' },
    ).catch(() => null);

    const tokens = await this.generateTokens({
      sub: user.id,
      email: user.email,
      username: user.username,
      role: user.role,
      status: user.status,
    });

    await this.storeSession(tokens.refreshToken, user.id, registrationIp, userAgent);
    this.setRefreshCookie(res, tokens.refreshToken);

    // Async IP-based multi-account check (non-blocking)
    if (registrationIp) {
      this.checkIpMultiAccount(user.id, registrationIp).catch((err: Error) => {
        this.logger.warn(`IP multi-account check failed for ${user.id}: ${err.message}`);
      });
      this.antiAbuse.recordIp(user.id, registrationIp, 'register').catch(() => undefined);
    }

    return { user: this.sanitizeUser(user), accessToken: tokens.accessToken };
  }

  // ─── IP Multi-account detection (async, non-blocking) ──────

  private async checkIpMultiAccount(newUserId: string, ip: string): Promise<void> {
    const existingFromIp = await this.prisma.user.findFirst({
      where: {
        registrationIp: ip,
        id: { not: newUserId },
        OR: [
          { status: UserStatus.SUSPENDED },
          { abuseFlags: { some: { isResolved: false, severity: { in: ['critical', 'high'] } } } },
        ],
      },
      select: { id: true, status: true },
    });

    if (existingFromIp) {
      this.logger.warn(`Multi-account suspected: new user ${newUserId} shares registration IP ${ip} with flagged/banned account ${existingFromIp.id}`);
      await this.prisma.abuseFlag.create({
        data: {
          userId: newUserId,
          flagType: 'multi_account',
          severity: 'high',
          description: `Registration IP ${ip} previously used by suspended/flagged account`,
        },
      });
    }
  }

  // ─── Login ─────────────────────────────────────────────────

  async login(dto: LoginDto, res: Response, ip?: string, userAgent?: string): Promise<LoginResult> {
    // Validate credentials first
    const isEmail = dto.emailOrUsername.includes('@');
    const user = await this.prisma.user.findFirst({
      where: isEmail
        ? { email: dto.emailOrUsername.toLowerCase() }
        : { username: dto.emailOrUsername.toLowerCase() },
    });

    if (!user) throw new UnauthorizedException('Invalid credentials');

    const passwordValid = await argon2.verify(user.passwordHash, dto.password);
    if (!passwordValid) throw new UnauthorizedException('Invalid credentials');

    if (user.status === UserStatus.PENDING_VERIFICATION) {
      throw new BadRequestException({
        message: 'Please verify your email before signing in.',
        code: 'EMAIL_NOT_VERIFIED',
        email: user.email,
      });
    }
    if (user.status === UserStatus.BANNED) {
      throw new UnauthorizedException('Account has been banned');
    }
    if (user.status === UserStatus.SUSPENDED) {
      throw new UnauthorizedException('Account is temporarily suspended');
    }
    if (user.status === UserStatus.DEACTIVATED) {
      throw new UnauthorizedException('Account has been deactivated');
    }

    // Validate reCAPTCHA if enabled (config read from DB with 30s cache)
    await this.assertRecaptcha(dto.recaptchaToken, 'login');

    const hasTwoFactor = !!(user.twoFactorTotpSecret || user.twoFactorEmailEnabled);
    if (hasTwoFactor) {
      const methods: ('totp' | 'email')[] = [];
      if (user.twoFactorTotpSecret) methods.push('totp');
      if (user.twoFactorEmailEnabled) methods.push('email');
      const twoFactorToken = await this.twoFactor.generateTwoFactorToken(user.id);
      return { requiresTwoFactor: true as const, twoFactorToken, availableMethods: methods };
    }

    await this.prisma.user.update({
      where: { id: user.id },
      data: { lastActiveAt: new Date() },
    });

    const remember = dto.remember === true;
    const tokens = await this.generateTokens({
      sub: user.id,
      email: user.email,
      username: user.username,
      role: user.role,
      status: user.status,
    }, remember);

    await this.storeSession(tokens.refreshToken, user.id, ip, userAgent, remember);
    this.setRefreshCookie(res, tokens.refreshToken, remember);

    if (ip) {
      void this.antiAbuse.recordIp(user.id, ip, 'login').catch(() => null);
    }

    return { user: this.sanitizeUser(user), accessToken: tokens.accessToken };
  }

  // ─── Complete 2FA Login ────────────────────────────────────

  async completeTwoFactorLogin(
    twoFactorToken: string,
    code: string,
    method: 'totp' | 'email' | 'backup',
    res: Response,
    ip?: string,
    userAgent?: string,
    remember = false,
  ): Promise<AuthResult> {
    const userId = await this.twoFactor.validateTwoFactorToken(twoFactorToken);

    const valid = await this.twoFactor.verifyLoginCode(userId, code, method);
    if (!valid) {
      throw new BadRequestException('Invalid or expired verification code.');
    }

    const user = await this.prisma.user.findUnique({
      where: { id: userId, deletedAt: null },
    });
    if (!user) throw new UnauthorizedException('User not found');

    await this.prisma.user.update({
      where: { id: user.id },
      data: { lastActiveAt: new Date() },
    });

    const tokens = await this.generateTokens({
      sub: user.id,
      email: user.email,
      username: user.username,
      role: user.role,
      status: user.status,
    }, remember);

    await this.storeSession(tokens.refreshToken, user.id, ip, userAgent, remember);
    this.setRefreshCookie(res, tokens.refreshToken, remember);

    if (ip) {
      void this.antiAbuse.recordIp(user.id, ip, 'login_2fa').catch(() => null);
    }

    return { user: this.sanitizeUser(user), accessToken: tokens.accessToken };
  }

  // ─── Logout ────────────────────────────────────────────────

  async logout(req: Request, res: Response): Promise<void> {
    const refreshToken = this.getRefreshTokenFromCookie(req);
    if (refreshToken) {
      await this.revokeSession(refreshToken).catch(() => undefined);
    }
    this.clearRefreshCookie(res);
  }

  // ─── Refresh ───────────────────────────────────────────────

  async refresh(req: Request, res: Response): Promise<{ accessToken: string }> {
    const refreshToken = this.getRefreshTokenFromCookie(req);
    if (!refreshToken) throw new UnauthorizedException('Refresh token missing');

    let payload: JwtPayload & { rem?: boolean };
    try {
      payload = this.jwtService.verify<JwtPayload & { rem?: boolean }>(refreshToken, {
        secret: this.configService.get<string>('jwt.refreshSecret'),
      });
    } catch {
      this.clearRefreshCookie(res);
      throw new UnauthorizedException('Invalid or expired refresh token');
    }
    if (payload.purpose !== 'refresh') {
      this.clearRefreshCookie(res);
      throw new UnauthorizedException('Invalid token purpose');
    }

    const session = await this.prisma.userSession.findUnique({
      where: { refreshToken },
    });

    if (!session || session.isRevoked || session.expiresAt < new Date()) {
      this.clearRefreshCookie(res);
      throw new UnauthorizedException('Session expired or revoked');
    }

    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub, deletedAt: null },
    });
    if (!user) throw new UnauthorizedException('User not found');

    await this.graceRevokeSession(refreshToken);

    const remember = payload.rem === true;
    const tokens = await this.generateTokens({
      sub: user.id,
      email: user.email,
      username: user.username,
      role: user.role,
      status: user.status,
    }, remember);

    const ip = req.ip ?? req.socket?.remoteAddress ?? '';
    await this.storeSession(tokens.refreshToken, user.id, ip, req.headers['user-agent'] ?? '', remember);
    this.setRefreshCookie(res, tokens.refreshToken, remember);

    if (ip) {
      void this.antiAbuse.recordIp(user.id, ip, 'refresh').catch(() => null);
    }

    return { accessToken: tokens.accessToken };
  }

  // ─── Get Current User ──────────────────────────────────────

  async getMe(userId: string): Promise<SafeUser> {
    const cacheKey = `auth:me:${userId}`;
    // Cache failures degrade to a fresh DB read - a Redis outage must not
    // turn a successful read (or a preceding settlement) into an error.
    const cached = await this.redisService.getJson<SafeUser>(cacheKey).catch((err: unknown) => {
      this.logger.warn(`auth:me cache read failed for userId=${userId}: ${err instanceof Error ? err.message : String(err)}`);
      return null;
    });
    if (cached) {
      // creditBalance is volatile: wallet mutations never invalidate this
      // cache, so always resolve it from the ledger-backed wallet row.
      const wallet = await this.prisma.wallet.findUnique({
        where: { userId },
        select: { balance: true },
      });
      return { ...cached, creditBalance: wallet?.balance ?? cached.creditBalance };
    }

    const user = await this.prisma.user.findUnique({
      where: { id: userId, deletedAt: null },
      include: {
        vipTier: { select: { name: true, level: true, displayName: true, perks: true, requirementVp: true } },
        referredBy: { select: { username: true, displayName: true } },
        wallet: { select: { balance: true } },
        trustScore: { select: { score: true, level: true } },
      },
    });
    if (!user) throw new NotFoundException('User not found');

    const base = this.sanitizeUser(user);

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

    // wallet.balance is authoritative (ledger-backed); user.creditBalance is
    // only a denormalized mirror and can lag (e.g. referral bonuses).
    const result: SafeUser = {
      ...base,
      nextTierProgress,
      creditBalance: user.wallet?.balance ?? base.creditBalance,
    };
    // Best-effort cache write - a Redis failure must not fail the request.
    await this.redisService.setJson(cacheKey, result, 3600).catch((err: unknown) => {
      this.logger.warn(`auth:me cache write failed for userId=${userId}: ${err instanceof Error ? err.message : String(err)}`);
    });
    return result;
  }

  // ─── Forgot Password ───────────────────────────────────────

  async forgotPassword(dto: ForgotPasswordDto): Promise<void> {
    const { email } = dto;

    await this.assertRecaptcha(dto.recaptchaToken, 'forgot_password');

    const user = await this.prisma.user.findUnique({
      where: { email },
      select: { id: true, email: true },
    });
    if (!user) return;

    await this.prisma.passwordReset.updateMany({
      where: { userId: user.id, usedAt: null },
      data: { usedAt: new Date() },
    });

    const token = nanoid(32);
    await this.prisma.passwordReset.create({
      data: {
        userId: user.id,
        email,
        token,
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      },
    });

    this.emailService.queuePasswordResetEmail(email, token).catch((err: Error) => {
      this.logger.warn(`Failed to queue password reset email: ${err.message}`);
    });
  }

  // ─── Reset Password ────────────────────────────────────────

  async resetPassword(token: string, newPassword: string): Promise<void> {
    const reset = await this.prisma.passwordReset.findUnique({ where: { token } });

    if (!reset || reset.usedAt || reset.expiresAt < new Date()) {
      throw new BadRequestException('Invalid or expired reset token');
    }

    const passwordHash = await argon2.hash(newPassword);

    await this.prisma.withTransaction(async (tx) => {
      await tx.user.update({ where: { id: reset.userId }, data: { passwordHash } });
      await tx.passwordReset.update({ where: { id: reset.id }, data: { usedAt: new Date() } });
      await tx.userSession.updateMany({
        where: { userId: reset.userId, isRevoked: false },
        data: { isRevoked: true },
      });
    });
  }

  // ─── Verify Email ──────────────────────────────────────────

  async verifyEmail(token: string): Promise<void> {
    const verification = await this.prisma.emailVerification.findUnique({ where: { token } });

    if (!verification || verification.expiresAt < new Date()) {
      throw new BadRequestException('Invalid or expired verification token');
    }

    if (verification.usedAt) {
      const user = await this.prisma.user.findUnique({
        where: { id: verification.userId },
        select: { status: true },
      });
      if (user?.status === UserStatus.ACTIVE) return;
      throw new BadRequestException('Invalid or expired verification token');
    }

    await this.prisma.withTransaction(async (tx) => {
      await tx.user.update({
        where: { id: verification.userId },
        data: { status: UserStatus.ACTIVE },
      });
      await tx.emailVerification.update({
        where: { id: verification.id },
        data: { usedAt: new Date() },
      });
    });

    // Drop any stale JWT/profile cache entry from before verification.
    await this.redisService.invalidateUserCaches(verification.userId);
  }

  // ─── Resend Verification ───────────────────────────────────

  async resendVerification(email: string): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { email },
      select: { id: true, status: true },
    });

    if (!user) {
      return; // Silent - don't reveal if email is registered
    }

    if (user.status === UserStatus.ACTIVE) {
      throw new BadRequestException('This account is already verified. Please sign in.');
    }

    await this.prisma.emailVerification.deleteMany({
      where: { userId: user.id, usedAt: null },
    });

    const token = nanoid(32);
    await this.prisma.emailVerification.create({
      data: {
        userId: user.id,
        email,
        token,
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      },
    });

    this.emailService.queueVerificationEmail(email, token).catch((err: Error) => {
      this.logger.warn(`Failed to queue resend verification email: ${err.message}`);
    });
  }

  // ─── Private helpers ───────────────────────────────────────

  private refreshTtl(remember: boolean): string {
    return remember
      ? this.configService.get<string>('jwt.rememberExpiresIn', '30d')
      : this.configService.get<string>('jwt.refreshExpiresIn', '7d');
  }

  private async generateTokens(payload: JwtPayload, remember = false): Promise<TokenPair> {
    const [accessToken, refreshToken] = await Promise.all([
      this.jwtService.signAsync({ ...payload, purpose: 'access', jti: nanoid() }, {
        secret: this.configService.get<string>('jwt.accessSecret'),
        expiresIn: this.configService.get<string>('jwt.accessExpiresIn', '15m'),
      }),
      this.jwtService.signAsync(
        { ...payload, purpose: 'refresh', jti: nanoid(), ...(remember ? { rem: true } : {}) },
        {
          secret: this.configService.get<string>('jwt.refreshSecret'),
          expiresIn: this.refreshTtl(remember),
        },
      ),
    ]);
    return { accessToken, refreshToken };
  }

  private async storeSession(
    refreshToken: string,
    userId: string,
    ipAddress?: string,
    userAgent?: string,
    remember = false,
  ): Promise<void> {
    const expiresAt = new Date(Date.now() + this.parseDuration(this.refreshTtl(remember)));
    await this.prisma.userSession.create({
      data: {
        userId,
        refreshToken,
        expiresAt,
        ...(ipAddress && { ipAddress }),
        ...(userAgent && { userAgent }),
        lastUsedAt: new Date(),
      },
    });
  }

  private async revokeSession(refreshToken: string): Promise<void> {
    await this.prisma.userSession
      .update({ where: { refreshToken }, data: { isRevoked: true } })
      .catch(() => undefined);
  }

  private setRefreshCookie(res: Response, token: string, remember = false): void {
    const isProd = this.configService.get<string>('app.nodeEnv') === 'production';
    res.cookie(REFRESH_COOKIE, token, {
      httpOnly: true,
      secure: isProd,
      sameSite: isProd ? 'strict' : 'lax',
      // remembered logins get a persistent cookie; the rest die with the browser session
      ...(remember ? { maxAge: this.parseDuration(this.refreshTtl(true)) } : {}),
      path: '/',
    });
  }

  private async graceRevokeSession(refreshToken: string): Promise<void> {
    // Rotation race tolerance: a second tab refreshing with the same cookie inside
    // the grace window mints its own session instead of tearing this one down and
    // logging the user out everywhere. Past the window the token is dead - the same
    // theft-detection an instant revoke gives.
    await this.prisma.userSession
      .update({ where: { refreshToken }, data: { expiresAt: new Date(Date.now() + 30_000) } })
      .catch(() => undefined);
  }

  private clearRefreshCookie(res: Response): void {
    res.clearCookie(REFRESH_COOKIE, { httpOnly: true, path: '/' });
  }

  private getRefreshTokenFromCookie(req: Request): string | null {
    return (req.cookies as Record<string, string>)[REFRESH_COOKIE] ?? null;
  }

  private sanitizeUser(user: {
    id: string;
    email: string;
    username: string;
    displayName: string | null;
    avatarUrl: string | null;
    bio: string | null;
    role: string;
    status: string;
    xp: number;
    level: number;
    vp: number;
    vipTierId: string | null;
    vipTier?: { name: string; level: number; displayName: string; perks: unknown } | null;
    creditBalance: number;
    reputationScore: number;
    currentStreak: number;
    longestStreak: number;
    referralCode: string;
    referredBy?: { username: string; displayName: string | null } | null;
    createdAt: Date;
    twoFactorTotpSecret?: string | null;
    twoFactorEmailEnabled?: boolean;
    trustScore?: { score: number; level: string } | null;
  }): SafeUser {
    return {
      id: user.id,
      email: user.email,
      username: user.username,
      displayName: user.displayName,
      avatarUrl: user.avatarUrl,
      bio: user.bio,
      role: user.role,
      status: user.status,
      xp: user.xp,
      level: user.level,
      vp: user.vp,
      vipTier: user.vipTier ?? (user.vipTierId ? { name: '', level: 0, displayName: '', perks: {} } : null),
      creditBalance: user.creditBalance,
      reputationScore: user.reputationScore,
      currentStreak: user.currentStreak,
      longestStreak: user.longestStreak,
      referralCode: user.referralCode,
      referredBy: user.referredBy ? { username: user.referredBy.username, displayName: user.referredBy.displayName } : null,
      createdAt: user.createdAt,
      twoFactorEnabled: !!(user.twoFactorTotpSecret || user.twoFactorEmailEnabled),
      trustScore: user.trustScore ?? null,
    };
  }

  private async generateUniqueReferralCode(): Promise<string> {
    let code: string;
    let exists: boolean;
    do {
      code = nanoid(REFERRAL_CODE_LENGTH).toUpperCase();
      exists = !!(await this.prisma.user.findUnique({
        where: { referralCode: code },
        select: { id: true },
      }));
    } while (exists);
    return code;
  }

  private parseDuration(duration: string): number {
    const match = /^(\d+)([smhd])$/.exec(duration);
    if (!match) return 7 * 24 * 60 * 60 * 1000;
    const value = parseInt(match[1]!, 10);
    const unit = match[2]!;
    const multipliers: Record<string, number> = {
      s: 1_000,
      m: 60 * 1_000,
      h: 60 * 60 * 1_000,
      d: 24 * 60 * 60 * 1_000,
    };
    return value * (multipliers[unit] ?? 1_000);
  }

  // ─── reCAPTCHA (DB-backed config with 30s in-memory cache) ──

  private recaptchaCache: {
    enabled: boolean;
    version: 'v2' | 'v3';
    v3SiteKey: string;
    v3SecretKey: string;
    v2SiteKey: string;
    v2SecretKey: string;
    cachedAt: number;
  } | null = null;

  private async getRecaptchaConfig() {
    const CACHE_TTL = 30_000;
    if (this.recaptchaCache && Date.now() - this.recaptchaCache.cachedAt < CACHE_TTL) {
      return this.recaptchaCache;
    }
    const keys = ['recaptcha_enabled','recaptcha_version','recaptcha_v3_site_key','recaptcha_v3_secret_key','recaptcha_v2_site_key','recaptcha_v2_secret_key'];
    const rows = await this.prisma.platformConfig.findMany({ where: { key: { in: keys } } });
    const map = new Map(rows.map((r) => [r.key, r.value]));
    this.recaptchaCache = {
      enabled:      (map.get('recaptcha_enabled')       as boolean) ?? false,
      version:      ((map.get('recaptcha_version') as string) ?? 'v3') as 'v2' | 'v3',
      v3SiteKey:    (map.get('recaptcha_v3_site_key')   as string)  ?? '',
      v3SecretKey:  (map.get('recaptcha_v3_secret_key') as string)  ?? '',
      v2SiteKey:    (map.get('recaptcha_v2_site_key')   as string)  ?? '',
      v2SecretKey:  (map.get('recaptcha_v2_secret_key') as string)  ?? '',
      cachedAt: Date.now(),
    };
    return this.recaptchaCache;
  }

  invalidateRecaptchaCache() {
    this.recaptchaCache = null;
  }

  async getPublicConfig() {
    const cfg = await this.getRecaptchaConfig();
    // Fetch all rows (no filter) - platforms with no row default to enabled=true on the backend
    const ALL_MANAGED_PLATFORMS = ['YOUTUBE', 'TIKTOK', 'INSTAGRAM', 'FACEBOOK', 'TWITTER', 'TWITCH', 'SPOTIFY', 'TELEGRAM', 'DISCORD', 'TRUSTPILOT', 'GOOGLE'] as const;
    const oauthRows = await this.prisma.oAuthConfig.findMany({
      select: { platform: true, enabled: true },
    });
    const oauthMap = new Map(oauthRows.map((r) => [r.platform as string, r.enabled]));
    const enabledPlatformsArr = ALL_MANAGED_PLATFORMS.filter((p) => oauthMap.get(p) ?? true);

    // Public fee config (isPublic=true keys from platform config)
    const feeConfigs = await this.prisma.platformConfig.findMany({
      where: { key: { in: ['fee_base_rate', 'fee_promo_enabled', 'fee_promo_rate', 'fee_promo_until', 'campaign_min_budget'] } },
      select: { key: true, value: true },
    });
    const feeMap = new Map(feeConfigs.map((c) => [c.key, c.value]));

    return {
      recaptchaEnabled:   cfg.enabled,
      recaptchaVersion:    cfg.version,
      recaptchaV3SiteKey: cfg.v3SiteKey  || null,
      recaptchaV2SiteKey: cfg.v2SiteKey  || null,
      enabledPlatforms:   enabledPlatformsArr,
      feeBaseRate:        typeof feeMap.get('fee_base_rate') === 'number' ? feeMap.get('fee_base_rate') : 0.10,
      feePromoEnabled:    feeMap.get('fee_promo_enabled') === true,
      feePromoRate:       typeof feeMap.get('fee_promo_rate') === 'number' ? feeMap.get('fee_promo_rate') : 0.05,
      feePromoUntil:      typeof feeMap.get('fee_promo_until') === 'string' ? feeMap.get('fee_promo_until') : '',
      campaignMinBudget:  typeof feeMap.get('campaign_min_budget') === 'number' ? feeMap.get('campaign_min_budget') : 100,
    };
  }

  private readonly recaptchaTimeoutMs = 5_000;
  private readonly recaptchaMinScore = 0.5;

  private async assertRecaptcha(token: string | undefined, expectedAction: 'login' | 'register' | 'forgot_password'): Promise<void> {
    const cfg = await this.getRecaptchaConfig();
    if (!cfg.enabled) return;

    if (!token) {
      this.logger.warn(`reCAPTCHA token missing (${expectedAction})`);
      throw new BadRequestException('reCAPTCHA token is required');
    }

    const envSecret = this.configService.get<string>('app.recaptcha.secret', '');
    const secret = cfg.version === 'v2'
      ? (cfg.v2SecretKey || envSecret)
      : (cfg.v3SecretKey || envSecret);

    // Fail closed: enabled without a usable configuration is an outage, not a bypass.
    if (!secret) {
      this.logger.error('reCAPTCHA is enabled but no secret key is configured - failing closed');
      throw new ServiceUnavailableException('Human verification is temporarily unavailable. Please try again later.');
    }

    let data: { success: boolean; score?: number; action?: string; hostname?: string; 'error-codes'?: string[] };
    try {
      const response = await fetch('https://www.google.com/recaptcha/api/siteverify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: `secret=${encodeURIComponent(secret)}&response=${encodeURIComponent(token)}`,
        signal: AbortSignal.timeout(this.recaptchaTimeoutMs),
      });
      if (!response.ok) throw new Error(`siteverify HTTP ${response.status}`);
      data = (await response.json()) as typeof data;
    } catch (error) {
      // Provider outage/timeout: fail closed with a retryable error.
      this.logger.warn(`reCAPTCHA verification unavailable (${expectedAction}): ${String(error)}`);
      throw new ServiceUnavailableException('Human verification is temporarily unavailable. Please try again.');
    }

    if (data.success !== true) {
      this.logger.warn(`reCAPTCHA rejected (${expectedAction}): ${(data['error-codes'] ?? []).join(', ') || 'unsuccessful'}`);
      throw new BadRequestException('reCAPTCHA validation failed. Please try again.');
    }

    // Hostname must match this deployment - a token minted for another
    // property using the same keys must not be accepted.
    const expectedHosts = this.expectedRecaptchaHosts();
    if (typeof data.hostname !== 'string' || !expectedHosts.has(data.hostname.toLowerCase())) {
      this.logger.warn(`reCAPTCHA hostname mismatch (${expectedAction})`);
      throw new BadRequestException('reCAPTCHA validation failed. Please try again.');
    }

    if (cfg.version === 'v2') return; // v2 is interactive: success + hostname suffice

    // v3: require a finite in-range score at/above threshold and the
    // expected action; malformed provider responses are rejected.
    if (typeof data.score !== 'number' || !Number.isFinite(data.score) || data.score < this.recaptchaMinScore || data.score > 1) {
      this.logger.warn(`reCAPTCHA score rejected (${expectedAction})`);
      throw new BadRequestException('reCAPTCHA validation failed. Please try again.');
    }
    if (typeof data.action !== 'string' || data.action !== expectedAction) {
      this.logger.warn(`reCAPTCHA action mismatch (${expectedAction})`);
      throw new BadRequestException('reCAPTCHA validation failed. Please try again.');
    }
  }

  private expectedRecaptchaHosts(): Set<string> {
    try {
      const host = new URL(this.configService.get<string>('app.frontendUrl', '')).hostname.toLowerCase();
      if (!host) return new Set(['localhost']);
      const hosts = new Set([host]);
      hosts.add(host.startsWith('www.') ? host.slice(4) : `www.${host}`);
      return hosts;
    } catch {
      return new Set(['localhost']);
    }
  }

  private async isDisposableEmail(email: string): Promise<boolean> {
    const domain = email.split('@')[1]?.toLowerCase();

    // Local blocklist of common disposable email domains
    const blocklist = [
      'temp-mail.org',
      'guerrillamail.com',
      'mailinator.com',
      '10minutemail.com',
      'throwawaymail.com',
      'sharklasers.com',
      'getairmail.com',
      'tempmail.net',
      'yopmail.com',
      'maildrop.cc',
    ];

    // Check local blocklist first
    if (blocklist.some(blocked => domain === blocked || domain.endsWith(`.${blocked}`))) {
      return true;
    }

    // Optional: Check against external API (debounce.io)
    // This provides more comprehensive coverage but adds external dependency
    const enableDisposableCheck = this.configService.get<boolean>(
      'features.antiAbuse',
      true,
    );

    if (enableDisposableCheck) {
      try {
        const response = await fetch(`https://disposable.debounce.io/?domain=${domain}`);
        const data = (await response.json()) as { disposable: string };
        return data.disposable === 'true';
      } catch (error) {
        // If API fails, fall back to local blocklist only
        this.logger.warn(`Disposable email check API failed: ${String(error)}`);
      }
    }

    return false;
  }

  // ─── Admin PIN ─────────────────────────────────────────────

  async setAdminPin(userId: string, pin: string, twoFactorCode: string): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { twoFactorTotpSecret: true, twoFactorEmailEnabled: true, email: true },
    });
    if (!user) throw new UnauthorizedException('User not found');

    // Require 2FA verification to set/change admin PIN
    const hasTwoFactor = !!(user.twoFactorTotpSecret || user.twoFactorEmailEnabled);
    if (!hasTwoFactor) {
      throw new BadRequestException('Two-factor authentication must be enabled before setting an admin PIN.');
    }

    const valid = await this.twoFactor.verifyLoginCode(userId, twoFactorCode, 'totp');
    if (!valid) {
      // Try email as fallback
      const emailValid = user.twoFactorEmailEnabled
        ? await this.twoFactor.verifyLoginCode(userId, twoFactorCode, 'email')
        : false;
      if (!emailValid) {
        throw new BadRequestException('Invalid 2FA code. Please try again.');
      }
    }

    if (pin.length < 4 || pin.length > 20) {
      throw new BadRequestException('Admin PIN must be between 4 and 20 characters.');
    }

    const hash = await argon2.hash(pin);
    await this.prisma.user.update({
      where: { id: userId },
      data: { adminPinHash: hash },
    });
    this.logger.log(`Admin PIN set for user ${userId}`);
  }

  async verifyAdminPin(userId: string, pin: string): Promise<boolean> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { adminPinHash: true },
    });
    if (!user?.adminPinHash) return true; // No PIN set = allow
    return argon2.verify(user.adminPinHash, pin);
  }

  async removeAdminPin(userId: string, twoFactorCode: string): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { twoFactorTotpSecret: true, twoFactorEmailEnabled: true },
    });
    if (!user) throw new UnauthorizedException('User not found');

    const valid = await this.twoFactor.verifyLoginCode(userId, twoFactorCode, 'totp');
    if (!valid) {
      const emailValid = user.twoFactorEmailEnabled
        ? await this.twoFactor.verifyLoginCode(userId, twoFactorCode, 'email')
        : false;
      if (!emailValid) {
        throw new BadRequestException('Invalid 2FA code. Please try again.');
      }
    }

    await this.prisma.user.update({
      where: { id: userId },
      data: { adminPinHash: null },
    });
    this.logger.log(`Admin PIN removed for user ${userId}`);
  }
}
