import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bull';

import { EmailService, EMAIL_QUEUE } from './email.service';
import { EmailProcessor } from './email.processor';
import { WeeklyDigestService } from './weekly-digest.service';
import { SmtpSettingsService } from './smtp-settings.service';
import { UnsubscribeService } from './unsubscribe.service';
import { EmailPublicController } from './email-public.controller';
import { CampaignInviteService } from './campaign-invite.service';
import { CryptoUtil } from '../../common/utils/crypto.util';

@Module({
  imports: [
    BullModule.registerQueue({ name: EMAIL_QUEUE }),
  ],
  controllers: [EmailPublicController],
  providers: [EmailService, EmailProcessor, WeeklyDigestService, SmtpSettingsService, UnsubscribeService, CampaignInviteService, CryptoUtil],
  exports: [EmailService, WeeklyDigestService, SmtpSettingsService, UnsubscribeService, CampaignInviteService],
})
export class EmailModule {}
