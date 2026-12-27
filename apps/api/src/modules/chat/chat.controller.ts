import {
  Controller,
  Post,
  Get,
  Patch,
  Delete,
  Body,
  Param,
  UseGuards,
  HttpCode,
  HttpStatus,
  Req,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { JwtService } from '@nestjs/jwt';
import type { Request } from 'express';

import { ChatService } from './chat.service';
import { ChatMessageDto, ChatResponseDto } from './dto/chat.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { UserRateLimit } from '../../common/guards/user-rate-limit.guard';
import { Public } from '../../common/decorators/public.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { JwtPayload } from '../auth/interfaces/jwt-payload.interface';
import { ConfigService } from '@nestjs/config';

@ApiTags('chat')
@Controller({ path: 'chat' })
export class ChatController {
  constructor(
    private readonly chatService: ChatService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
  ) {}

  @Post()
  @Public()
  @UserRateLimit({ limit: 20, ttl: 60, scope: 'chat' })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Send a message to the AI chat support' })
  async sendMessage(
    @Body() dto: ChatMessageDto,
    @CurrentUser() user: JwtPayload | null,
    @Req() req: Request,
  ): Promise<ChatResponseDto> {
    // Try to extract user from JWT token even with @Public()
    let userId = user?.sub || null;
    if (!userId) {
      userId = this.extractUserIdFromToken(req);
    }
    
    const ipAddress = this.getClientIp(req);
    return this.chatService.sendMessage(userId, ipAddress, dto);
  }

  @Post('request-human')
  @Public()
  @UserRateLimit({ limit: 10, ttl: 60, scope: 'chat' })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Escalate the conversation to a human agent' })
  async requestHuman(
    @Body() dto: { conversationId: string },
    @CurrentUser() user: JwtPayload | null,
    @Req() req: Request,
  ): Promise<ChatResponseDto> {
    let userId = user?.sub || null;
    if (!userId) {
      userId = this.extractUserIdFromToken(req);
    }
    const ipAddress = this.getClientIp(req);
    return this.chatService.requestHuman(dto.conversationId, userId, ipAddress);
  }

  private getClientIp(req: Request): string {
    return req.ip || req.socket.remoteAddress || req.connection.remoteAddress || 'unknown';
  }

  private extractUserIdFromToken(req: Request): string | null {
    try {
      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith('Bearer ')) {
        return null;
      }
      const token = authHeader.substring(7);
      const payload = this.jwtService.verify<JwtPayload>(token, {
        secret: this.configService.get<string>('jwt.accessSecret'),
      });
      return payload.sub;
    } catch {
      return null;
    }
  }

  // Admin endpoints
  @Get('admin/list')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('ADMIN', 'MODERATOR', 'SUPER_ADMIN')
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'List all conversations (admin only)' })
  async listChats(@CurrentUser() user: JwtPayload) {
    const conversations = await this.chatService.listConversations(user.sub);
    return conversations;
  }

  @Get('admin/:id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('ADMIN', 'MODERATOR', 'SUPER_ADMIN')
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Get conversation details (admin only)' })
  async getConversation(@Param('id') id: string, @CurrentUser() user: JwtPayload) {
    return this.chatService.getConversation(id, user.sub);
  }

  @Post('admin/:id/send')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('ADMIN', 'MODERATOR', 'SUPER_ADMIN')
  @ApiBearerAuth('access-token')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Send message as admin (admin only)' })
  async sendAdminMessage(
    @Param('id') id: string,
    @Body() dto: { message: string },
    @CurrentUser() user: JwtPayload,
  ) {
    return this.chatService.sendAdminMessage(id, user.sub, dto.message);
  }

  @Patch('admin/:id/transfer')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('ADMIN', 'MODERATOR', 'SUPER_ADMIN')
  @ApiBearerAuth('access-token')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Transfer conversation to human (admin only)' })
  async transferToHuman(@Param('id') id: string, @CurrentUser() user: JwtPayload) {
    return this.chatService.transferToHuman(id, user.sub);
  }

  @Patch('admin/:id/close')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('ADMIN', 'MODERATOR', 'SUPER_ADMIN')
  @ApiBearerAuth('access-token')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Close conversation (admin only)' })
  async closeConversation(@Param('id') id: string, @CurrentUser() user: JwtPayload) {
    return this.chatService.updateConversationStatus(id, 'CLOSED', user.sub);
  }

  @Patch('admin/:id/reopen')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('ADMIN', 'MODERATOR', 'SUPER_ADMIN')
  @ApiBearerAuth('access-token')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Reopen conversation (admin only)' })
  async reopenConversation(@Param('id') id: string, @CurrentUser() user: JwtPayload) {
    return this.chatService.updateConversationStatus(id, 'AI_HANDLING', user.sub);
  }

  @Delete('admin/all')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('ADMIN', 'SUPER_ADMIN')
  @ApiBearerAuth('access-token')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Delete all conversations (admin only)' })
  async deleteAllConversations(@CurrentUser() user: JwtPayload) {
    return this.chatService.deleteAllConversations(user.sub);
  }

  @Delete('admin/:id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('ADMIN', 'MODERATOR', 'SUPER_ADMIN')
  @ApiBearerAuth('access-token')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Delete conversation (admin only)' })
  async deleteConversation(@Param('id') id: string, @CurrentUser() user: JwtPayload) {
    return this.chatService.deleteConversation(id, user.sub);
  }
}
