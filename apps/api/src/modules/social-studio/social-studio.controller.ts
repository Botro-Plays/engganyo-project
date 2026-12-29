import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';

import { ConfigService } from '@nestjs/config';

import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { JwtPayload } from '../auth/interfaces/jwt-payload.interface';

import { SocialStudioService } from './social-studio.service';
import {
  AddMemberDto,
  AnalyticsQueryDto,
  ConnectAccountDto,
  CreatePostDto,
  CreateWorkspaceDto,
  ListPostsQueryDto,
  UpdateAccountDto,
  UpdateMemberDto,
  UpdatePostDto,
  UpdateWorkspaceDto,
} from './dto/social-studio.dto';

function isAdmin(user: JwtPayload) {
  return user.role === UserRole.ADMIN || user.role === UserRole.SUPER_ADMIN;
}

@ApiTags('admin-social')
@Controller({ path: 'social' })
@UseGuards(JwtAuthGuard)
@ApiBearerAuth('access-token')
export class SocialStudioController {
  constructor(private readonly service: SocialStudioService) {}

  // ─── Workspaces ──────────────────────────────────────────

  @Get('workspaces')
  @ApiOperation({ summary: 'List social workspaces' })
  listWorkspaces(@CurrentUser() user: JwtPayload) {
    return this.service.listWorkspaces(user.sub, isAdmin(user));
  }

  @Post('workspaces')
  @ApiOperation({ summary: 'Create a workspace' })
  createWorkspace(@CurrentUser() user: JwtPayload, @Body() dto: CreateWorkspaceDto) {
    return this.service.createWorkspace(user.sub, dto);
  }

  @Patch('workspaces/:id')
  @ApiOperation({ summary: 'Rename or recolor a workspace' })
  updateWorkspace(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: UpdateWorkspaceDto,
  ) {
    return this.service.updateWorkspace(user.sub, isAdmin(user), id, dto);
  }

  @Delete('workspaces/:id')
  @ApiOperation({ summary: 'Delete a workspace' })
  deleteWorkspace(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.service.deleteWorkspace(user.sub, isAdmin(user), id);
  }

  // ─── Members ─────────────────────────────────────────────

  @Get('workspaces/:id/members')
  @ApiOperation({ summary: 'List workspace members' })
  listMembers(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.service.listMembers(user.sub, isAdmin(user), id);
  }

  @Post('workspaces/:id/members')
  @ApiOperation({ summary: 'Add or update a member' })
  addMember(@CurrentUser() user: JwtPayload, @Param('id') id: string, @Body() dto: AddMemberDto) {
    return this.service.addMember(user.sub, isAdmin(user), id, dto.identifier, dto.role);
  }

  @Patch('workspaces/:id/members/:memberId')
  @ApiOperation({ summary: 'Change a member role' })
  updateMember(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Param('memberId') memberId: string,
    @Body() dto: UpdateMemberDto,
  ) {
    return this.service.updateMember(user.sub, isAdmin(user), id, memberId, dto.role);
  }

  @Delete('workspaces/:id/members/:memberId')
  @ApiOperation({ summary: 'Remove a member' })
  removeMember(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Param('memberId') memberId: string,
  ) {
    return this.service.removeMember(user.sub, isAdmin(user), id, memberId);
  }

  @Get('oauth/capabilities')
  @ApiOperation({ summary: 'Per-platform connect capabilities (OAuth configured, manual, subtypes)' })
  oauthCapabilities(@Query('workspace') workspace?: string) {
    return this.service.oauthCapabilities(workspace);
  }

  @Put('workspaces/:id/apps/:platform')
  @ApiOperation({ summary: 'Save a bring-your-own OAuth app for this workspace' })
  upsertAppKey(
    @Param('id') id: string,
    @Param('platform') platform: string,
    @Body() body: { clientId: string; clientSecret: string },
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.upsertAppKey(
      user.sub, isAdmin(user), id,
      platform.toUpperCase() as any,
      body.clientId, body.clientSecret,
    );
  }

  @Delete('workspaces/:id/apps/:platform')
  @ApiOperation({ summary: 'Remove the workspace OAuth app override for a platform' })
  removeAppKey(
    @Param('id') id: string,
    @Param('platform') platform: string,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.removeAppKey(user.sub, isAdmin(user), id, platform.toUpperCase() as any);
  }

  @Get('workspaces/:id/oauth/:platform/:accountType')
  @ApiOperation({ summary: 'Build the provider OAuth URL for a platform account type' })
  oauthStart(
    @Param('id') id: string,
    @Param('platform') platform: string,
    @Param('accountType') accountType: string,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.oauthStart(
      user.sub, isAdmin(user), id,
      platform.toUpperCase() as any, accountType,
    );
  }

  // ─── Accounts ────────────────────────────────────────────

  @Get('workspaces/:id/telegram/session')
  @ApiOperation({ summary: 'Whether the caller has a Telegram identity linked via the bot' })
  telegramSession(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.service.telegramSession(user.sub, isAdmin(user), id);
  }

  @Post('workspaces/:id/telegram/session')
  @ApiOperation({ summary: 'Mint a Telegram login deep link (bot binds the verified identity)' })
  telegramSessionStart(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.service.telegramSessionStart(user.sub, isAdmin(user), id);
  }

  @Get('workspaces/:id/telegram/chats')
  @ApiOperation({ summary: 'Start listing groups/channels the caller admins and the bot is in' })
  telegramChats(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.service.telegramChats(user.sub, isAdmin(user), id);
  }

  @Get('workspaces/:id/telegram/chats/:commandId')
  @ApiOperation({ summary: 'Poll a chat-listing command result' })
  telegramChatsResult(@CurrentUser() user: JwtPayload, @Param('id') id: string, @Param('commandId') commandId: string) {
    return this.service.telegramChatsResult(user.sub, isAdmin(user), id, commandId);
  }

  @Get('workspaces/:id/accounts')
  @ApiOperation({ summary: 'List connected accounts' })
  listAccounts(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.service.listAccounts(user.sub, isAdmin(user), id);
  }

  @Post('workspaces/:id/accounts')
  @ApiOperation({ summary: 'Connect an account' })
  connectAccount(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: ConnectAccountDto,
  ) {
    return this.service.connectAccount(user.sub, isAdmin(user), id, dto);
  }

  @Patch('accounts/:id')
  @ApiOperation({ summary: 'Update an account' })
  updateAccount(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: UpdateAccountDto,
  ) {
    return this.service.updateAccount(user.sub, isAdmin(user), id, dto);
  }

  @Delete('accounts/:id')
  @ApiOperation({ summary: 'Disconnect an account' })
  removeAccount(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.service.removeAccount(user.sub, isAdmin(user), id);
  }

  // ─── Posts ───────────────────────────────────────────────

  @Get('workspaces/:id/posts')
  @ApiOperation({ summary: 'List posts (filterable by status and range)' })
  listPosts(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Query() query: ListPostsQueryDto,
  ) {
    return this.service.listPosts(user.sub, isAdmin(user), id, query);
  }

  @Post('workspaces/:id/posts')
  @ApiOperation({ summary: 'Create a post targeted at accounts' })
  createPost(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: CreatePostDto,
  ) {
    return this.service.createPost(user.sub, isAdmin(user), id, dto);
  }

  @Patch('posts/:id')
  @ApiOperation({ summary: 'Edit a post' })
  updatePost(@CurrentUser() user: JwtPayload, @Param('id') id: string, @Body() dto: UpdatePostDto) {
    return this.service.updatePost(user.sub, isAdmin(user), id, dto);
  }

  @Post('posts/:id/publish')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Publish a post now' })
  publishPostNow(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.service.publishPostNow(user.sub, isAdmin(user), id);
  }

  @Post('posts/:id/unschedule')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Move a scheduled post back to drafts' })
  unschedulePost(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.service.unschedulePost(user.sub, isAdmin(user), id);
  }

  @Delete('posts/:id')
  @ApiOperation({ summary: 'Delete a post' })
  deletePost(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.service.deletePost(user.sub, isAdmin(user), id);
  }

  // ─── Analytics ───────────────────────────────────────────

  @Get('workspaces/:id/analytics')
  @ApiOperation({ summary: 'Workspace analytics summary' })
  analytics(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Query() query: AnalyticsQueryDto,
  ) {
    return this.service.analytics(user.sub, isAdmin(user), id, query.days ?? 30);
  }
}

@ApiTags('social')
@Controller({ path: 'social/oauth', version: '1' })
export class SocialOAuthCallbackController {
  constructor(
    private readonly service: SocialStudioService,
    private readonly config: ConfigService,
  ) {}

  @Get('callback')
  @ApiOperation({ summary: 'OAuth provider callback (state-verified, no session)' })
  async oauthCallback(@Query() query: { code?: string; state?: string; error?: string }, @Res() res: any) {
    const webBase = (this.config.get<string>('app.frontendUrl') ?? 'http://localhost:3000').replace(/\/$/, '');
    try {
      const result = await this.service.oauthCallback(query);
      res.redirect(`${webBase}/socials?connected=${result.platform}&count=${result.connected}`);
    } catch (err: any) {
      const msg = encodeURIComponent(err?.message ?? 'Connect failed');
      res.redirect(`${webBase}/socials?oauth_error=${msg}`);
    }
  }
}
