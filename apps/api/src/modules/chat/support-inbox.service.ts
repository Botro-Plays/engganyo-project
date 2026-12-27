import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron, CronExpression } from '@nestjs/schedule';
import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';

import { PrismaService } from '../../database/prisma.service';
import { ChatService } from './chat.service';

interface ImapConfig {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  mailbox: string;
}

/** Polls the support mailbox and folds email into the support queue. A mail
   that matches a conversation (References anchor or "ENG-{id}" token) is
   appended as a reply once the sender proves to be the ticket owner. Any
   other mail opens a new EMAIL ticket in the human queue and gets a receipt,
   so contact@ works like a real support desk. */
@Injectable()
export class SupportInboxService {
  private readonly logger = new Logger(SupportInboxService.name);
  private warnedMissingConfig = false;
  private polling = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly chatService: ChatService,
    private readonly config: ConfigService,
  ) {}

  private imapConfig(): ImapConfig {
    return this.config.get<ImapConfig>('email.imap', {
      host: '',
      port: 993,
      secure: true,
      user: '',
      pass: '',
      mailbox: 'INBOX',
    });
  }

  @Cron(CronExpression.EVERY_MINUTE)
  async poll(): Promise<void> {
    const cfg = this.imapConfig();
    if (!cfg.host || !cfg.user || !cfg.pass) {
      if (!this.warnedMissingConfig) {
        this.warnedMissingConfig = true;
        this.logger.log('Support inbox polling disabled - SUPPORT_IMAP_* not configured');
      }
      return;
    }
    if (this.polling) return; // previous sweep still running
    this.polling = true;

    const client = new ImapFlow({
      host: cfg.host,
      port: cfg.port,
      secure: cfg.secure,
      auth: { user: cfg.user, pass: cfg.pass },
      logger: false,
      socketTimeout: 30_000,
    });

    try {
      await client.connect();
      const lock = await client.getMailboxLock(cfg.mailbox);
      try {
        const uids = await client.search({ seen: false }, { uid: true });
        if (!uids || uids.length === 0) return;
        for (const uid of uids.slice(0, 50)) {
          await this.processMessage(client, uid);
        }
      } finally {
        lock.release();
      }
      await client.logout();
    } catch (err) {
      this.logger.warn(`Support inbox poll failed: ${err instanceof Error ? err.message : err}`);
      try { await client.logout(); } catch { /* connection already dead */ }
    } finally {
      this.polling = false;
    }
  }

  private async processMessage(client: ImapFlow, uid: number): Promise<void> {
    try {
      const fetched = await client.fetchOne(uid, { source: true }, { uid: true });
      if (fetched === false || !fetched.source) return;
      const parsed = await simpleParser(fetched.source);

      const fromAddress = parsed.from?.value?.[0]?.address?.toLowerCase() ?? '';
      const fromName = parsed.from?.value?.[0]?.name || null;
      const body = this.extractReplyText(parsed.text ?? '', parsed.html);
      const conversationId = this.extractConversationId(parsed);

      // No conversation match: a fresh email opens a new ticket.
      if (!conversationId) {
        if (fromAddress && body) {
          const newId = await this.chatService.ingestEmailTicket(
            fromAddress,
            fromName,
            parsed.subject ?? null,
            body,
          );
          this.logger.log(`Email ticket ${newId} opened from ${fromAddress}`);
        }
        await client.messageFlagsAdd(uid, ['\\Seen'], { uid: true });
        return;
      }

      const convo = await this.prisma.chatConversation.findUnique({
        where: { id: conversationId },
        include: { user: { select: { email: true } } },
      });
      const ownerEmail = (convo?.user?.email ?? convo?.guestEmail)?.toLowerCase();

      if (!ownerEmail || ownerEmail !== fromAddress) {
        this.logger.warn(
          `Email reply rejected for ${conversationId}: sender ${fromAddress || 'unknown'} does not own the conversation`,
        );
        await client.messageFlagsAdd(uid, ['\\Seen'], { uid: true });
        return;
      }

      if (body) {
        const ok = await this.chatService.ingestEmailReply(conversationId, body);
        if (ok) {
          this.logger.log(`Email reply added to conversation ${conversationId} from ${fromAddress}`);
        }
      }
      await client.messageFlagsAdd(uid, ['\\Seen'], { uid: true });
    } catch (err) {
      this.logger.warn(`Failed to process inbound uid ${uid}: ${err instanceof Error ? err.message : err}`);
    }
  }

  /** Order of trust: References/In-Reply-To anchor first (tamper-safe exact
     id), then the ENG-{id} token in subject or body for clients that strip
     threading headers. */
  private extractConversationId(parsed: { inReplyTo?: string; references?: string | string[]; subject?: string; text?: string }): string | null {
    const headerBlob = [
      parsed.inReplyTo ?? '',
      ...(Array.isArray(parsed.references) ? parsed.references : parsed.references ? [parsed.references] : []),
    ].join(' ');
    const headerMatch = headerBlob.match(/chat-([a-z0-9]{15,})@engganyo\.com/i);
    if (headerMatch) return headerMatch[1];

    const bodyBlob = `${parsed.subject ?? ''}\n${parsed.text ?? ''}`;
    const tokenMatch = bodyBlob.match(/ENG-([a-z0-9]{15,})/i);
    return tokenMatch ? tokenMatch[1] : null;
  }

  /** Keeps only the new part of a reply: stops at the first quoted-history
     marker, strips signature separators and leftover whitespace. */
  private extractReplyText(text: string, html: unknown): string {
    let source = text.trim();
    if (!source && typeof html === 'string') {
      source = html
        .replace(/<style[\s\S]*?<\/style>/gi, '')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/\s+/g, ' ')
        .trim();
    }

    const lines = source.split(/\r?\n/);
    const kept: string[] = [];
    for (const line of lines) {
      const t = line.trim();
      if (
        t.startsWith('>') ||
        /^On .{0,300}wrote:$/i.test(t) ||
        /^-+\s*Original Message\s*-+$/i.test(t) ||
        /^From:\s.+@/i.test(t) ||
        /^_{3,}$/.test(t)
      ) break;
      kept.push(line);
    }

    return kept.join('\n').trim().slice(0, 4000);
  }
}
