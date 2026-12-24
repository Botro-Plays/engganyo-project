import { Module } from '@nestjs/common';

import { DatabaseModule } from '../../database/database.module';
import { SocialAuthService } from './social-auth.service';
import { CryptoUtil } from '../../common/utils/crypto.util';

@Module({
  imports: [DatabaseModule],
  providers: [SocialAuthService, CryptoUtil],
  exports: [SocialAuthService],
})
export class SocialAuthModule {}
