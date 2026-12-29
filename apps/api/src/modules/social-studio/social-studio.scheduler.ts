import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';

import { SocialStudioService } from './social-studio.service';

@Injectable()
export class SocialStudioScheduler {
  private readonly logger = new Logger(SocialStudioScheduler.name);

  constructor(private readonly service: SocialStudioService) {}

  @Cron(CronExpression.EVERY_MINUTE)
  async dispatchDuePosts() {
    try {
      await this.service.dispatchDuePosts();
    } catch (e) {
      this.logger.warn(`social studio dispatch failed: ${e instanceof Error ? e.message : e}`);
    }
  }
}
