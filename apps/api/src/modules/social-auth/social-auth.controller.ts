import {
  Controller, Get, Post, Delete, Param, Body, UseGuards, HttpCode, HttpStatus,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { SocialPlatform } from '@prisma/client';

import { SocialAuthService } from './social-auth.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { JwtPayload } from '../auth/interfaces/jwt-payload.interface';

@ApiTags('Social Auth')
@Controller('social-auth')
export class SocialAuthController {
  constructor(private readonly socialAuthService: SocialAuthService) {}

  @Get('accounts')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'List current user connected social accounts' })
  getConnectedAccounts(@CurrentUser() user: JwtPayload) {
    return this.socialAuthService.getConnectedAccounts(user.sub);
  }

  @Post('manual-link')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Save a social profile link or @handle/username (all platforms, no OAuth)' })
  manualLink(
    @CurrentUser() user: JwtPayload,
    @Body() body: { platform: string; input: string },
  ) {
    const p = body.platform.toUpperCase() as SocialPlatform;
    return this.socialAuthService.manualLink(user.sub, p, body.input);
  }

  @Delete(':platform')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Disconnect a social account' })
  disconnect(
    @CurrentUser() user: JwtPayload,
    @Param('platform') platform: string,
  ) {
    const p = platform.toUpperCase() as SocialPlatform;
    return this.socialAuthService.disconnect(user.sub, p);
  }
}
