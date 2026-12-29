import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  Prisma,
  SocialPlatform,
  SocialPost,
  SocialPostStatus,
  SocialPostTarget,
  SocialStudioAccount,
  SocialWorkspaceRole,
} from '@prisma/client';

import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';

import { PrismaService } from '../../database/prisma.service';
import { MANUAL_CONNECT, OAUTH_PROVIDERS } from './social-oauth.providers';
import { TelegramAdminService } from '../telegram/telegram-admin.service';
import { DIRECT_PUBLISH_PLATFORMS, PLATFORM_TEXT_LIMITS, publishDirect } from './social-studio.publishers';
import {
  ConnectAccountDto,
  CreatePostDto,
  CreateWorkspaceDto,
  ListPostsQueryDto,
  UpdateAccountDto,
  UpdatePostDto,
  UpdateWorkspaceDto,
} from './dto/social-studio.dto';

const TELEGRAM_COMMAND_TIMEOUT_MS = 30 * 60 * 1000;

function asStringArray(value: Prisma.JsonValue | null): string[] {
  return Array.isArray(value) ? (value as string[]) : [];
}

@Injectable()
export class SocialStudioService {
  private readonly logger = new Logger(SocialStudioService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly telegramAdmin: TelegramAdminService,
  ) {}

  // ─── Workspaces ──────────────────────────────────────────

  listWorkspaces(userId: string, isAdmin: boolean) {
    return this.prisma.socialWorkspace.findMany({
      where: isAdmin
        ? {}
        : { OR: [{ ownerId: userId }, { members: { some: { userId } } }] },
      orderBy: { createdAt: 'asc' },
      include: {
        _count: { select: { accounts: true, posts: true, members: true } },
        members: { include: { user: { select: { id: true, username: true, displayName: true, avatarUrl: true } } } },
      },
    });
  }

  async createWorkspace(userId: string, dto: CreateWorkspaceDto) {
    return this.prisma.socialWorkspace.create({
      data: {
        name: dto.name.trim(),
        color: dto.color ?? '#4f7cff',
        ownerId: userId,
        members: {
          create: { userId, role: SocialWorkspaceRole.OWNER, addedById: userId },
        },
      },
      include: { _count: { select: { accounts: true, posts: true, members: true } } },
    });
  }

  private async requireWorkspace(id: string) {
    const ws = await this.prisma.socialWorkspace.findUnique({ where: { id } });
    if (!ws) throw new NotFoundException('Workspace not found');
    return ws;
  }

  private async requireMembership(workspaceId: string, userId: string, isAdmin: boolean) {
    if (isAdmin) return SocialWorkspaceRole.OWNER;
    const ws = await this.requireWorkspace(workspaceId);
    if (ws.ownerId === userId) return SocialWorkspaceRole.OWNER;
    const member = await this.prisma.socialWorkspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId, userId } },
    });
    if (!member) throw new ForbiddenException('Not a member of this workspace');
    return member.role;
  }

  private async requireWritable(workspaceId: string, userId: string, isAdmin: boolean) {
    const role = await this.requireMembership(workspaceId, userId, isAdmin);
    if (role === SocialWorkspaceRole.VIEWER) {
      throw new ForbiddenException('Viewers cannot change this workspace');
    }
    return role;
  }

  async updateWorkspace(userId: string, isAdmin: boolean, id: string, dto: UpdateWorkspaceDto) {
    await this.requireWritable(id, userId, isAdmin);
    return this.prisma.socialWorkspace.update({
      where: { id },
      data: { name: dto.name?.trim(), color: dto.color },
    });
  }

  async deleteWorkspace(userId: string, isAdmin: boolean, id: string) {
    await this.requireWritable(id, userId, isAdmin);
    await this.prisma.socialWorkspace.delete({ where: { id } });
    return { ok: true };
  }

  // ─── Members ─────────────────────────────────────────────

  async listMembers(userId: string, isAdmin: boolean, workspaceId: string) {
    await this.requireMembership(workspaceId, userId, isAdmin);
    return this.prisma.socialWorkspaceMember.findMany({
      where: { workspaceId },
      include: { user: { select: { id: true, username: true, displayName: true, avatarUrl: true, email: true } } },
      orderBy: { createdAt: 'asc' },
    });
  }

  private async requireOwnerRole(workspaceId: string, userId: string, isAdmin: boolean) {
    const role = await this.requireMembership(workspaceId, userId, isAdmin);
    if (role !== SocialWorkspaceRole.OWNER) {
      throw new ForbiddenException('Only the workspace owner can manage members');
    }
  }

  async addMember(userId: string, isAdmin: boolean, workspaceId: string, identifier: string, role?: SocialWorkspaceRole) {
    await this.requireOwnerRole(workspaceId, userId, isAdmin);
    const ident = identifier.trim().replace(/^@/, '');
    const user = await this.prisma.user.findFirst({
      where: {
        OR: [
          { email: { equals: ident, mode: 'insensitive' } },
          { username: { equals: ident, mode: 'insensitive' } },
          { id: ident },
        ],
      },
      select: { id: true },
    });
    if (!user) throw new NotFoundException('No user found with that email or username');
    const memberUserId = user.id;
    return this.prisma.socialWorkspaceMember.upsert({
      where: { workspaceId_userId: { workspaceId, userId: memberUserId } },
      create: { workspaceId, userId: memberUserId, role: role ?? SocialWorkspaceRole.EDITOR, addedById: userId },
      update: { role: role ?? undefined },
      include: { user: { select: { id: true, username: true, displayName: true, avatarUrl: true, email: true } } },
    });
  }

  async updateMember(userId: string, isAdmin: boolean, workspaceId: string, memberId: string, role: SocialWorkspaceRole) {
    await this.requireOwnerRole(workspaceId, userId, isAdmin);
    const ws = await this.requireWorkspace(workspaceId);
    const member = await this.prisma.socialWorkspaceMember.findFirst({ where: { id: memberId, workspaceId } });
    if (!member) throw new NotFoundException('Member not found');
    if (member.userId === ws.ownerId) {
      throw new BadRequestException('The workspace owner role cannot be changed');
    }
    return this.prisma.socialWorkspaceMember.update({ where: { id: memberId }, data: { role } });
  }

  async removeMember(userId: string, isAdmin: boolean, workspaceId: string, memberId: string) {
    await this.requireOwnerRole(workspaceId, userId, isAdmin);
    const ws = await this.requireWorkspace(workspaceId);
    const member = await this.prisma.socialWorkspaceMember.findFirst({ where: { id: memberId, workspaceId } });
    if (!member) throw new NotFoundException('Member not found');
    if (member.userId === ws.ownerId) {
      throw new BadRequestException('The workspace owner cannot be removed');
    }
    await this.prisma.socialWorkspaceMember.delete({ where: { id: memberId } });
    return { ok: true };
  }

  // ─── Accounts ────────────────────────────────────────────

  async listAccounts(userId: string, isAdmin: boolean, workspaceId: string) {
    await this.requireMembership(workspaceId, userId, isAdmin);
    const accounts = await this.prisma.socialStudioAccount.findMany({
      where: { workspaceId },
      orderBy: [{ platform: 'asc' }, { createdAt: 'asc' }],
      include: { _count: { select: { targets: true } } },
    });
    return accounts.map((a) => this.publicAccount(a));
  }

  /** Social Studio Telegram login: whether the caller has a verified
      Telegram identity bound via the bot's /start ss<CODE> deep link. */
  async telegramSession(userId: string, isAdmin: boolean, workspaceId: string) {
    await this.requireMembership(workspaceId, userId, isAdmin);
    const link = await this.prisma.telegramLink.findFirst({
      where: { userId, unlinkedAt: null },
    });
    return {
      linked: Boolean(link),
      telegramUsername: link?.telegramUsername ?? null,
      telegramUserId: link ? link.telegramUserId.toString() : null,
      bot: this.config.get<string>('app.botUsername') ?? 'EngganyoBot',
    };
  }

  /** Mints (or reuses) a pending login code. The user opens the deep link,
      taps Start in Telegram, and the bot binds their verified identity. */
  async telegramSessionStart(userId: string, isAdmin: boolean, workspaceId: string) {
    await this.requireMembership(workspaceId, userId, isAdmin);
    const existing = await this.prisma.telegramLink.findFirst({
      where: { userId, unlinkedAt: null },
    });
    if (existing) {
      return {
        linked: true,
        telegramUsername: existing.telegramUsername,
        bot: this.config.get<string>('app.botUsername') ?? 'EngganyoBot',
      };
    }
    let challenge = await this.prisma.telegramLinkChallenge.findFirst({
      where: { userId, status: 'PENDING', expiresAt: { gt: new Date() } },
      orderBy: { createdAt: 'desc' },
    });
    if (!challenge) {
      challenge = await this.prisma.telegramLinkChallenge.create({
        data: {
          userId,
          code: randomBytes(6).toString('hex'),
          expiresAt: new Date(Date.now() + 10 * 60 * 1000),
        },
      });
    }
    const bot = this.config.get<string>('app.botUsername') ?? 'EngganyoBot';
    return {
      linked: false,
      code: challenge.code,
      deepLink: `https://t.me/${bot}?start=ss${challenge.code}`,
      bot,
    };
  }

  /** Groups and channels where the caller is an admin AND the main bot is
      active. The bot checks live via a bridge command; the result endpoint
      polls until it finishes. */
  async telegramChats(userId: string, isAdmin: boolean, workspaceId: string) {
    await this.requireMembership(workspaceId, userId, isAdmin);
    const link = await this.prisma.telegramLink.findFirst({
      where: { userId, unlinkedAt: null },
    });
    if (!link) {
      return { linked: false };
    }
    const { command } = await this.telegramAdmin.createCommand(userId, {
      type: 'SOCIAL_TG_CHATS',
      requestKey: `tg-chats:${workspaceId}:${randomUUID()}`,
      params: { telegramUserId: Number(link.telegramUserId) },
    });
    return {
      linked: true,
      commandId: command.id,
      status: command.status,
    };
  }

  /** Poll a chat-listing command started by telegramChats. */
  async telegramChatsResult(userId: string, isAdmin: boolean, workspaceId: string, commandId: string) {
    await this.requireMembership(workspaceId, userId, isAdmin);
    const command = await this.prisma.telegramBotAdminCommand.findUnique({
      where: { id: commandId },
    });
    if (!command || command.adminUserId !== userId || command.type !== 'SOCIAL_TG_CHATS') {
      throw new NotFoundException('Chat listing not found');
    }
    const result = (command.result ?? {}) as {
      chats?: Array<{ chatId?: number | string; title?: string; type?: string; memberCount?: number }>;
    };
    return {
      status: command.status,
      chats: (result.chats ?? []).map((c) => ({
        chatId: String(c.chatId ?? ''),
        title: c.title || String(c.chatId ?? ''),
        type: c.type === 'channel' ? 'channel' : 'group',
        memberCount: c.memberCount ?? 0,
      })),
    };
  }

  private publicAccount(a: SocialStudioAccount & { _count?: { targets: number } }) {
    const { credentials, ...rest } = a;
    const c = credsOf(a);
    return {
      ...rest,
      postCount: a._count?.targets ?? 0,
      hasCredentials: Boolean(credentials),
      credentialKeys: Object.keys(c),
    };
  }


  private publicPost<P extends { targets?: Array<{ account: SocialStudioAccount }> }>(post: P) {
    if (!post.targets) return post;
    return {
      ...post,
      targets: post.targets.map((t) => ({
        ...t,
        account: this.publicAccount(t.account),
      })),
    };
  }

  async connectAccount(userId: string, isAdmin: boolean, workspaceId: string, dto: ConnectAccountDto) {
    await this.requireWritable(workspaceId, userId, isAdmin);
    const account = await this.prisma.socialStudioAccount.create({
      data: {
        workspaceId,
        platform: dto.platform,
        accountType: dto.accountType?.trim() || 'profile',
        externalId: dto.externalId.trim(),
        displayName: dto.displayName.trim(),
        username: dto.username?.trim(),
        avatarUrl: dto.avatarUrl,
        credentials: dto.credentials ? JSON.stringify(dto.credentials) : null,
        status: dto.credentials ? 'ACTIVE' : 'NEEDS_SETUP',
        statusDetail: dto.credentials ? null : 'Connected without credentials. Publishing is disabled until keys are added.',
        addedById: userId,
      },
    });
    return this.publicAccount(account);
  }

  private async requireAccount(id: string) {
    const account = await this.prisma.socialStudioAccount.findUnique({ where: { id } });
    if (!account) throw new NotFoundException('Account not found');
    return account;
  }

  async updateAccount(userId: string, isAdmin: boolean, id: string, dto: UpdateAccountDto) {
    const account = await this.requireAccount(id);
    await this.requireWritable(account.workspaceId, userId, isAdmin);
    const updated = await this.prisma.socialStudioAccount.update({
      where: { id },
      data: {
        displayName: dto.displayName?.trim(),
        username: dto.username?.trim(),
        avatarUrl: dto.avatarUrl,
        credentials: dto.credentials ? JSON.stringify(dto.credentials) : undefined,
        status: dto.status as SocialStudioAccount['status'] | undefined,
        statusDetail: dto.statusDetail,
      },
    });
    return this.publicAccount(updated);
  }

  async removeAccount(userId: string, isAdmin: boolean, id: string) {
    const account = await this.requireAccount(id);
    await this.requireWritable(account.workspaceId, userId, isAdmin);
    await this.prisma.socialStudioAccount.delete({ where: { id } });
    return { ok: true };
  }



  private async appCreds(workspaceId: string, platform: SocialPlatform) {
    const custom = await this.prisma.socialStudioAppKey.findUnique({
      where: { workspaceId_platform: { workspaceId, platform } },
    });
    if (custom) return { clientId: custom.clientId, clientSecret: custom.clientSecret, custom: true };
    const id = process.env[`SOCIAL_${platform}_CLIENT_ID`];
    if (!id) return null;
    return { clientId: id, clientSecret: process.env[`SOCIAL_${platform}_CLIENT_SECRET`] ?? '', custom: false };
  }

  async upsertAppKey(userId: string, isAdmin: boolean, workspaceId: string, platform: SocialPlatform, clientId: string, clientSecret: string) {
    await this.requireWritable(workspaceId, userId, isAdmin);
    if (!OAUTH_PROVIDERS[platform]) throw new BadRequestException(`${platform} does not support OAuth connect`);
    await this.prisma.socialStudioAppKey.upsert({
      where: { workspaceId_platform: { workspaceId, platform } },
      create: { workspaceId, platform, clientId: clientId.trim(), clientSecret: clientSecret.trim() },
      update: { clientId: clientId.trim(), clientSecret: clientSecret.trim() },
    });
    return { ok: true };
  }

  async removeAppKey(userId: string, isAdmin: boolean, workspaceId: string, platform: SocialPlatform) {
    await this.requireWritable(workspaceId, userId, isAdmin);
    await this.prisma.socialStudioAppKey.deleteMany({ where: { workspaceId, platform } });
    return { ok: true };
  }

  // ─── OAuth connect ───────────────────────────────────────

  async oauthCapabilities(workspaceId?: string) {
    const custom = workspaceId
      ? await this.prisma.socialStudioAppKey.findMany({ where: { workspaceId }, select: { platform: true } })
      : [];
    const customSet = new Set(custom.map((k) => k.platform));
    const platforms = Object.values(SocialPlatform).map((platform) => ({
      platform,
      types: OAUTH_PROVIDERS[platform]?.types ?? [],
      manual: MANUAL_CONNECT[platform]
        ? { note: MANUAL_CONNECT[platform]!.note, credKey: MANUAL_CONNECT[platform]!.credKey, credLabel: MANUAL_CONNECT[platform]!.credLabel, credPlaceholder: MANUAL_CONNECT[platform]!.credPlaceholder }
        : null,
      oauthConfigured: Boolean(process.env[`SOCIAL_${platform}_CLIENT_ID`]) || customSet.has(platform),
      customApp: customSet.has(platform),
    }));
    const callbackBase = (process.env['SOCIAL_OAUTH_CALLBACK_BASE'] ?? '').replace(/\/$/, '')
      || (process.env['API_PUBLIC_URL'] ?? 'https://engganyo.com/api');
    return { platforms, redirectUri: `${callbackBase}/social/oauth/callback` };
  }

  private oauthSecret() {
    return this.config.get<string>('jwt.accessSecret') ?? 'dev-access-secret';
  }

  private signState(payload: Record<string, unknown>) {
    const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
    const sig = createHmac('sha256', this.oauthSecret()).update(body).digest('base64url');
    return `${body}.${sig}`;
  }

  private verifyState(state: string): Record<string, unknown> {
    const [body, sig] = (state ?? '').split('.');
    if (!body || !sig) throw new BadRequestException('Invalid OAuth state');
    const expected = createHmac('sha256', this.oauthSecret()).update(body).digest('base64url');
    if (!timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) {
      throw new BadRequestException('Invalid OAuth state signature');
    }
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString()) as Record<string, unknown>;
    if (typeof payload.e !== 'number' || payload.e < Date.now()) {
      throw new BadRequestException('OAuth state expired. Start the connect flow again.');
    }
    return payload;
  }

  async oauthStart(userId: string, isAdmin: boolean, workspaceId: string, platform: SocialPlatform, accountType: string) {
    await this.requireWritable(workspaceId, userId, isAdmin);
    const provider = OAUTH_PROVIDERS[platform];
    if (!provider) throw new BadRequestException(`${platform} does not support OAuth connect`);
    if (!provider.types.some((t) => t.id === accountType)) {
      throw new BadRequestException('Unknown account type');
    }
    const creds = await this.appCreds(workspaceId, platform);
    if (!creds) {
      return { configured: false, authUrl: null };
    }
    const clientId = creds.clientId;
    const callbackBase = (process.env['SOCIAL_OAUTH_CALLBACK_BASE'] ?? '').replace(/\/$/, '')
      || (process.env['API_PUBLIC_URL'] ?? 'https://engganyo.com/api');
    const redirectUri = `${callbackBase}/social/oauth/callback`;
    // X requires PKCE S256: a random verifier rides inside the signed state so
    // the callback can recover it statelessly; only its sha256 hash goes out.
    const verifier = platform === SocialPlatform.TWITTER
      ? randomBytes(32).toString('base64url') : undefined;
    const state = this.signState({
      u: userId, w: workspaceId, p: platform, t: accountType,
      e: Date.now() + 10 * 60 * 1000,
      n: randomBytes(8).toString('hex'),
      ...(verifier ? { v: verifier } : {}),
    });
    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: provider.scope,
      state,
      ...(provider.authExtra?.(accountType) ?? {}),
    });
    if (verifier) {
      params.set('code_challenge', createHash('sha256').update(verifier).digest('base64url'));
      params.set('code_challenge_method', 'S256');
    }
    if (platform === SocialPlatform.TIKTOK) {
      // TikTok names the client credential client_key, not client_id.
      params.delete('client_id');
      params.set('client_key', clientId);
    }
    return { configured: true, authUrl: `${provider.authBase}?${params.toString()}` };
  }

  async oauthCallback(query: { code?: string; state?: string; error?: string }) {
    if (query.error) throw new BadRequestException(`Provider denied the request: ${query.error}`);
    if (!query.code || !query.state) throw new BadRequestException('Missing code or state');
    const payload = this.verifyState(query.state);
    const platform = payload.p as SocialPlatform;
    const accountType = String(payload.t);
    const workspaceId = String(payload.w);
    const userId = String(payload.u);
    const provider = OAUTH_PROVIDERS[platform];
    if (!provider) throw new BadRequestException('Unknown platform');

    const creds = await this.appCreds(workspaceId, platform);
    if (!creds) throw new BadRequestException(`${platform} OAuth is not configured`);
    const clientId = creds.clientId;
    const clientSecret = creds.clientSecret;
    const callbackBase = (process.env['SOCIAL_OAUTH_CALLBACK_BASE'] ?? '').replace(/\/$/, '')
      || (process.env['API_PUBLIC_URL'] ?? 'https://engganyo.com/api');
    const redirectUri = `${callbackBase}/social/oauth/callback`;

    let tokenJson: any;
    if (provider.tokenViaQuery) {
      const qs = new URLSearchParams({
        client_id: clientId, client_secret: clientSecret,
        redirect_uri: redirectUri, code: query.code,
      });
      const res = await fetch(`${provider.tokenUrl}?${qs}`);
      tokenJson = await res.json();
      if (!res.ok) throw new BadRequestException(`Token exchange failed: ${JSON.stringify(tokenJson).slice(0, 200)}`);
    } else {
      const form: Record<string, string> = {
        client_id: clientId, client_secret: clientSecret,
        redirect_uri: redirectUri, code: query.code, grant_type: 'authorization_code',
      };
      if (platform === SocialPlatform.TWITTER) form['code_verifier'] = String(payload['v'] ?? '');
      if (platform === SocialPlatform.TIKTOK) {
        // TikTok token exchange uses client_key, not client_id.
        delete form['client_id'];
        form['client_key'] = clientId;
      }
      const basic = platform === SocialPlatform.TWITTER
        ? Buffer.from(`${clientId}:${clientSecret}`).toString('base64') : undefined;
      const res = await fetch(provider.tokenUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          ...(basic ? { Authorization: `Basic ${basic}` } : {}),
        },
        body: new URLSearchParams(form).toString(),
      });
      tokenJson = await res.json();
      if (!res.ok) throw new BadRequestException(`Token exchange failed: ${JSON.stringify(tokenJson).slice(0, 200)}`);
    }
    const accessToken = tokenJson.access_token as string | undefined;
    if (!accessToken) throw new BadRequestException('Provider returned no access token');

    const identities = await provider.listIdentities(accessToken, accountType, clientId);
    if (!identities.length) {
      throw new BadRequestException('No eligible accounts found for this login');
    }
    const created = [];
    for (const ident of identities) {
      created.push(await this.prisma.socialStudioAccount.create({
        data: {
          workspaceId,
          platform,
          accountType,
          externalId: String(ident.externalId),
          displayName: String(ident.displayName ?? ident.externalId),
          username: ident.username,
          avatarUrl: ident.avatarUrl,
          credentials: JSON.stringify({
            accessToken: ident.accessToken ?? accessToken,
            refreshToken: tokenJson.refresh_token,
            expiresAt: tokenJson.expires_in ? Date.now() + Number(tokenJson.expires_in) * 1000 : undefined,
          }),
          status: 'ACTIVE',
          addedById: userId,
        },
      }));
    }
    return { connected: created.length, platform, workspaceId };
  }

  // ─── Posts ───────────────────────────────────────────────

  async listPosts(userId: string, isAdmin: boolean, workspaceId: string, query: ListPostsQueryDto) {
    await this.requireMembership(workspaceId, userId, isAdmin);
    return this.prisma.socialPost.findMany({
      where: {
        workspaceId,
        status: query.status,
        scheduledAt:
          query.from || query.to
            ? { gte: query.from ?? undefined, lte: query.to ?? undefined }
            : undefined,
      },
      include: { targets: { include: { account: true } } },
      orderBy: [{ scheduledAt: 'asc' }, { createdAt: 'desc' }],
      take: query.limit ?? 200,
    }).then((posts) => posts.map((p) => this.publicPost(p)));
  }

  async createPost(userId: string, isAdmin: boolean, workspaceId: string, dto: CreatePostDto) {
    await this.requireWritable(workspaceId, userId, isAdmin);
    const accounts = await this.prisma.socialStudioAccount.findMany({
      where: { id: { in: dto.accountIds }, workspaceId },
    });
    if (accounts.length !== dto.accountIds.length) {
      throw new BadRequestException('One or more accounts do not belong to this workspace');
    }
    const status = (dto.status as SocialPostStatus) ?? (dto.scheduledAt ? 'SCHEDULED' : 'DRAFT');
    if (status === 'SCHEDULED' && !dto.scheduledAt) {
      throw new BadRequestException('scheduledAt is required for scheduled posts');
    }
    return this.prisma.socialPost.create({
      data: {
        workspaceId,
        createdById: userId,
        text: dto.text,
        mediaUrls: dto.mediaUrls ?? [],
        labels: dto.labels ?? [],
        status,
        scheduledAt: dto.scheduledAt,
        targets: { create: accounts.map((a) => ({ accountId: a.id })) },
      },
      include: { targets: { include: { account: true } } },
    }).then((p) => this.publicPost(p));
  }

  private async requirePost(id: string) {
    const post = await this.prisma.socialPost.findUnique({
      where: { id },
      include: { targets: { include: { account: true } } },
    });
    if (!post) throw new NotFoundException('Post not found');
    return post;
  }

  async updatePost(userId: string, isAdmin: boolean, id: string, dto: UpdatePostDto) {
    const post = await this.requirePost(id);
    await this.requireWritable(post.workspaceId, userId, isAdmin);
    if (post.status === 'PUBLISHED') throw new BadRequestException('Published posts cannot be edited');
    if (post.status === 'SCHEDULED' && post.targets.some((t) => t.publishRef)) {
      throw new BadRequestException('Post is already being published');
    }
    return this.prisma.$transaction(async (tx) => {
      if (dto.accountIds) {
        await tx.socialPostTarget.deleteMany({ where: { postId: id, status: 'PENDING', publishRef: null } });
        const existing = await tx.socialPostTarget.findMany({ where: { postId: id }, select: { accountId: true } });
        const keep = new Set(dto.accountIds);
        const toAdd = dto.accountIds.filter((a) => !existing.some((e) => e.accountId === a));
        for (const target of existing.filter((e) => !keep.has(e.accountId))) {
          await tx.socialPostTarget.deleteMany({ where: { postId: id, accountId: target.accountId, status: 'PENDING' } });
        }
        if (toAdd.length) {
          const valid = await tx.socialStudioAccount.findMany({ where: { id: { in: toAdd }, workspaceId: post.workspaceId } });
          if (valid.length !== toAdd.length) throw new BadRequestException('One or more accounts do not belong to this workspace');
          await tx.socialPostTarget.createMany({ data: toAdd.map((accountId) => ({ postId: id, accountId })) });
        }
      }
      return tx.socialPost.update({
        where: { id },
        data: {
          text: dto.text,
          mediaUrls: dto.mediaUrls,
          labels: dto.labels,
          scheduledAt: dto.scheduledAt === null ? null : dto.scheduledAt,
          status: dto.scheduledAt ? 'SCHEDULED' : dto.scheduledAt === null ? 'DRAFT' : undefined,
        },
        include: { targets: { include: { account: true } } },
      }).then((p) => this.publicPost(p));
    });
  }

  async publishPostNow(userId: string, isAdmin: boolean, id: string) {
    const post = await this.requirePost(id);
    await this.requireWritable(post.workspaceId, userId, isAdmin);
    if (post.status === 'PUBLISHED') throw new BadRequestException('Post is already published');
    if (!post.targets.length) throw new BadRequestException('Add at least one account first');
    const updated = await this.prisma.socialPost.update({
      where: { id },
      data: { status: 'SCHEDULED', scheduledAt: new Date() },
    });
    await this.dispatchPost(updated.id);
    return this.publicPost(await this.requirePost(id));
  }

  async unschedulePost(userId: string, isAdmin: boolean, id: string) {
    const post = await this.requirePost(id);
    await this.requireWritable(post.workspaceId, userId, isAdmin);
    if (post.status !== 'SCHEDULED') throw new BadRequestException('Only scheduled posts can be unscheduled');
    if (post.targets.some((t) => t.publishRef || t.status !== 'PENDING')) {
      throw new BadRequestException('Publishing already started for this post');
    }
    return this.prisma.socialPost.update({
      where: { id },
      data: { status: 'DRAFT', scheduledAt: null },
      include: { targets: { include: { account: true } } },
    }).then((p) => this.publicPost(p));
  }

  async deletePost(userId: string, isAdmin: boolean, id: string) {
    const post = await this.requirePost(id);
    await this.requireWritable(post.workspaceId, userId, isAdmin);
    await this.prisma.socialPost.delete({ where: { id } });
    return { ok: true };
  }

  // ─── Publishing ──────────────────────────────────────────

  /** Cron entry: dispatch every due scheduled post, then sync async targets. */
  async dispatchDuePosts() {
    const due = await this.prisma.socialPost.findMany({
      where: { status: 'SCHEDULED', scheduledAt: { lte: new Date() } },
      select: { id: true },
      take: 50,
    });
    for (const row of due) {
      await this.dispatchPost(row.id).catch((e) => {
        this.logger.warn(`dispatchPost ${row.id} failed: ${e instanceof Error ? e.message : e}`);
      });
    }
    await this.syncTelegramTargets();
  }

  private async dispatchPost(postId: string) {
    const post = await this.prisma.socialPost.findUnique({
      where: { id: postId },
      include: { targets: { include: { account: true } } },
    });
    if (!post || post.status !== 'SCHEDULED') return;
    for (const target of post.targets) {
      if (target.status !== 'PENDING' || target.publishRef) continue;
      await this.dispatchTarget(post, target).catch((e) => {
        this.logger.warn(`target ${target.id} dispatch failed: ${e instanceof Error ? e.message : e}`);
      });
    }
    await this.resolvePostStatus(postId);
  }

  private async dispatchTarget(
    post: SocialPost,
    target: SocialPostTarget & { account: SocialStudioAccount },
  ) {
    const { account } = target;
    if (account.status !== 'ACTIVE') {
      await this.failTarget(target.id, `Account is ${account.status.toLowerCase().replace('_', ' ')}`);
      return;
    }
    const textLimit = PLATFORM_TEXT_LIMITS[account.platform];
    if (textLimit && post.text.length > textLimit) {
      await this.failTarget(
        target.id,
        `Text is ${post.text.length} characters but ${account.platform} allows ${textLimit}. Edit the post or remove this account.`,
      );
      return;
    }
    if (account.platform === SocialPlatform.TELEGRAM) {
      await this.enqueueTelegramTarget(post, target);
      return;
    }
    if (DIRECT_PUBLISH_PLATFORMS.has(account.platform)) {
      try {
        const appCreds = await this.appCreds(account.workspaceId, account.platform);
        const receipt = await publishDirect(account, post, appCreds ?? undefined);
        if (receipt.updatedCredentials) {
          await this.prisma.socialStudioAccount.update({
            where: { id: account.id },
            data: { credentials: receipt.updatedCredentials, lastSyncAt: new Date() },
          });
        }
        await this.prisma.socialPostTarget.update({
          where: { id: target.id },
          data: {
            status: 'PUBLISHED',
            publishedAt: new Date(),
            platformPostId: receipt.platformPostId,
            error: null,
          },
        });
      } catch (e) {
        await this.failTarget(target.id, e instanceof Error ? e.message : String(e));
      }
      return;
    }
    await this.failTarget(
      target.id,
      `Publishing to ${account.platform} is not configured yet. Add the platform app credentials on the account.`,
    );
  }

  private async enqueueTelegramTarget(
    post: SocialPost,
    target: SocialPostTarget & { account: SocialStudioAccount },
  ) {
    const chatId = String(credsOf(target.account).chatId ?? target.account.externalId ?? '').trim();
    if (!chatId) {
      await this.failTarget(target.id, 'Telegram account has no chat id. Reconnect with a channel id.');
      return;
    }
    const adminUserId = post.createdById ?? (await this.prisma.socialWorkspace.findUnique({
      where: { id: post.workspaceId }, select: { ownerId: true },
    }))?.ownerId;
    if (!adminUserId) {
      await this.failTarget(target.id, 'No admin user available to sign the publish command');
      return;
    }
    const { command } = await this.telegramAdmin.createCommand(adminUserId, {
      type: 'SOCIAL_POST_SEND',
      requestKey: `social-target:${target.id}`,
      params: {
        chatId,
        text: post.text,
        mediaUrls: asStringArray(post.mediaUrls),
      },
    });
    await this.prisma.socialPostTarget.update({
      where: { id: target.id },
      data: { publishRef: command.id },
    });
  }

  /** Reconcile targets waiting on the telegram bot command queue. */
  private async syncTelegramTargets() {
    const waiting = await this.prisma.socialPostTarget.findMany({
      where: { status: 'PENDING', publishRef: { not: null } },
      take: 200,
    });
    for (const target of waiting) {
      const command = await this.prisma.telegramBotAdminCommand.findUnique({
        where: { id: target.publishRef! },
      });
      if (!command) {
        await this.failTarget(target.id, 'Publish command was lost');
        continue;
      }
      if (command.status === 'DONE') {
        const result = (command.result ?? {}) as { messageId?: number | string };
        await this.prisma.socialPostTarget.update({
          where: { id: target.id },
          data: {
            status: 'PUBLISHED',
            publishedAt: new Date(),
            platformPostId: result.messageId != null ? String(result.messageId) : null,
            error: null,
          },
        });
      } else if (command.status === 'DEAD') {
        await this.failTarget(target.id, command.error ?? 'Telegram publish failed');
      } else if (Date.now() - command.createdAt.getTime() > TELEGRAM_COMMAND_TIMEOUT_MS) {
        await this.failTarget(target.id, 'Telegram publish timed out waiting for the bot');
      }
      await this.resolvePostStatus(target.postId);
    }
  }

  private async failTarget(targetId: string, error: string) {
    await this.prisma.socialPostTarget.update({
      where: { id: targetId },
      data: { status: 'FAILED', error: error.slice(0, 500) },
    });
  }

  private async resolvePostStatus(postId: string) {
    const targets = await this.prisma.socialPostTarget.findMany({
      where: { postId },
      select: { status: true },
    });
    if (!targets.length || targets.some((t) => t.status === 'PENDING')) return;
    const published = targets.some((t) => t.status === 'PUBLISHED');
    await this.prisma.socialPost.update({
      where: { id: postId },
      data: {
        status: published ? 'PUBLISHED' : 'FAILED',
        publishedAt: published ? new Date() : null,
      },
    });
  }

  // ─── Analytics ───────────────────────────────────────────

  async analytics(userId: string, isAdmin: boolean, workspaceId: string, days = 30) {
    await this.requireMembership(workspaceId, userId, isAdmin);
    const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
    const statusCounts = await Promise.all(
      (['IDEA', 'DRAFT', 'SCHEDULED', 'PUBLISHED', 'FAILED'] as const).map((st) =>
        this.prisma.socialPost.count({ where: { workspaceId, status: st } }),
      ),
    );
    const postsByStatus = {
      IDEA: statusCounts[0],
      DRAFT: statusCounts[1],
      SCHEDULED: statusCounts[2],
      PUBLISHED: statusCounts[3],
      FAILED: statusCounts[4],
    };
    const [accounts, publishedInRange, targets, latestAccountMetrics] =
      await this.prisma.$transaction([
        this.prisma.socialStudioAccount.findMany({
          where: { workspaceId },
          select: { id: true, platform: true, displayName: true, username: true, avatarUrl: true, status: true },
        }),
        this.prisma.socialPost.count({
          where: { workspaceId, status: 'PUBLISHED', publishedAt: { gte: since } },
        }),
        this.prisma.socialPostTarget.findMany({
          where: { post: { workspaceId } },
          select: {
            id: true,
            status: true,
            publishedAt: true,
            account: { select: { platform: true } },
            metrics: { orderBy: { capturedAt: 'desc' }, take: 1 },
          },
        }),
        this.prisma.socialStudioAccountMetric.findMany({
          where: { account: { workspaceId } },
          orderBy: { capturedAt: 'desc' },
          distinct: ['accountId'],
        }),
      ]);

    const followersByAccount = new Map(latestAccountMetrics.map((m) => [m.accountId, m.followers]));
    const totals = { views: 0, reactions: 0, comments: 0, shares: 0 };
    const perPlatform = new Map<string, { published: number; failed: number; pending: number }>();
    for (const t of targets) {
      const m = t.metrics[0];
      if (m) {
        totals.views += m.views;
        totals.reactions += m.reactions;
        totals.comments += m.comments;
        totals.shares += m.shares;
      }
      const key = t.account.platform;
      const entry = perPlatform.get(key) ?? { published: 0, failed: 0, pending: 0 };
      if (t.status === 'PUBLISHED') entry.published += 1;
      else if (t.status === 'FAILED') entry.failed += 1;
      else entry.pending += 1;
      perPlatform.set(key, entry);
    }

    return {
      rangeDays: days,
      accounts: accounts.map((a) => ({ ...a, followers: followersByAccount.get(a.id) ?? null })),
      posts: {
        byStatus: postsByStatus,
        publishedInRange,
      },
      engagement: totals,
      perPlatform: Object.fromEntries(perPlatform),
    };
  }
}

function credsOf(account: SocialStudioAccount): Record<string, unknown> {
  if (!account.credentials) return {};
  try {
    const parsed = JSON.parse(account.credentials);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}
