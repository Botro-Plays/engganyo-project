import { Module } from '@nestjs/common';
import { ChatService } from './chat.service';
import { ChatController } from './chat.controller';
import { SupportInboxService } from './support-inbox.service';
import { ConfigModule } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { EmailModule } from '../email/email.module';

@Module({
  imports: [ConfigModule, JwtModule.register({}), EmailModule],
  controllers: [ChatController],
  providers: [ChatService, SupportInboxService],
  exports: [ChatService],
})
export class ChatModule {}
