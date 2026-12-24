import { Body, Controller, HttpCode, HttpStatus, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';

import { Public } from '../../common/decorators/public.decorator';
import { UnsubscribeService } from './unsubscribe.service';

@ApiTags('email')
@Controller('email')
export class EmailPublicController {
  constructor(private readonly unsubscribeService: UnsubscribeService) {}

  /** Serves both the web page (token in body) and mail clients doing RFC 8058
   *  one-click unsubscribe (token in the URL, form body ignored). */
  @Public()
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post('unsubscribe')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Unsubscribe from promotional email using a signed link token' })
  async unsubscribe(@Query('token') queryToken?: string, @Body() body?: { token?: string }) {
    await this.unsubscribeService.unsubscribe(queryToken ?? body?.token);
    return { unsubscribed: true };
  }
}
