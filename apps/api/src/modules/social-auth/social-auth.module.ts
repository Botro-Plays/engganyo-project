import { Module } from '@nestjs/common';

import { DatabaseModule } from '../../database/database.module';
import { SocialAuthService } from './social-auth.service';
import { SocialAuthController } from './social-auth.controller';
import { CryptoUtil } from '../../common/utils/crypto.util';

@Module({
  imports: [DatabaseModule],
  controllers: [SocialAuthController],
  providers: [SocialAuthService, CryptoUtil],
  exports: [SocialAuthService],
})
export class SocialAuthModule {}
