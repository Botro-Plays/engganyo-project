import {
  Controller, Get, Post, Body, Param, UseGuards, HttpCode, HttpStatus,
} from '@nestjs/common';
import { ApiTags, ApiOperation } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';

import { TelegramBotService } from './telegram-bot.service';
import { TelegramAdminService } from './telegram-admin.service';
import { TelegramDirectoryService } from './telegram-directory.service';
import { TelegramAttachmentService } from './telegram-attachment.service';
import { DirectoryFinishDto, DirectorySyncDto } from './telegram-directory.dto';
import {
  BotIngestDto, BotApplyDto, BotAckDto, BotFailDto, BotRecoverDto, BotSocialLoginDto,
} from './telegram.dto';
import {
  TelegramAdminClaimDto, TelegramAdminCompleteDto, TelegramAdminFailDto,
} from './telegram-admin.dto';
import { TelegramFeatureGuard, TelegramBotKeyGuard } from './telegram.guards';

// The bot channel is authenticated by a service key and polls continuously (admin commands every few
// seconds, directory sweeps, update inbox), so it must not share the per-IP request budget.
@SkipThrottle()
@ApiTags('Telegram Bot Channel')
@Controller('telegram/bot')
@UseGuards(TelegramFeatureGuard, TelegramBotKeyGuard)
export class TelegramBotController {
  constructor(
    private readonly botService: TelegramBotService,
    private readonly adminService: TelegramAdminService,
    private readonly directoryService: TelegramDirectoryService,
    private readonly attachmentService: TelegramAttachmentService,
  ) {}

  @Post('updates')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Enqueue + atomically claim an update with a fresh claim token' })
  ingest(@Body() body: BotIngestDto) {
    return this.botService.ingest(body);
  }

  @Post('commands')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Apply a claimed update idempotently, bound to its stored input' })
  applyCommand(@Body() body: BotApplyDto) {
    return this.botService.applyCommand(body);
  }

  @Post('updates/recover')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Claim reclaimable inbox rows for autonomous recovery' })
  recover(@Body() body: BotRecoverDto) {
    return this.botService.recover(body);
  }

  @Post('updates/complete')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Mark a claimed update processed (claim-token fenced)' })
  complete(@Body() body: BotAckDto) {
    return this.botService.complete(body);
  }

  @Post('updates/fail')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Release a claim so the update is reclaimable (claim-token fenced)' })
  fail(@Body() body: BotFailDto) {
    return this.botService.fail(body);
  }

  @Get('inbox/health')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Inbox status counts and recent DEAD rows' })
  inboxHealth() {
    return this.botService.inboxHealth();
  }

  @Post('social-login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Bind a Social Studio login code to the Telegram identity that opened it' })
  socialLogin(@Body() body: BotSocialLoginDto) {
    return this.botService.socialLogin(body);
  }

  @Post('admin-commands/claim')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Claim pending website-originated Telegram bot admin commands' })
  claimAdminCommands(@Body() body: TelegramAdminClaimDto) {
    return this.adminService.claimCommands(body.workerId, body.limit);
  }

  @Post('admin-commands/recover')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Recover expired website-originated admin command claims' })
  recoverAdminCommands(@Body() body: TelegramAdminClaimDto) {
    return this.adminService.recoverCommands(body.workerId, body.limit);
  }

  @Post('admin-commands/complete')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Complete a claimed Telegram bot admin command with sanitized results' })
  completeAdminCommand(@Body() body: TelegramAdminCompleteDto) {
    return this.adminService.completeCommand(body.commandId, body.claimToken, body.result);
  }

  @Post('admin-commands/fail')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Fail a claimed Telegram bot admin command for retry or dead-lettering' })
  failAdminCommand(@Body() body: TelegramAdminFailDto) {
    return this.adminService.failCommand(body.commandId, body.claimToken, body.error);
  }

  @Post('directory/sync')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Upsert one batch of the live bot audience directory' })
  syncDirectory(@Body() body: DirectorySyncDto) {
    return this.directoryService.sync(body);
  }

  @Post('directory/finish')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Finish a directory sweep and drop rows the bot no longer has' })
  finishDirectory(@Body() body: DirectoryFinishDto) {
    return this.directoryService.finish(body);
  }

  @Get('attachments/:id')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Download an admin-uploaded announcement attachment for upload to Telegram' })
  getAttachment(@Param('id') id: string) {
    return this.attachmentService.getForBot(id);
  }
}
