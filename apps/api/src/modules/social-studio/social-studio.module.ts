import { Module } from '@nestjs/common';

import { TelegramModule } from '../telegram/telegram.module';
import { SocialOAuthCallbackController, SocialStudioController } from './social-studio.controller';
import { SocialStudioService } from './social-studio.service';
import { SocialStudioScheduler } from './social-studio.scheduler';

@Module({
  imports: [TelegramModule],
  controllers: [SocialStudioController, SocialOAuthCallbackController],
  providers: [SocialStudioService, SocialStudioScheduler],
})
export class SocialStudioModule {}
