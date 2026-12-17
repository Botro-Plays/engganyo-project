import { Injectable, NotFoundException, ForbiddenException, BadRequestException } from '@nestjs/common';
import { ForumTopicStatus, NotificationType, TrustLevel, UserRole } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { EventsService } from '../events/events.service';
import type { CreateTopicDto } from './dto/create-topic.dto';
import type { UpdateTopicDto } from './dto/update-topic.dto';
import type { CreateReplyDto } from './dto/create-reply.dto';
import type { UpdateReplyDto } from './dto/update-reply.dto';
import type { CreateReactionDto } from './dto/create-reaction.dto';
import type { ListTopicsDto } from './dto/list-topics.dto';

@Injectable()
export class ForumService {
  constructor(
    private prisma: PrismaService,
    private notifications: NotificationsService,
    private eventsService: EventsService,
  ) {}

  // ─── Helper: Send mention notifications ──────────────────────────

  private async sendMentionNotifications(
    content: string,
    authorId: string,
    topicId: string,
    replyId?: string,
  ): Promise<void> {
    const mentionRegex = /@\[([^\]]+)\]\(user:([a-zA-Z0-9-]+)\)/g;
    const mentionedIds = new Set<string>();
    let match;

    while ((match = mentionRegex.exec(content)) !== null) {
      if (match[2] !== authorId) mentionedIds.add(match[2]);
    }

    if (mentionedIds.size === 0) return;

    const author = await this.prisma.user.findUnique({
      where: { id: authorId },
      select: { username: true, displayName: true },
    });
    const authorName = author?.displayName ?? author?.username ?? 'Someone';

    await Promise.all(
      Array.from(mentionedIds).map((userId) =>
        this.notifications.createNotification(
          userId,
          NotificationType.FORUM_MENTION,
          'You were mentioned',
          `${authorName} mentioned you in a forum ${replyId ? 'reply' : 'topic'}`,
          { topicId, ...(replyId && { replyId }) },
        ).catch(() => undefined), // fire-and-forget: never block the main action
      ),
    );
  }

  // ─── Helper: Validate user mentions ─────────────────────────────

  private async validateUserMentions(content: string, authorId: string): Promise<void> {
    // Parse user mentions from content: @[username](user:id)
    const userMentionRegex = /@\[([^\]]+)\]\(user:([a-zA-Z0-9-]+)\)/g;
    const mentionedUserIds = new Set<string>();
    let match;

    while ((match = userMentionRegex.exec(content)) !== null) {
      mentionedUserIds.add(match[2]);
    }

    if (mentionedUserIds.size === 0) return;

    // Get current user's role
    const currentUser = await this.prisma.user.findUnique({
      where: { id: authorId },
      select: { role: true },
    });

    const isAdmin = currentUser?.role === UserRole.ADMIN || 
                    currentUser?.role === UserRole.SUPER_ADMIN || 
                    currentUser?.role === UserRole.MODERATOR;

    // Admins can mention anyone
    if (isAdmin) return;

    // For non-admins, check if mentioned users allow mentions
    const mentionedUsers = await this.prisma.user.findMany({
      where: {
        id: { in: Array.from(mentionedUserIds) },
      },
      select: {
        id: true,
        username: true,
        profile: {
          select: {
            allowMentions: true,
          },
        },
      },
    });

    for (const user of mentionedUsers) {
      if (user.profile?.allowMentions === false) {
        throw new ForbiddenException(`@${user.username} has disabled mentions`);
      }
    }
  }

  // ─── Topics ──────────────────────────────────────────────

  async listTopics(dto: ListTopicsDto, userRole?: string) {
    const { page = 1, limit = 20, status, search, sort } = dto;
    const skip = (page - 1) * limit;
    const term = search?.trim();

    // Build where clause
    const validStatuses: ForumTopicStatus[] = ['OPEN', 'LOCKED', 'PINNED', 'HIDDEN'];
    const isValidStatus = status && validStatuses.includes(status as ForumTopicStatus);
    
    // Admins can see all statuses, regular users see OPEN, PINNED, and LOCKED
    const isAdmin = userRole === UserRole.ADMIN || userRole === UserRole.SUPER_ADMIN || userRole === UserRole.MODERATOR;

    // Build visibility filter: non-admins can never see HIDDEN topics
    const visibilityFilter = isAdmin
      ? {}
      : { status: { in: [ForumTopicStatus.OPEN, ForumTopicStatus.PINNED, ForumTopicStatus.LOCKED] } };

    const where = {
      ...(isValidStatus
        ? { ...visibilityFilter, status: status as ForumTopicStatus }
        : isAdmin
          ? {}
          : visibilityFilter),
      ...(term
        ? {
            OR: [
              { title: { contains: term, mode: 'insensitive' as const } },
              { content: { contains: term, mode: 'insensitive' as const } },
              { author: { username: { contains: term, mode: 'insensitive' as const } } },
            ],
          }
        : {}),
    };

    const orderBy = sort === 'oldest'
      ? [{ isPinned: 'desc' as const }, { createdAt: 'asc' as const }]
      : sort === 'most_replies'
        ? [{ isPinned: 'desc' as const }, { replyCount: 'desc' as const }]
        : sort === 'most_views'
          ? [{ isPinned: 'desc' as const }, { viewCount: 'desc' as const }]
          : [{ isPinned: 'desc' as const }, { createdAt: 'desc' as const }];

    const [items, total] = await Promise.all([
      this.prisma.forumTopic.findMany({
        where,
        select: {
          id: true,
          title: true,
          content: true,
          status: true,
          isPinned: true,
          viewCount: true,
          replyCount: true,
          createdAt: true,
          updatedAt: true,
          author: {
            select: { id: true, username: true, displayName: true, avatarUrl: true },
          },
          _count: {
            select: { replies: true, reactions: true },
          },
        },
        orderBy,
        skip,
        take: limit,
      }),
      this.prisma.forumTopic.count({ where }),
    ]);

    return { items, meta: { total, page, limit, totalPages: Math.ceil(total / limit) } };
  }

  async getTopic(id: string, userRole?: string) {
    const isAdmin = userRole === UserRole.ADMIN || userRole === UserRole.SUPER_ADMIN || userRole === UserRole.MODERATOR;
    
    const topic = await this.prisma.forumTopic.findUnique({
      where: isAdmin ? { id } : { id, status: { not: ForumTopicStatus.HIDDEN } },
      select: {
        id: true,
        title: true,
        content: true,
        status: true,
        isPinned: true,
        viewCount: true,
        replyCount: true,
        lockedAt: true,
        lockedBy: true,
        createdAt: true,
        updatedAt: true,
        author: {
          select: { id: true, username: true, displayName: true, avatarUrl: true },
        },
        replies: {
          where: { parentReplyId: null },
          select: {
            id: true,
            content: true,
            isEdited: true,
            editedAt: true,
            createdAt: true,
            updatedAt: true,
            author: {
              select: { id: true, username: true, displayName: true, avatarUrl: true },
            },
            campaign: {
              select: { id: true, title: true, status: true, taskType: true },
            },
            childReplies: {
              select: {
                id: true,
                content: true,
                isEdited: true,
                editedAt: true,
                createdAt: true,
                updatedAt: true,
                parentReplyId: true,
                author: {
                  select: { id: true, username: true, displayName: true, avatarUrl: true },
                },
                campaign: {
                  select: { id: true, title: true, status: true, taskType: true },
                },
                _count: {
                  select: { childReplies: true, reactions: true },
                },
              },
              orderBy: { createdAt: 'asc' },
            },
            _count: {
              select: { childReplies: true, reactions: true },
            },
          },
          orderBy: { createdAt: 'asc' },
        },
        _count: {
          select: { reactions: true },
        },
      },
    });

    if (!topic) {
      throw new NotFoundException('Topic not found');
    }

    // Increment view count
    await this.prisma.forumTopic.update({
      where: { id },
      data: { viewCount: { increment: 1 } },
    });

    return topic;
  }

  async createTopic(userId: string, dto: CreateTopicDto) {
    // Check trust score gate
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { trustScore: true },
    });

    if (!user || !user.trustScore) {
      throw new BadRequestException('Trust score not found');
    }

    if (user.trustScore.level !== TrustLevel.MEDIUM && user.trustScore.level !== TrustLevel.HIGH && user.trustScore.level !== TrustLevel.VERIFIED) {
      throw new ForbiddenException('You need at least MEDIUM trust level to create forum topics');
    }

    // Validate user mentions
    await this.validateUserMentions(dto.content, userId);

    // Validate campaign if provided
    if (dto.campaignId) {
      const campaign = await this.prisma.campaign.findUnique({
        where: { id: dto.campaignId },
        select: { userId: true, status: true },
      });

      if (!campaign) {
        throw new NotFoundException('Campaign not found');
      }

      if (campaign.userId !== userId) {
        throw new ForbiddenException('You can only link your own campaigns');
      }

      // Only allow linking active campaigns
      if (campaign.status !== 'ACTIVE' && campaign.status !== 'PENDING_REVIEW') {
        throw new BadRequestException('Can only link active campaigns');
      }
    }

    const topic = await this.prisma.forumTopic.create({
      data: {
        title: dto.title,
        content: dto.content,
        authorId: userId,
        campaignId: dto.campaignId,
      },
      select: {
        id: true,
        title: true,
        content: true,
        status: true,
        createdAt: true,
        campaign: {
          select: {
            id: true,
            title: true,
            status: true,
            taskType: true,
          },
        },
        author: {
          select: { id: true, username: true, displayName: true, avatarUrl: true },
        },
      },
    });

    void this.sendMentionNotifications(dto.content, userId, topic.id);
    this.eventsService.emitBroadcast('topic:new', { topicId: topic.id });

    return topic;
  }

  async updateTopic(id: string, userId: string, dto: UpdateTopicDto) {
    const topic = await this.prisma.forumTopic.findUnique({
      where: { id },
      select: { authorId: true, status: true },
    });

    if (!topic) {
      throw new NotFoundException('Topic not found');
    }

    if (topic.authorId !== userId) {
      throw new ForbiddenException('You can only edit your own topics');
    }

    if (topic.status === ForumTopicStatus.LOCKED) {
      throw new ForbiddenException('This topic is locked');
    }

    const updated = await this.prisma.forumTopic.update({
      where: { id },
      data: dto,
      select: {
        id: true,
        title: true,
        content: true,
        updatedAt: true,
      },
    });

    this.eventsService.emitBroadcast('topic:updated', { topicId: id });

    return updated;
  }

  async deleteTopic(id: string, userId: string, userRole: UserRole) {
    const topic = await this.prisma.forumTopic.findUnique({
      where: { id },
      select: { authorId: true },
    });

    if (!topic) {
      throw new NotFoundException('Topic not found');
    }

    if (topic.authorId !== userId && userRole !== UserRole.ADMIN && userRole !== UserRole.MODERATOR && userRole !== UserRole.SUPER_ADMIN) {
      throw new ForbiddenException('You can only delete your own topics');
    }

    await this.prisma.forumTopic.delete({
      where: { id },
    });

    this.eventsService.emitBroadcast('topic:deleted', { topicId: id });

    return { success: true };
  }

  // ─── Replies ─────────────────────────────────────────────

  async getReplies(topicId: string, page = 1, limit = 20, _userRole?: string) {
    const skip = (page - 1) * limit;

    const [items, total] = await Promise.all([
      this.prisma.forumReply.findMany({
        where: { topicId },
        select: {
          id: true,
          content: true,
          isEdited: true,
          editedAt: true,
          createdAt: true,
          updatedAt: true,
          campaign: {
            select: {
              id: true,
              title: true,
              status: true,
              taskType: true,
            },
          },
          author: {
            select: { id: true, username: true, displayName: true, avatarUrl: true },
          },
          parentReplyId: true,
          _count: {
            select: { childReplies: true, reactions: true },
          },
        },
        orderBy: { createdAt: 'asc' },
        skip,
        take: limit,
      }),
      this.prisma.forumReply.count({ where: { topicId } }),
    ]);

    return { items, meta: { total, page, limit, totalPages: Math.ceil(total / limit) } };
  }

  async createReply(topicId: string, userId: string, userRole: string, dto: CreateReplyDto) {
    const topic = await this.prisma.forumTopic.findUnique({
      where: { id: topicId },
      select: { status: true, lockedAt: true },
    });

    if (!topic) {
      throw new NotFoundException('Topic not found');
    }

    // Regular users cannot reply to locked or hidden topics, but admins can
    const isAdmin = userRole === UserRole.ADMIN || userRole === UserRole.SUPER_ADMIN || userRole === UserRole.MODERATOR;
    if (!isAdmin && (topic.status === ForumTopicStatus.LOCKED || topic.status === ForumTopicStatus.HIDDEN)) {
      throw new ForbiddenException('This topic is locked or hidden');
    }

    // Check trust score gate
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { trustScore: true },
    });

    if (!user || !user.trustScore) {
      throw new BadRequestException('Trust score not found');
    }

    if (user.trustScore.level !== TrustLevel.MEDIUM && user.trustScore.level !== TrustLevel.HIGH && user.trustScore.level !== TrustLevel.VERIFIED) {
      throw new ForbiddenException('You need at least MEDIUM trust level to post replies');
    }

    // Validate user mentions
    await this.validateUserMentions(dto.content, userId);

    // Validate campaign if provided
    if (dto.campaignId) {
      const campaign = await this.prisma.campaign.findUnique({
        where: { id: dto.campaignId },
        select: { userId: true, status: true },
      });

      if (!campaign) {
        throw new NotFoundException('Campaign not found');
      }

      if (campaign.userId !== userId) {
        throw new ForbiddenException('You can only link your own campaigns');
      }

      // Only allow linking active campaigns
      if (campaign.status !== 'ACTIVE' && campaign.status !== 'PENDING_REVIEW') {
        throw new BadRequestException('Can only link active campaigns');
      }
    }

    const reply = await this.prisma.$transaction(async (tx) => {
      const created = await tx.forumReply.create({
        data: {
          content: dto.content,
          topicId,
          authorId: userId,
          parentReplyId: dto.parentReplyId,
          campaignId: dto.campaignId,
        },
        select: {
          id: true,
          content: true,
          createdAt: true,
          parentReplyId: true,
          campaign: {
            select: { id: true, title: true, status: true, taskType: true },
          },
          author: {
            select: { id: true, username: true, displayName: true, avatarUrl: true },
          },
        },
      });

      await tx.forumTopic.update({
        where: { id: topicId },
        data: { replyCount: { increment: 1 } },
      });

      return created;
    });

    void this.sendMentionNotifications(dto.content, userId, topicId, reply.id);
    this.eventsService.emitBroadcast('reply:new', { topicId, replyId: reply.id });

    return reply;
  }

  async updateReply(id: string, userId: string, dto: UpdateReplyDto) {
    const reply = await this.prisma.forumReply.findUnique({
      where: { id },
      select: { authorId: true, topic: { select: { status: true } } },
    });

    if (!reply) {
      throw new NotFoundException('Reply not found');
    }

    if (reply.authorId !== userId) {
      throw new ForbiddenException('You can only edit your own replies');
    }

    if (reply.topic.status === ForumTopicStatus.LOCKED) {
      throw new ForbiddenException('This topic is locked');
    }

    const updated = await this.prisma.forumReply.update({
      where: { id },
      data: {
        ...dto,
        isEdited: true,
        editedAt: new Date(),
      },
      select: {
        id: true,
        content: true,
        isEdited: true,
        editedAt: true,
        updatedAt: true,
      },
    });

    return updated;
  }

  async deleteReply(id: string, userId: string, userRole: UserRole) {
    const reply = await this.prisma.forumReply.findUnique({
      where: { id },
      select: { authorId: true, topicId: true },
    });

    if (!reply) {
      throw new NotFoundException('Reply not found');
    }

    if (reply.authorId !== userId && userRole !== UserRole.ADMIN && userRole !== UserRole.MODERATOR && userRole !== UserRole.SUPER_ADMIN) {
      throw new ForbiddenException('You can only delete your own replies');
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.forumReply.delete({ where: { id } });
      await tx.forumTopic.update({
        where: { id: reply.topicId },
        data: { replyCount: { decrement: 1 } },
      });
    });

    this.eventsService.emitBroadcast('topic:updated', { topicId: reply.topicId });

    return { success: true };
  }

  // ─── Reactions ────────────────────────────────────────────

  async createReaction(topicId: string | null, replyId: string | null, userId: string, dto: CreateReactionDto) {
    if (!topicId && !replyId) {
      throw new BadRequestException('Either topicId or replyId must be provided');
    }

    if (topicId && replyId) {
      throw new BadRequestException('Cannot react to both topic and reply');
    }

    // Check if reaction already exists
    const existing = await this.prisma.forumReaction.findFirst({
      where: {
        userId,
        ...(topicId && { topicId }),
        ...(replyId && { replyId }),
      },
    });

    if (existing) {
      // Update existing reaction
      const updated = await this.prisma.forumReaction.update({
        where: { id: existing.id },
        data: { type: dto.type },
        select: { id: true, type: true },
      });
      return updated;
    }

    // Create new reaction
    const reaction = await this.prisma.forumReaction.create({
      data: {
        type: dto.type,
        userId,
        ...(topicId && { topicId }),
        ...(replyId && { replyId }),
      },
      select: { id: true, type: true },
    });

    return reaction;
  }

  async deleteReaction(id: string, userId: string) {
    const reaction = await this.prisma.forumReaction.findUnique({
      where: { id },
      select: { userId: true },
    });

    if (!reaction) {
      throw new NotFoundException('Reaction not found');
    }

    if (reaction.userId !== userId) {
      throw new ForbiddenException('You can only delete your own reactions');
    }

    await this.prisma.forumReaction.delete({
      where: { id },
    });

    return { success: true };
  }

  // ─── Admin Actions ─────────────────────────────────────────

  async lockTopic(id: string, adminId: string) {
    const topic = await this.prisma.forumTopic.findUnique({ where: { id } });
    if (!topic) throw new NotFoundException('Topic not found');

    const updated = await this.prisma.forumTopic.update({
      where: { id },
      data: {
        status: ForumTopicStatus.LOCKED,
        lockedAt: new Date(),
        lockedBy: adminId,
      },
    });

    await this.prisma.auditLog.create({
      data: {
        userId: adminId,
        action: 'forum.topic_locked',
        entityType: 'ForumTopic',
        entityId: id,
        metadata: { previousStatus: topic.status },
      },
    });

    this.eventsService.emitBroadcast('topic:updated', { topicId: id, status: ForumTopicStatus.LOCKED });

    return updated;
  }

  async unlockTopic(id: string, adminId: string) {
    const topic = await this.prisma.forumTopic.findUnique({ where: { id } });
    if (!topic) throw new NotFoundException('Topic not found');

    if (topic.status !== ForumTopicStatus.LOCKED) {
      throw new BadRequestException('Topic is not locked');
    }

    // Restore to PINNED if it was pinned before locking, otherwise OPEN
    const restoreStatus = topic.isPinned ? ForumTopicStatus.PINNED : ForumTopicStatus.OPEN;

    const updated = await this.prisma.forumTopic.update({
      where: { id },
      data: { status: restoreStatus, lockedAt: null, lockedBy: null },
    });

    await this.prisma.auditLog.create({
      data: {
        userId: adminId,
        action: 'forum.topic_unlocked',
        entityType: 'ForumTopic',
        entityId: id,
        metadata: { restoredStatus: restoreStatus },
      },
    });

    this.eventsService.emitBroadcast('topic:updated', { topicId: id, status: restoreStatus });

    return updated;
  }

  async pinTopic(id: string, adminId: string) {
    const topic = await this.prisma.forumTopic.findUnique({
      where: { id },
    });

    if (!topic) {
      throw new NotFoundException('Topic not found');
    }

    const updated = await this.prisma.forumTopic.update({
      where: { id },
      data: {
        isPinned: !topic.isPinned,
        status: topic.isPinned ? ForumTopicStatus.OPEN : ForumTopicStatus.PINNED,
      },
    });

    await this.prisma.auditLog.create({
      data: {
        userId: adminId,
        action: topic.isPinned ? 'forum.topic_unpinned' : 'forum.topic_pinned',
        entityType: 'ForumTopic',
        entityId: id,
        metadata: { wasPinned: topic.isPinned },
      },
    });

    this.eventsService.emitBroadcast('topic:updated', { topicId: id, isPinned: !topic.isPinned });

    return updated;
  }

  async hideTopic(id: string, adminId: string) {
    const topic = await this.prisma.forumTopic.findUnique({
      where: { id },
    });

    if (!topic) {
      throw new NotFoundException('Topic not found');
    }

    const updated = await this.prisma.forumTopic.update({
      where: { id },
      data: {
        status: ForumTopicStatus.HIDDEN,
      },
    });

    await this.prisma.auditLog.create({
      data: {
        userId: adminId,
        action: 'forum.topic_hidden',
        entityType: 'ForumTopic',
        entityId: id,
        metadata: { previousStatus: topic.status },
      },
    });

    this.eventsService.emitBroadcast('topic:updated', { topicId: id, status: ForumTopicStatus.HIDDEN });

    return updated;
  }

  async unhideTopic(id: string, adminId: string) {
    const topic = await this.prisma.forumTopic.findUnique({
      where: { id },
    });

    if (!topic) {
      throw new NotFoundException('Topic not found');
    }

    const updated = await this.prisma.forumTopic.update({
      where: { id },
      data: {
        status: ForumTopicStatus.OPEN,
      },
    });

    await this.prisma.auditLog.create({
      data: {
        userId: adminId,
        action: 'forum.topic_unhidden',
        entityType: 'ForumTopic',
        entityId: id,
        metadata: { previousStatus: topic.status },
      },
    });

    this.eventsService.emitBroadcast('topic:updated', { topicId: id, status: ForumTopicStatus.OPEN });

    return updated;
  }

  async adminDeleteTopic(id: string, adminId: string) {
    const topic = await this.prisma.forumTopic.findUnique({
      where: { id },
    });

    if (!topic) {
      throw new NotFoundException('Topic not found');
    }

    await this.prisma.forumTopic.delete({
      where: { id },
    });

    await this.prisma.auditLog.create({
      data: {
        userId: adminId,
        action: 'forum.topic_deleted',
        entityType: 'ForumTopic',
        entityId: id,
        metadata: { status: topic.status },
      },
    });

    this.eventsService.emitBroadcast('topic:deleted', { topicId: id });

    return { success: true };
  }

  async adminDeleteReply(id: string, adminId: string) {
    const reply = await this.prisma.forumReply.findUnique({
      where: { id },
      select: { topicId: true },
    });

    if (!reply) throw new NotFoundException('Reply not found');

    await this.prisma.$transaction(async (tx) => {
      await tx.forumReply.delete({ where: { id } });
      await tx.forumTopic.update({
        where: { id: reply.topicId },
        data: { replyCount: { decrement: 1 } },
      });
    });

    await this.prisma.auditLog.create({
      data: {
        userId: adminId,
        action: 'forum.reply_deleted',
        entityType: 'ForumReply',
        entityId: id,
      },
    });

    this.eventsService.emitBroadcast('topic:updated', { topicId: reply.topicId });

    return { success: true };
  }

  // ─── Reaction Listing ──────────────────────────────────────

  async getTopicReactions(topicId: string) {
    const topic = await this.prisma.forumTopic.findUnique({
      where: { id: topicId },
      select: { id: true },
    });
    if (!topic) throw new NotFoundException('Topic not found');

    return this.prisma.forumReaction.findMany({
      where: { topicId },
      select: {
        id: true,
        type: true,
        createdAt: true,
        user: { select: { id: true, username: true, avatarUrl: true } },
      },
      orderBy: { createdAt: 'asc' },
    });
  }

  async getReplyReactions(replyId: string) {
    const reply = await this.prisma.forumReply.findUnique({
      where: { id: replyId },
      select: { id: true },
    });
    if (!reply) throw new NotFoundException('Reply not found');

    return this.prisma.forumReaction.findMany({
      where: { replyId },
      select: {
        id: true,
        type: true,
        createdAt: true,
        user: { select: { id: true, username: true, avatarUrl: true } },
      },
      orderBy: { createdAt: 'asc' },
    });
  }
}
