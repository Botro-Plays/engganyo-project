import { Module } from '@nestjs/common';

import { TelegramController, TelegramBotController } from './telegram.controller';
import { TelegramService } from './telegram.service';
import { TelegramBotService } from './telegram-bot.service';
import { TelegramAdminService } from './telegram-admin.service';
import { TelegramDirectoryService } from './telegram-directory.service';
import { TelegramAttachmentService } from './telegram-attachment.service';
import { TelegramFeatureGuard, TelegramBotKeyGuard } from './telegram.guards';

@Module({
  controllers: [TelegramController, TelegramBotController],
  providers: [TelegramService, TelegramBotService, TelegramAdminService, TelegramDirectoryService, TelegramAttachmentService, TelegramFeatureGuard, TelegramBotKeyGuard],
  exports: [TelegramService, TelegramBotService, TelegramAdminService, TelegramDirectoryService, TelegramAttachmentService],
})
export class TelegramModule {}
