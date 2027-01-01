import {
  Controller, Get, Post, Patch, Delete, Body, Param, Query,
  UseGuards, UseInterceptors, UploadedFile, HttpCode, HttpStatus,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { Prisma, UserRole, RoomStatus } from '@prisma/client';
import { InjectQueue } from '@nestjs/bull';
import { SkipThrottle } from '@nestjs/throttler';
import { Queue } from 'bullmq';

import { AdminService } from './admin.service';
import { ListUsersDto } from './dto/list-users.dto';
import { UpdateUserStatusDto } from './dto/update-user-status.dto';
import { ReviewCampaignDto } from './dto/review-campaign.dto';
import { ResolveReportDto } from './dto/resolve-report.dto';
import { GrantCreditsDto } from './dto/grant-credits.dto';
import { AdjustTrustDto } from './dto/adjust-trust.dto';
import { ChangeUserRoleDto } from './dto/change-user-role.dto';
import { CreatePlatformTaskDto } from './dto/create-platform-task.dto';
import { UpdatePlatformTaskDto } from './dto/update-platform-task.dto';
import { UpdateUserCampaignDto } from './dto/update-user-campaign.dto';
import { UpdateUserDetailsDto } from './dto/update-user-details.dto';
import { SendAnnouncementDto } from './dto/send-announcement.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { AdminTwoFactorGuard } from '../../common/guards/admin-two-factor.guard';
import { AdminPinGuard } from '../../common/guards/admin-pin.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { JwtPayload } from '../auth/interfaces/jwt-payload.interface';
import { SmtpSettingsService } from '../email/smtp-settings.service';
import { EmailService } from '../email/email.service';
import { CampaignInviteService } from '../email/campaign-invite.service';
import { SendCampaignInviteDto } from './dto/send-campaign-invite.dto';
import { SmtpSettingsDto } from '../email/smtp-settings.dto';
import { RoomsService } from '../rooms/rooms.service';
import { ResolveRoomDisputeDto } from '../rooms/dto/rooms.dto';
import { TelegramAdminService } from '../telegram/telegram-admin.service';
import { TelegramAdminCommandRequestDto, TelegramAdminCommandsQueryDto } from '../telegram/telegram-admin.dto';
import { TelegramDirectoryService } from '../telegram/telegram-directory.service';
import { DirectoryQueryDto } from '../telegram/telegram-directory.dto';
import {
  MAX_ATTACHMENT_BYTES,
  TelegramAttachmentService,
} from '../telegram/telegram-attachment.service';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';

@ApiTags('admin')
@Controller({ path: 'admin' })
@UseGuards(JwtAuthGuard, RolesGuard, AdminTwoFactorGuard, AdminPinGuard)
@Roles(UserRole.ADMIN, UserRole.MODERATOR, UserRole.SUPER_ADMIN)
@ApiBearerAuth('access-token')
export class AdminController {
  constructor(
    private readonly adminService: AdminService,
    private readonly roomsService: RoomsService,
    private readonly smtp: SmtpSettingsService,
    private readonly telegramAdminService: TelegramAdminService,
    private readonly telegramDirectoryService: TelegramDirectoryService,
    private readonly telegramAttachmentService: TelegramAttachmentService,
    private readonly emailService: EmailService,
    private readonly campaignInviteService: CampaignInviteService,
    @InjectQueue('email') private readonly emailQueue: Queue,
    @InjectQueue('analytics') private readonly analyticsQueue: Queue,
    @InjectQueue('trust-score') private readonly trustScoreQueue: Queue,
  ) {}

  // ─── Overview ─────────────────────────────────────────────

  @Get('stats')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Platform overview stats' })
  getStats() {
    return this.adminService.getOverviewStats();
  }

  // ─── Telegram Bot Admin Bridge ───────────────────────────

  @Post('telegram-bot/commands')
  @SkipThrottle()
  @HttpCode(HttpStatus.OK)
  @Roles(UserRole.SUPER_ADMIN)
  @ApiOperation({ summary: 'Create an audited Telegram bot admin command - SUPER_ADMIN only' })
  createTelegramBotCommand(
    @CurrentUser() admin: JwtPayload,
    @Body() dto: TelegramAdminCommandRequestDto,
  ) {
    return this.telegramAdminService.createCommand(admin.sub, dto);
  }

  @Get('telegram-bot/commands')
  @SkipThrottle()
  @HttpCode(HttpStatus.OK)
  @Roles(UserRole.SUPER_ADMIN)
  @ApiOperation({ summary: 'List Telegram bot admin commands created by this admin' })
  listTelegramBotCommands(
    @CurrentUser() admin: JwtPayload,
    @Query() query: TelegramAdminCommandsQueryDto,
  ) {
    return this.telegramAdminService.listCommands(admin.sub, query);
  }

  @Get('telegram-bot/commands/:id')
  @SkipThrottle()
  @HttpCode(HttpStatus.OK)
  @Roles(UserRole.SUPER_ADMIN)
  @ApiOperation({ summary: 'Read one Telegram bot admin command and its sanitized result' })
  getTelegramBotCommand(@CurrentUser() admin: JwtPayload, @Param('id') id: string) {
    return this.telegramAdminService.getCommand(admin.sub, id);
  }

  @Post('telegram-bot/attachments')
  @SkipThrottle()
  @HttpCode(HttpStatus.OK)
  @Roles(UserRole.SUPER_ADMIN)
  @UseInterceptors(
    FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: MAX_ATTACHMENT_BYTES } }),
  )
  @ApiOperation({ summary: 'Upload a file (up to 20 MB) to attach to a Telegram announcement' })
  uploadTelegramAttachment(
    @CurrentUser() admin: JwtPayload,
    @UploadedFile() file: Express.Multer.File | undefined,
  ) {
    return this.telegramAttachmentService.create(admin.sub, file);
  }

  @Get('telegram-bot/directory/summary')
  @SkipThrottle()
  @HttpCode(HttpStatus.OK)
  @Roles(UserRole.SUPER_ADMIN)
  @ApiOperation({ summary: 'Live bot directory: bots with user, group, and channel counts' })
  telegramDirectorySummary() {
    return this.telegramDirectoryService.summary();
  }

  @Get('telegram-bot/directory/users')
  @SkipThrottle()
  @HttpCode(HttpStatus.OK)
  @Roles(UserRole.SUPER_ADMIN)
  @ApiOperation({ summary: 'Live bot users table (search, sort, filter by bot, paginate)' })
  telegramDirectoryUsers(@Query() query: DirectoryQueryDto) {
    return this.telegramDirectoryService.listUsers(query);
  }

  @Get('telegram-bot/directory/users/keys')
  @SkipThrottle()
  @HttpCode(HttpStatus.OK)
  @Roles(UserRole.SUPER_ADMIN)
  @ApiOperation({ summary: 'Every user key matching the current filter, for select all' })
  telegramDirectoryUserKeys(@Query() query: DirectoryQueryDto) {
    return this.telegramDirectoryService.userKeys(query);
  }

  @Get('telegram-bot/directory/chats')
  @SkipThrottle()
  @HttpCode(HttpStatus.OK)
  @Roles(UserRole.SUPER_ADMIN)
  @ApiOperation({ summary: 'Live bot groups and channels table (search, sort, filter by bot)' })
  telegramDirectoryChats(@Query() query: DirectoryQueryDto) {
    return this.telegramDirectoryService.listChats(query);
  }

  @Get('telegram-bot/directory/all')
  @SkipThrottle()
  @HttpCode(HttpStatus.OK)
  @Roles(UserRole.SUPER_ADMIN)
  @ApiOperation({ summary: 'Unified directory table: bots, groups, channels and people in one sorted feed' })
  telegramDirectoryAll(@Query() query: DirectoryQueryDto) {
    return this.telegramDirectoryService.listAll(query);
  }

  @Get('telegram-bot/directory/groups/ids')
  @SkipThrottle()
  @HttpCode(HttpStatus.OK)
  @Roles(UserRole.SUPER_ADMIN)
  @ApiOperation({ summary: 'Every active group id matching the current filter, for select all' })
  telegramDirectoryGroupIds(@Query() query: DirectoryQueryDto) {
    return this.telegramDirectoryService.groupIds(query);
  }

  @Get('telegram-bot/blocklist')
  @SkipThrottle()
  @HttpCode(HttpStatus.OK)
  @Roles(UserRole.SUPER_ADMIN)
  @ApiOperation({ summary: 'Global blocklist mirror, read from the synced platform table' })
  telegramBlocklist() {
    return this.telegramDirectoryService.blocklist();
  }

  @Get('telegram-bot/state')
  @SkipThrottle()
  @HttpCode(HttpStatus.OK)
  @Roles(UserRole.SUPER_ADMIN)
  @ApiOperation({ summary: 'Non-sensitive bot runtime state mirror (reduced mode, whitelist)' })
  telegramBotState() {
    return this.telegramDirectoryService.state();
  }

  @Get('telegram-bot/announcements')
  @SkipThrottle()
  @HttpCode(HttpStatus.OK)
  @Roles(UserRole.SUPER_ADMIN)
  @ApiOperation({ summary: 'Announcement inventory mirror, read from the synced platform table' })
  telegramAnnouncements() {
    return this.telegramDirectoryService.announcements();
  }

  // ─── Users ────────────────────────────────────────────────

  @Get('users')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'List all users (search, filter, paginate)' })
  listUsers(@Query() dto: ListUsersDto) {
    return this.adminService.listUsers(dto);
  }

  @Get('users/:id')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Get a single user with trust + flags' })
  getUser(@Param('id') id: string) {
    return this.adminService.getUser(id);
  }

  @Patch('users/:id/status')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Update user status (ban, suspend, activate)' })
  updateUserStatus(
    @CurrentUser() admin: JwtPayload,
    @Param('id') id: string,
    @Body() dto: UpdateUserStatusDto,
  ) {
    return this.adminService.updateUserStatus(admin.sub, admin.role, id, dto);
  }

  @Patch('users/:id/role')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Change a user\'s role - SUPER_ADMIN only' })
  @Roles(UserRole.SUPER_ADMIN)
  changeUserRole(
    @CurrentUser() admin: JwtPayload,
    @Param('id') id: string,
    @Body() dto: ChangeUserRoleDto,
  ) {
    return this.adminService.changeUserRole(admin.sub, id, dto);
  }

  @Post('users/:id/credits')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Grant or deduct credits manually' })
  grantCredits(
    @CurrentUser() admin: JwtPayload,
    @Param('id') id: string,
    @Body() dto: GrantCreditsDto,
  ) {
    return this.adminService.grantCredits(admin.sub, id, dto);
  }

  @Post('users/:id/trust-score')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Manually add or subtract trust score' })
  adjustTrustScore(
    @CurrentUser() admin: JwtPayload,
    @Param('id') id: string,
    @Body() dto: AdjustTrustDto,
  ) {
    return this.adminService.adjustTrustScore(admin.sub, id, dto);
  }

  @Patch('users/:id/details')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Update user details (email, username, displayName, password) - SUPER_ADMIN only' })
  @Roles(UserRole.SUPER_ADMIN)
  updateUserDetails(
    @Param('id') id: string,
    @Body() dto: UpdateUserDetailsDto,
  ) {
    return this.adminService.updateUserDetails(id, dto);
  }

  @Delete('users/:id/2fa')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Disable all 2FA for a user (admin support action)' })
  disableUserTwoFactor(
    @CurrentUser() admin: JwtPayload,
    @Param('id') id: string,
  ) {
    return this.adminService.disableUserTwoFactor(admin.sub, admin.role, id);
  }

  @Delete('users/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a user and all related data - SUPER_ADMIN only' })
  @Roles(UserRole.SUPER_ADMIN)
  deleteUser(
    @CurrentUser() admin: JwtPayload,
    @Param('id') id: string,
  ) {
    return this.adminService.deleteUser(admin.sub, id);
  }

  // ─── Platform Tasks ──────────────────────────────────────

  @Get('tasks')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'List all active platform tasks created by admins' })
  listPlatformTasks(
    @Query('page') page = 1,
    @Query('limit') limit = 20,
    @Query('search') search?: string,
    @Query('sort') sort?: string,
  ) {
    return this.adminService.listPlatformTasks(Number(page), Number(limit), search, sort);
  }

  @Post('tasks')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create a platform task (goes live immediately as ACTIVE)' })
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  createPlatformTask(
    @CurrentUser() admin: JwtPayload,
    @Body() dto: CreatePlatformTaskDto,
  ) {
    return this.adminService.createPlatformTask(admin.sub, dto);
  }

  @Patch('tasks/:id')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Update a platform task' })
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  updatePlatformTask(
    @CurrentUser() admin: JwtPayload,
    @Param('id') id: string,
    @Body() dto: UpdatePlatformTaskDto,
  ) {
    return this.adminService.updatePlatformTask(admin.sub, id, dto);
  }

  @Delete('tasks/:id')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Cancel a platform task' })
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  cancelPlatformTask(
    @CurrentUser() admin: JwtPayload,
    @Param('id') id: string,
  ) {
    return this.adminService.cancelPlatformTask(admin.sub, id);
  }

  @Delete('campaigns/:id')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Cancel a user campaign with refund (fee retained)' })
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  cancelUserCampaign(
    @CurrentUser() admin: JwtPayload,
    @Param('id') id: string,
    @Body() body: { reason?: string },
  ) {
    return this.adminService.cancelUserCampaign(admin.sub, id, body.reason);
  }

  // ─── Revenue ─────────────────────────────────────────────

  @Get('revenue')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Platform revenue summary by date range' })
  @Roles(UserRole.SUPER_ADMIN)
  getRevenue(
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.adminService.getRevenueSummary(from, to);
  }

  // ─── Proof Submissions ───────────────────────────────────

  @Get('submissions')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'List proof submissions awaiting manual review' })
  listPendingSubmissions(
    @Query('page') page = 1,
    @Query('limit') limit = 20,
    @Query('search') search?: string,
    @Query('sort') sort?: string,
  ) {
    return this.adminService.listPendingSubmissions(Number(page), Number(limit), search, sort);
  }

  @Patch('submissions/:id/review')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Approve or reject a proof submission' })
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  reviewSubmission(
    @CurrentUser() admin: JwtPayload,
    @Param('id') id: string,
    @Body() dto: { action: 'approve' | 'reject'; reason?: string },
  ) {
    return this.adminService.reviewSubmission(admin.sub, id, dto);
  }

  @Post('completions/:id/release')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Release a slot held by a worker who never submitted (support action)' })
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  releaseHeldCompletion(
    @CurrentUser() admin: JwtPayload,
    @Param('id') id: string,
  ) {
    return this.adminService.releaseHeldCompletion(admin.sub, id);
  }

  // ─── Campaigns ────────────────────────────────────────────

  @Get('campaigns/pending')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Campaigns awaiting review' })
  listPendingCampaigns(@Query('page') page = 1, @Query('limit') limit = 20) {
    return this.adminService.listPendingCampaigns(Number(page), Number(limit));
  }

  @Get('campaigns/user')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'List user campaigns (not platform tasks), all statuses' })
  listUserCampaigns(
    @Query('page') page = 1,
    @Query('limit') limit = 20,
    @Query('search') search?: string,
    @Query('sort') sort?: string,
    @Query('status') status?: string,
  ) {
    return this.adminService.listUserCampaigns(Number(page), Number(limit), search, sort, status);
  }

  @Patch('campaigns/:id')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Edit a user campaign (safe fields; financial terms stay locked)' })
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  updateUserCampaign(
    @CurrentUser() admin: JwtPayload,
    @Param('id') id: string,
    @Body() dto: UpdateUserCampaignDto,
  ) {
    return this.adminService.updateUserCampaign(admin.sub, id, dto);
  }

  @Patch('campaigns/:id/review')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Approve or reject a campaign' })
  reviewCampaign(
    @CurrentUser() admin: JwtPayload,
    @Param('id') id: string,
    @Body() dto: ReviewCampaignDto,
  ) {
    return this.adminService.reviewCampaign(admin.sub, id, dto);
  }

  @Post('maintenance/reclassify-task-types')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Sweep campaigns, challenges and room offers; fix task types that disagree with the link (dryRun=true previews)' })
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  reclassifyTaskTypes(
    @CurrentUser() admin: JwtPayload,
    @Body() body: { dryRun?: boolean },
  ) {
    return this.adminService.reclassifyTaskTypes(admin.sub, body?.dryRun === true);
  }

  // ─── Reports ──────────────────────────────────────────────

  @Get('reports')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Reports queue with optional status filter' })
  listOpenReports(
    @Query('page') page = 1,
    @Query('limit') limit = 20,
    @Query('status') status?: string,
    @Query('search') search?: string,
  ) {
    return this.adminService.listReports(Number(page), Number(limit), status, search);
  }

  @Patch('reports/:id')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Resolve or dismiss a report' })
  resolveReport(
    @CurrentUser() admin: JwtPayload,
    @Param('id') id: string,
    @Body() dto: ResolveReportDto,
  ) {
    return this.adminService.resolveReport(admin.sub, id, dto);
  }

  // ─── P2P Rooms moderation ─────────────────────────────────

  @Get('rooms')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'List mutual P2P rooms (optional status filter)' })
  listRooms(
    @Query('page') page = 1,
    @Query('limit') limit = 20,
    @Query('status') status?: string,
  ) {
    return this.roomsService.adminListRooms(
      Number(page), Number(limit),
      status as RoomStatus | undefined,
    );
  }

  @Get('rooms/disputes')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Open room disputes queue' })
  listRoomDisputes(@Query('page') page = 1, @Query('limit') limit = 20) {
    return this.roomsService.adminListDisputes(Number(page), Number(limit));
  }

  @Get('rooms/:id')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Full room monitoring detail: participants, offers, proofs, reports, accounting' })
  getRoom(@Param('id') id: string) {
    return this.roomsService.adminGetRoom(id);
  }

  @Post('rooms/disputes/:id/resolve')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Resolve or dismiss a room dispute (audited)' })
  resolveRoomDispute(
    @CurrentUser() admin: JwtPayload,
    @Param('id') id: string,
    @Body() dto: ResolveRoomDisputeDto,
  ) {
    return this.roomsService.adminResolveDispute(admin.sub, id, dto.resolution, dto.action);
  }

  @Post('rooms/ratings/:id/hide')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Hide an abusive room rating (audited)' })
  hideRoomRating(@CurrentUser() admin: JwtPayload, @Param('id') id: string) {
    return this.roomsService.adminHideRating(admin.sub, id);
  }

  // ─── Notifications ────────────────────────────────────────

  @Get('notifications')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'List all platform notifications (admin view)' })
  listAllNotifications(
    @Query('page') page = 1,
    @Query('limit') limit = 50,
    @Query('type') type?: string,
    @Query('userId') userId?: string,
    @Query('search') search?: string,
  ) {
    return this.adminService.listAllNotifications(Number(page), Number(limit), type, userId, search);
  }

  @Delete('notifications/:id')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Delete a notification (admin)' })
  adminDeleteNotification(
    @CurrentUser() admin: JwtPayload,
    @Param('id') id: string,
  ) {
    return this.adminService.deleteNotification(admin.sub, id);
  }

  @Delete('notifications')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Clear notifications by user (or all if no userId)' })
  adminClearNotifications(@Query('userId') userId?: string) {
    return this.adminService.clearNotifications(userId);
  }

  // ─── Audit log ────────────────────────────────────────────

  @Get('audit-log')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Full audit trail' })
  getAuditLog(
    @Query('page') page = 1,
    @Query('limit') limit = 50,
    @Query('action') action?: string,
    @Query('entityType') entityType?: string,
    @Query('search') search?: string,
  ) {
    return this.adminService.getAuditLog(Number(page), Number(limit), action, entityType, search);
  }

  // ─── Finances ─────────────────────────────────────────────

  @Get('finances/stats')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Deposit finance stats' })
  getFinanceStats() {
    return this.adminService.getFinanceStats();
  }

  @Get('finances/deposits')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'List all deposits (admin view)' })
  listDeposits(
    @Query('page') page = 1,
    @Query('limit') limit = 25,
    @Query('status') status?: string,
    @Query('method') method?: string,
    @Query('userId') userId?: string,
  ) {
    return this.adminService.listDeposits(Number(page), Number(limit), status, method, userId);
  }

  @Get('finances/settlement-summary')
  @ApiOperation({ summary: 'Provider settlement totals (gross/fee/net by method+currency)' })
  getSettlementSummary() {
    return this.adminService.getSettlementSummary();
  }

  @Post('finances/settlement/backfill')
  @ApiOperation({ summary: 'Backfill provider settlement figures from provider records' })
  backfillSettlement(@Query('limit') limit?: string, @Query('cursor') cursor?: string) {
    return this.adminService.backfillSettlement(limit ? parseInt(limit, 10) : 25, cursor);
  }

  @Patch('finances/deposits/:id')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Review a deposit - approve, fail, or refund' })
  reviewDeposit(
    @CurrentUser() admin: JwtPayload,
    @Param('id') id: string,
    @Body() body: { status: 'COMPLETED' | 'FAILED' | 'REFUNDED'; adminNotes?: string; paymentRef?: string },
  ) {
    return this.adminService.reviewDeposit(admin.sub, id, body);
  }

  // ─── Deposit Packages ─────────────────────────────────────

  @Get('finances/packages')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'List all deposit packages' })
  listDepositPackages() {
    return this.adminService.listDepositPackages();
  }

  @Post('finances/packages')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create a deposit package' })
  createDepositPackage(
    @Body() body: { usdAmount: number; bonusCredits?: number; label?: string; isPopular?: boolean; sortOrder?: number },
  ) {
    return this.adminService.createDepositPackage(body);
  }

  @Patch('finances/packages/:id')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Update a deposit package' })
  updateDepositPackage(
    @Param('id') id: string,
    @Body() body: { usdAmount?: number; bonusCredits?: number; label?: string; isPopular?: boolean; isActive?: boolean; sortOrder?: number },
  ) {
    return this.adminService.updateDepositPackage(id, body);
  }

  @Delete('finances/packages/:id')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Delete a deposit package' })
  deleteDepositPackage(@Param('id') id: string) {
    return this.adminService.deleteDepositPackage(id);
  }

  @Post('finances/packages/seed')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Seed default deposit packages (no-op if already exist)' })
  seedDefaultPackages() {
    return this.adminService.seedDefaultPackages();
  }

  // ─── OAuth Config (SUPER_ADMIN only) ─────────────────────

  @Get('oauth-config')
  @Roles(UserRole.SUPER_ADMIN)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'List OAuth platform credentials (SUPER_ADMIN only)' })
  getOAuthConfigs() {
    return this.adminService.getOAuthConfigs();
  }

  @Patch('oauth-config/:platform')
  @Roles(UserRole.SUPER_ADMIN)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Update OAuth credentials for a platform (SUPER_ADMIN only)' })
  updateOAuthConfig(
    @CurrentUser() admin: JwtPayload,
    @Param('platform') platform: string,
    @Body() dto: { clientId?: string; clientSecret?: string; enabled?: boolean },
  ) {
    return this.adminService.updateOAuthConfig(admin.sub, platform, dto);
  }

  // ─── Server Config (SUPER_ADMIN only) ────────────────────────

  @Get('smtp-settings')
  @Roles(UserRole.SUPER_ADMIN)
  getSmtpSettings() {
    return this.smtp.getSettings();
  }

  @Patch('smtp-settings')
  @Roles(UserRole.SUPER_ADMIN)
  updateSmtpSettings(@CurrentUser() admin: JwtPayload, @Body() dto: SmtpSettingsDto) {
    return this.smtp.saveSettings(admin.sub, dto);
  }

  @Post('smtp-settings/test')
  @HttpCode(HttpStatus.OK)
  @Roles(UserRole.SUPER_ADMIN)
  async testSmtpSettings(@CurrentUser() admin: JwtPayload) {
    await this.smtp.sendMail({
      to: admin.email,
      subject: 'Engganyo email delivery test',
      text: 'Your saved Engganyo email settings successfully submitted this test message.',
    });
    return { sent: true };
  }

  @Get('server-config')
  @Roles(UserRole.SUPER_ADMIN)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Get all platform config key-value pairs (SUPER_ADMIN only)' })
  getServerConfig() {
    return this.adminService.getServerConfig();
  }

  @Patch('server-config/:key')
  @Roles(UserRole.SUPER_ADMIN)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Update a platform config value (SUPER_ADMIN only)' })
  updateServerConfig(
    @CurrentUser() admin: JwtPayload,
    @Param('key') key: string,
    @Body() body: { value: Prisma.InputJsonValue },
  ) {
    return this.adminService.updateServerConfig(admin.sub, key, body.value);
  }

  // ─── CSV Export (SUPER_ADMIN only) ───────────────────────────

  @Get('export/:table')
  @Roles(UserRole.SUPER_ADMIN)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Export a table as CSV (SUPER_ADMIN only)' })
  exportCsv(@Param('table') table: string) {
    return this.adminService.exportCsv(table);
  }

  // ─── System Operations (SUPER_ADMIN only) ────────────────────

  @Get('system/stats')
  @Roles(UserRole.SUPER_ADMIN)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Database, upload storage and server stats (SUPER_ADMIN only)' })
  getSystemStats() {
    return this.adminService.getSystemStats();
  }

  @Delete('system/audit-logs')
  @Roles(UserRole.SUPER_ADMIN)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Clear all audit logs (SUPER_ADMIN only)' })
  clearAuditLogs(@CurrentUser() admin: JwtPayload) {
    return this.adminService.clearAuditLogs(admin.sub);
  }

  @Post('system/reset')
  @Roles(UserRole.SUPER_ADMIN)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Reset database - wipes all data except SUPER_ADMIN accounts (SUPER_ADMIN only)' })
  resetDatabase(
    @CurrentUser() admin: JwtPayload,
    @Body() body: { confirmToken: string },
  ) {
    return this.adminService.resetDatabase(admin.sub, body.confirmToken);
  }

  // ─── Email / Communications ───────────────────────────────

  @Get('email/digest-preview')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Preview your own weekly digest data (real stats)' })
  getDigestPreview(@CurrentUser() admin: JwtPayload) {
    return this.adminService.getDigestPreview(admin.sub);
  }

  @Get('email/digest-stats')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Get weekly digest recipient statistics' })
  getDigestStats() {
    return this.adminService.getDigestStats();
  }

  @Post('email/test-digest')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Send a test weekly digest email to yourself using real stats' })
  sendTestDigest(@CurrentUser() admin: JwtPayload) {
    return this.adminService.sendTestDigest(admin.sub);
  }

  @Post('email/trigger-digest')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Manually trigger weekly digest for all opted-in users' })
  triggerDigest(@CurrentUser() admin: JwtPayload) {
    return this.adminService.triggerWeeklyDigest(admin.sub);
  }

  @Get('email/announcement-templates')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Get pre-made announcement email templates' })
  getAnnouncementTemplates() {
    return this.adminService.getAnnouncementTemplates();
  }

  @Post('email/announcement')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Send an announcement email to selected recipients' })
  sendAnnouncement(@CurrentUser() admin: JwtPayload, @Body() dto: SendAnnouncementDto) {
    return this.adminService.sendAnnouncement(admin.sub, dto);
  }

  @Post('email/test-announcement')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Send a test announcement email to yourself' })
  sendTestAnnouncement(@CurrentUser() admin: JwtPayload, @Body() dto: SendAnnouncementDto) {
    return this.adminService.sendTestAnnouncement(admin.sub, dto);
  }

  @Post('email/test-template')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Send a sample of any first-party email template to yourself' })
  sendTestTemplate(@CurrentUser() admin: JwtPayload, @Body() dto: { template: string }) {
    if (dto.template === 'campaign-invite') return this.campaignInviteService.sendTest(admin.sub);
    return this.adminService.sendTestTemplate(admin.sub, dto.template);
  }

  @Get('email/queue-status')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Email queue depth plus recent failures (recipients masked)' })
  getEmailQueueStatus() {
    return this.emailService.getQueueStatus();
  }

  @Post('email/queue-retry-failed')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Re-queue recently failed email jobs' })
  retryFailedEmails() {
    return this.emailService.retryFailed();
  }

  @Post('email/campaign-invite')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Preview (dryRun) or queue the campaign invite to a segment, skipping opt-outs and anyone already sent' })
  sendCampaignInvite(@CurrentUser() admin: JwtPayload, @Body() dto: SendCampaignInviteDto) {
    if (dto.dryRun) return this.campaignInviteService.preview(dto.segment);
    return this.campaignInviteService.send(admin.sub, dto.segment, dto.limit ?? 200);
  }

  // ─── Abuse Flags & Social Graph ───────────────────────────

  @Get('abuse/flags')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'List all abuse flags with filtering' })
  listAbuseFlags(
    @Query('page') page = 1,
    @Query('limit') limit = 25,
    @Query('flagType') flagType?: string,
    @Query('severity') severity?: string,
    @Query('resolved') resolved?: string,
    @Query('userId') userId?: string,
  ) {
    return this.adminService.listAbuseFlags(Number(page), Number(limit), flagType, severity, resolved, userId);
  }

  @Post('abuse/flags/:id/resolve')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Resolve an abuse flag' })
  resolveAbuseFlag(
    @CurrentUser() admin: JwtPayload,
    @Param('id') id: string,
    @Body() body: { resolution: string },
  ) {
    return this.adminService.resolveAbuseFlag(admin.sub, id, body.resolution);
  }

  @Get('abuse/social-graph/:userId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Get social graph for a user (shared IPs, bidirectional farming, flags, trust score)' })
  getSocialGraph(@Param('userId') userId: string) {
    return this.adminService.getSocialGraph(userId);
  }

  // ─── Chat Moderation ─────────────────────────────────────

  @Get('chat-moderation/stats')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Chat moderation dashboard stats' })
  getChatModerationStats() {
    return this.adminService.getChatModerationStats();
  }

  @Get('chat-moderation/messages')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'List chat messages for moderation' })
  listChatMessages(
    @Query('page') page = 1,
    @Query('limit') limit = 50,
    @Query('channelId') channelId?: string,
    @Query('userId') userId?: string,
    @Query('search') search?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.adminService.listChatMessages(
      Number(page),
      Number(limit),
      channelId,
      userId,
      search,
      from ? new Date(from) : undefined,
      to ? new Date(to) : undefined,
    );
  }

  @Delete('chat-moderation/messages/:id')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Admin delete a chat message' })
  adminDeleteChatMessage(
    @CurrentUser() admin: JwtPayload,
    @Param('id') id: string,
    @Body() body: { reason?: string },
  ) {
    return this.adminService.adminDeleteChatMessage(admin.sub, id, body.reason);
  }

  @Post('chat-moderation/users/:userId/mute')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Mute a user from sending chat messages' })
  muteChatUser(
    @CurrentUser() admin: JwtPayload,
    @Param('userId') userId: string,
    @Body() body: { durationMinutes?: number; reason?: string },
  ) {
    return this.adminService.muteChatUser(admin.sub, userId, body.durationMinutes ?? 60, body.reason);
  }

  @Post('chat-moderation/users/:userId/unmute')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Unmute a user from chat' })
  unmuteChatUser(
    @CurrentUser() admin: JwtPayload,
    @Param('userId') userId: string,
  ) {
    return this.adminService.unmuteChatUser(admin.sub, userId);
  }

  @Get('chat-moderation/channels')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'List all channels with member/message counts' })
  listChannelsForModeration() {
    return this.adminService.listChannelsForModeration();
  }

  // ─── Store management ─────────────────────────────────────

  @Get('store/items')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'List all store items (admin view, includes inactive)' })
  listStoreItems(@Query('includeInactive') includeInactive?: string) {
    return this.adminService.listStoreItems(includeInactive !== 'false');
  }

  @Post('store/items')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create a new store item' })
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  createStoreItem(@CurrentUser() admin: JwtPayload, @Body() body: {
    name: string;
    description?: string;
    category: string;
    creditCost: number;
    isLimited?: boolean;
    limitedQty?: number | null;
    isConsumable?: boolean;
    maxOwnedPerUser?: number | null;
    requiredVipTierLevel?: number | null;
    startsAt?: string | null;
    endsAt?: string | null;
    metadata?: Record<string, unknown>;
  }) {
    return this.adminService.createStoreItem(admin.sub, body);
  }

  @Patch('store/items/:id')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Update a store item (price, availability, dates, toggle active)' })
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  updateStoreItem(
    @CurrentUser() admin: JwtPayload,
    @Param('id') id: string,
    @Body() body: {
      name?: string;
      description?: string;
      creditCost?: number;
      isLimited?: boolean;
      limitedQty?: number | null;
      isConsumable?: boolean;
      maxOwnedPerUser?: number | null;
      requiredVipTierLevel?: number | null;
      startsAt?: string | null;
      endsAt?: string | null;
      metadata?: Record<string, unknown>;
      isActive?: boolean;
    },
  ) {
    return this.adminService.updateStoreItem(admin.sub, id, body);
  }

  @Post('store/grant')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Grant a store item directly to a user (no credit cost)' })
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  grantStoreItem(
    @CurrentUser() admin: JwtPayload,
    @Body() body: { userId: string; itemId: string; quantity: number; reason?: string },
  ) {
    return this.adminService.grantStoreItem(admin.sub, body);
  }

  @Get('store/analytics')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Store purchase analytics - totals, per-item breakdown, daily trends' })
  getStoreAnalytics(@Query('days') days?: string) {
    return this.adminService.getStoreAnalytics(days ? Number(days) : 30);
  }

  @Get('queues')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Get BullMQ queue stats' })
  async getQueueStats() {
    const queues = [
      { name: 'email', queue: this.emailQueue },
      { name: 'analytics', queue: this.analyticsQueue },
      { name: 'trust-score', queue: this.trustScoreQueue },
    ];

    const results = await Promise.all(
      queues.map(async ({ name, queue }) => {
        const [waiting, active, completed, failed, delayed] = await Promise.all([
          queue.getWaitingCount(),
          queue.getActiveCount(),
          queue.getCompletedCount(),
          queue.getFailedCount(),
          queue.getDelayedCount(),
        ]);

        const recentFailed = await queue.getFailed(0, 10);
        const recentCompleted = await queue.getCompleted(0, 10);

        return {
          name,
          counts: { waiting, active, completed, failed, delayed },
          recentFailed: recentFailed.map((job) => ({
            id: job.id,
            name: job.name,
            failedReason: job.failedReason,
            attemptsMade: job.attemptsMade,
            timestamp: job.timestamp,
          })),
          recentCompleted: recentCompleted.map((job) => ({
            id: job.id,
            name: job.name,
            attemptsMade: job.attemptsMade,
            finishedOn: job.finishedOn,
            timestamp: job.timestamp,
          })),
        };
      }),
    );

    return results;
  }
}
