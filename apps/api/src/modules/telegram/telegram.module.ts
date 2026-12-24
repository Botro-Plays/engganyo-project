import { Module } from '@nestjs/common';

import { TelegramBotController } from './telegram.controller';
import { TelegramBotService } from './telegram-bot.service';
import { TelegramAdminService } from './telegram-admin.service';
import { TelegramDirectoryService } from './telegram-directory.service';
import { TelegramAttachmentService } from './telegram-attachment.service';
import { TelegramFeatureGuard, TelegramBotKeyGuard } from './telegram.guards';

@Module({
  controllers: [TelegramBotController],
  providers: [TelegramBotService, TelegramAdminService, TelegramDirectoryService, TelegramAttachmentService, TelegramFeatureGuard, TelegramBotKeyGuard],
  exports: [TelegramBotService, TelegramAdminService, TelegramDirectoryService, TelegramAttachmentService],
})
export class TelegramModule {}
