import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { BullModule } from '@nestjs/bull';
import { ThrottlerModule, ThrottlerGuard } from '@nestjs/throttler';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { ScheduleModule } from '@nestjs/schedule';

import appConfig from './config/app.config';
import databaseConfig from './config/database.config';
import jwtConfig from './config/jwt.config';
import redisConfig from './config/redis.config';
import emailConfig from './config/email.config';

import { DatabaseModule } from './database/database.module';
import { AuthModule } from './modules/auth/auth.module';
import { UsersModule } from './modules/users/users.module';
import { WalletModule } from './modules/wallet/wallet.module';
import { PayMongoModule } from './modules/paymongo/paymongo.module';
import { PayPalModule } from './modules/paypal/paypal.module';
import { CampaignsModule } from './modules/campaigns/campaigns.module';
import { TasksModule } from './modules/tasks/tasks.module';
import { ChallengesModule } from './modules/challenges/challenges.module';
import { RoomsModule } from './modules/rooms/rooms.module';
import { FriendsModule } from './modules/friends/friends.module';
import { GamificationModule } from './modules/gamification/gamification.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { AntiAbuseModule } from './modules/anti-abuse/anti-abuse.module';
import { ReferralsModule } from './modules/referrals/referrals.module';
import { AdminModule } from './modules/admin/admin.module';
import { AnalyticsModule } from './modules/analytics/analytics.module';
import { HealthModule } from './modules/health/health.module';
import { SocialAuthModule } from './modules/social-auth/social-auth.module';
import { EmailModule } from './modules/email/email.module';
import { UploadsModule } from './modules/uploads/uploads.module';
import { ChatModule } from './modules/chat/chat.module';
import { ChannelsModule } from './modules/channels/channels.module';
import { ForumModule } from './modules/forum/forum.module';
import { SearchModule } from './modules/search/search.module';
import { EventsModule } from './modules/events/events.module';
import { StoreModule } from './modules/store/store.module';
import { MarketplaceModule } from './modules/marketplace/marketplace.module';
import { BlogModule } from './modules/blog/blog.module';
import { TelegramModule } from './modules/telegram/telegram.module';
import { SocialStudioModule } from './modules/social-studio/social-studio.module';

@Module({
  imports: [
    // ─── Configuration ──────────────────────────────────────
    ConfigModule.forRoot({
      isGlobal: true,
      load: [appConfig, databaseConfig, jwtConfig, redisConfig, emailConfig],
      envFilePath: ['.env.local', '.env'],
      cache: true,
    }),

    // ─── Rate Limiting ──────────────────────────────────────
    ThrottlerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        throttlers: [
          {
            ttl: config.get<number>('app.throttle.ttl', 60) * 1000,
            limit: config.get<number>('app.throttle.limit', 100),
          },
        ],
      }),
    }),

    // ─── Event System ───────────────────────────────────────
    EventEmitterModule.forRoot({
      wildcard: false,
      delimiter: '.',
      newListener: false,
      removeListener: false,
      maxListeners: 20,
      verboseMemoryLeak: true,
      ignoreErrors: false,
    }),

    // ─── Task Scheduler ─────────────────────────────────────
    ScheduleModule.forRoot(),

    // ─── Job Queues (BullMQ via Redis) ──────────────────────
    BullModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        redis: {
          host: config.get<string>('redis.host', 'redis'),
          port: config.get<number>('redis.port', 6379),
          password: config.get<string>('redis.password') || undefined,
        },
      }),
    }),

    // ─── Database ───────────────────────────────────────────
    DatabaseModule,

    // ─── Feature Modules ────────────────────────────────────
    AuthModule,
    UsersModule,
    WalletModule,
    PayMongoModule,
    PayPalModule,
    CampaignsModule,
    TasksModule,
    ChallengesModule,
    RoomsModule,
    FriendsModule,
    GamificationModule,
    NotificationsModule,
    AntiAbuseModule,
    ReferralsModule,
    AdminModule,
    AnalyticsModule,
    HealthModule,
    SocialAuthModule,
    EmailModule,
    UploadsModule,
    ChatModule,
    ChannelsModule,
    ForumModule,
    SearchModule,
    EventsModule,
    StoreModule,
    MarketplaceModule,
    BlogModule,
    TelegramModule,
    SocialStudioModule,
  ],
  providers: [
    // A08: ThrottlerModule was configured but no guard was registered, so
    // @Throttle/@SkipThrottle were dead metadata. Register it globally - the
    // configured default (app.throttle.*, 100/60s) applies to every route and
    // per-route @Throttle overrides now enforce. Health already @SkipThrottle.
    {
      provide: APP_GUARD,
      useClass: ThrottlerGuard,
    },
  ],
})
export class AppModule {}
