import { BadRequestException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac, timingSafeEqual } from 'crypto';
import { UserStatus } from '@prisma/client';

import { PrismaService } from '../../database/prisma.service';

/** Signed, non-expiring unsubscribe links for promotional email. The token is
 *  `base64url(userId).base64url(hmac)`, keyed off the access secret with a
 *  purpose suffix so it can never be replayed as any other token. */
@Injectable()
export class UnsubscribeService {
  constructor(
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
  ) {}

  private mac(userId: string): Buffer {
    const key = `${this.config.get<string>('jwt.accessSecret', 'dev-access-secret')}:email-unsubscribe`;
    return createHmac('sha256', key).update(userId).digest();
  }

  sign(userId: string): string {
    return `${Buffer.from(userId, 'utf8').toString('base64url')}.${this.mac(userId).toString('base64url')}`;
  }

  /** Returns the user id when the token is authentic, otherwise null. */
  verify(token: string | undefined): string | null {
    const [idPart, sigPart] = (token ?? '').split('.');
    if (!idPart || !sigPart) return null;
    let userId: string;
    try {
      userId = Buffer.from(idPart, 'base64url').toString('utf8');
    } catch {
      return null;
    }
    const given = Buffer.from(sigPart, 'base64url');
    const expected = this.mac(userId);
    if (!userId || given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
    return userId;
  }

  private frontendUrl(): string {
    return this.config.get<string>('app.frontendUrl', 'http://localhost:3000').replace(/\/$/, '');
  }

  /** Link shown in the email footer: a web page with a confirm button. */
  pageUrl(userId: string): string {
    return `${this.frontendUrl()}/unsubscribe?token=${this.sign(userId)}`;
  }

  /** RFC 8058 one-click endpoint (POST) for the List-Unsubscribe header. */
  oneClickUrl(userId: string): string {
    return `${this.frontendUrl()}/api/email/unsubscribe?token=${this.sign(userId)}`;
  }

  headers(userId: string): Record<string, string> {
    return {
      'List-Unsubscribe': `<${this.oneClickUrl(userId)}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    };
  }

  async unsubscribe(token: string | undefined): Promise<void> {
    const userId = this.verify(token);
    if (!userId) throw new BadRequestException('This unsubscribe link is not valid.');
    await this.prisma.user.updateMany({ where: { id: userId }, data: { marketingEmailsEnabled: false } });
  }

  /** Re-checked right before sending: staggered jobs can outlive an opt-out. */
  async canReceiveMarketing(userId: string): Promise<boolean> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { marketingEmailsEnabled: true, status: true, deletedAt: true },
    });
    return !!user && !user.deletedAt && user.status === UserStatus.ACTIVE && user.marketingEmailsEnabled;
  }
}
