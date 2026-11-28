import { PrismaClient, UserRole, UserStatus, CampaignStatus, TaskType, NotificationType } from '@prisma/client';
import * as argon2 from 'argon2';
import { seedBlogPosts } from './blog-seed';

const prisma = new PrismaClient();

async function main(): Promise<void> {
  console.log('🌱 Seeding database...');

  // ─── Admin User ──────────────────────────────────────────────
  const adminPassword = await argon2.hash(
    process.env['ADMIN_PASSWORD'] ?? 'Admin@123456',
  );

  const admin = await prisma.user.upsert({
    where: { email: process.env['ADMIN_EMAIL'] ?? 'admin@engganyo.com' },
    update: {},
    create: {
      email: process.env['ADMIN_EMAIL'] ?? 'admin@engganyo.com',
      username: 'admin',
      passwordHash: adminPassword,
      displayName: 'Engganyo Admin',
      role: UserRole.SUPER_ADMIN,
      status: UserStatus.ACTIVE,
      referralCode: 'ADMIN0001',
      profile: {
        create: {
          isPublic: false,
        },
      },
      wallet: {
        create: {
          balance: 0,
        },
      },
      trustScore: {
        create: {
          score: 100,
          level: 'VERIFIED',
        },
      },
    },
  });
  console.log(`✅ Admin user: ${admin.email}`);

  // ─── Welcome notification for admin ──────────────────────────
  const adminWelcome = await prisma.notification.findFirst({
    where: { userId: admin.id, type: NotificationType.WELCOME },
  });
  if (!adminWelcome) {
    await prisma.notification.create({
      data: {
        userId: admin.id,
        type: NotificationType.WELCOME,
        title: 'Welcome to Engganyo!',
        body: 'Thanks for joining. Complete tasks, earn credits, and grow your presence. Check out available campaigns to get started!',
        data: { href: '/dashboard' },
      },
    });
    console.log('✅ Admin welcome notification');
  }

  // ─── Owner / super-admin account ─────────────────────────────
  const botroPassword = await argon2.hash(
    process.env['BOTRO_PASSWORD'] ?? 'Botro@123456',
  );

  const botro = await prisma.user.upsert({
    where: { email: 'aquariusbotro@gmail.com' },
    update: {},
    create: {
      email: 'aquariusbotro@gmail.com',
      username: 'botro',
      passwordHash: botroPassword,
      displayName: 'Botro',
      role: UserRole.SUPER_ADMIN,
      status: UserStatus.ACTIVE,
      referralCode: 'BOTRO0001',
      profile: {
        create: {
          isPublic: true,
        },
      },
      wallet: {
        create: {
          balance: 0,
        },
      },
      trustScore: {
        create: {
          score: 100,
          level: 'VERIFIED',
        },
      },
    },
  });
  console.log(`✅ Owner account (botro) ensured as SUPER_ADMIN`);

  // ─── Co-owner / super-admin account ──────────────────────────
  const jomarPassword = await argon2.hash(
    process.env['JOMAR_PASSWORD'] ?? 'Jomar@123456',
  );

  const jomar = await prisma.user.upsert({
    where: { email: 'jomaralcantara0828@gmail.com' },
    update: { role: UserRole.SUPER_ADMIN },
    create: {
      email: 'jomaralcantara0828@gmail.com',
      username: 'jomstaid',
      passwordHash: jomarPassword,
      displayName: 'Jomar',
      role: UserRole.SUPER_ADMIN,
      status: UserStatus.ACTIVE,
      referralCode: 'JOMSTAID',
      profile: {
        create: {
          isPublic: true,
        },
      },
      wallet: {
        create: {
          balance: 0,
        },
      },
      trustScore: {
        create: {
          score: 100,
          level: 'VERIFIED',
        },
      },
    },
  });
  console.log(`✅ Co-owner account (jomstaid) ensured as SUPER_ADMIN`);

  // ─── Welcome notification for botro ──────────────────────────
  const botroWelcome = await prisma.notification.findFirst({
    where: { userId: botro.id, type: NotificationType.WELCOME },
  });
  if (!botroWelcome) {
    await prisma.notification.create({
      data: {
        userId: botro.id,
        type: NotificationType.WELCOME,
        title: 'Welcome to Engganyo!',
        body: 'Thanks for joining. Complete tasks, earn credits, and grow your presence. Check out available campaigns to get started!',
        data: { href: '/dashboard' },
      },
    });
    console.log('✅ Botro welcome notification');
  }

  // Achievements, daily missions, and VIP tiers are seeded by
  // GamificationService.onModuleInit (DEFAULT_ACHIEVEMENTS / DEFAULT_MISSIONS /
  // DEFAULT_VIP_TIERS in apps/api/src/modules/gamification/gamification.service.ts)
  // at every API boot. Do not duplicate them here - divergent copies caused
  // double-reward rows (overlapping requirements awarding twice).

  // ─── Platform Configs ────────────────────────────────────────
  const configs = [
    {
      key: 'credits.welcome_bonus',
      value: 200,
      description: 'Credits given to new users on registration',
      isPublic: true,
    },
    {
      key: 'credits.daily_login',
      value: 10,
      description: 'Credits for daily login',
      isPublic: true,
    },
    {
      key: 'credits.referral_referrer',
      value: 100,
      description: 'Credits awarded to referrer when referee qualifies',
      isPublic: true,
    },
    {
      key: 'credits.referral_referee',
      value: 50,
      description: 'Credits awarded to new user who used a referral code',
      isPublic: true,
    },
    {
      key: 'tasks.min_credit_per_task',
      value: 10,
      description: 'Minimum credits that can be set per task',
      isPublic: true,
    },
    {
      key: 'tasks.max_credit_per_task',
      value: 500,
      description: 'Maximum credits that can be set per task',
      isPublic: true,
    },
    {
      key: 'tasks.min_slots',
      value: 10,
      description: 'Minimum task slots per campaign',
      isPublic: true,
    },
    {
      key: 'tasks.max_slots',
      value: 10000,
      description: 'Maximum task slots per campaign',
      isPublic: true,
    },
    {
      key: 'trust.min_score_to_complete_tasks',
      value: 0,
      description: 'Minimum trust score to complete tasks',
      isPublic: false,
    },
    {
      key: 'trust.vpn_penalty',
      value: -20,
      description: 'Trust score deduction for VPN detected',
      isPublic: false,
    },
  ];

  for (const config of configs) {
    await prisma.platformConfig.upsert({
      where: { key: config.key },
      update: {},
      create: {
        key: config.key,
        value: config.value,
        description: config.description,
        isPublic: config.isPublic,
      },
    });
  }
  console.log(`✅ Seeded ${configs.length} platform configs`);

  // ─── Sample Platform Campaigns ──────────────────────────────
  // NOTE: rewarded YouTube engagement tasks are disabled for platform-policy
  // compliance - no YOUTUBE_* campaigns may be seeded.
  const sampleCampaigns = [
    {
      title: 'Follow Engganyo on TikTok',
      description: 'Follow our TikTok account for daily creator tips and platform updates.',
      taskType: TaskType.TIKTOK_FOLLOW,
      targetUrl: 'https://tiktok.com/@engganyo',
      totalSlots: 200,
      creditPerTask: 30,
      proofInstructions: 'Screenshot your follower confirmation screen.',
    },
    {
      title: 'Follow Engganyo on Instagram',
      description: 'Follow our Instagram for behind-the-scenes content and updates.',
      taskType: TaskType.INSTAGRAM_FOLLOW,
      targetUrl: 'https://instagram.com/engganyo',
      totalSlots: 150,
      creditPerTask: 30,
      proofInstructions: 'Screenshot your profile showing you are following.',
    },
    {
      title: 'Follow Engganyo on Twitter/X',
      description: 'Follow us on Twitter/X to stay up-to-date with announcements.',
      taskType: TaskType.TWITTER_FOLLOW,
      targetUrl: 'https://twitter.com/engganyo',
      totalSlots: 150,
      creditPerTask: 25,
      proofInstructions: 'Screenshot showing you are following @engganyo.',
    },
    {
      title: 'Retweet our Platform Launch Post',
      description: 'Help spread the word about Engganyo by retweeting our launch post.',
      taskType: TaskType.TWITTER_RETWEET,
      targetUrl: 'https://twitter.com/engganyo/status/example',
      totalSlots: 500,
      creditPerTask: 15,
      proofInstructions: 'Screenshot your retweet confirmation.',
    },
  ];

  for (const campaign of sampleCampaigns) {
    const existing = await prisma.campaign.findFirst({
      where: { title: campaign.title, userId: admin.id },
    });
    if (!existing) {
      await prisma.campaign.create({
        data: {
          userId: admin.id,
          title: campaign.title,
          description: campaign.description,
          taskType: campaign.taskType,
          targetUrl: campaign.targetUrl,
          totalSlots: campaign.totalSlots,
          creditPerTask: campaign.creditPerTask,
          totalCost: campaign.totalSlots * campaign.creditPerTask,
          status: CampaignStatus.ACTIVE,
          requiresProof: true,
          proofInstructions: campaign.proofInstructions,
          targetCountries: [],
          targetLanguages: [],
        },
      });
    }
  }
  console.log(`✅ Seeded ${sampleCampaigns.length} sample platform campaigns`);

  // ─── E2E P2P room players (test envs only) ────────────────────────────
  // Two funded, ordinary accounts used by apps/web/e2e/rooms.spec.ts to drive
  // the real browser creation→join→agreement→proof→completion journey.
  // NODE_ENV=test is set only by the CI e2e job - production seeds must
  // never create known-password funded accounts.
  if (process.env.NODE_ENV === 'test') {
    const e2ePassword = await argon2.hash('E2eRoom@123');
    for (const p of [
      { email: 'e2e-room-a@engganyo.test', username: 'e2e_room_a', displayName: 'E2E Room A' },
      { email: 'e2e-room-b@engganyo.test', username: 'e2e_room_b', displayName: 'E2E Room B' },
    ]) {
      const existing = await prisma.user.findUnique({ where: { email: p.email } });
      if (!existing) {
        await prisma.user.create({
          data: {
            email: p.email,
            username: p.username,
            passwordHash: e2ePassword,
            displayName: p.displayName,
            role: UserRole.USER,
            status: UserStatus.ACTIVE,
            // These accounts exist to drive room/chat e2e specs - automatic
            // tours would overlay the cookie-consent banner and hang them.
            autoToursEnabled: false,
            referralCode: `E2E${p.username.slice(-1).toUpperCase()}0001`,
            creditBalance: 500,
            profile: { create: { isPublic: true } },
            wallet: { create: { balance: 500, lifetimeEarned: 500 } },
          },
        });
        console.log(`✅ E2E room player: ${p.username}`);
      }
    }
  }

  await seedBlogPosts(prisma);

  console.log('✅ Database seeded successfully!');
}

main()
  .catch((e) => {
    console.error('❌ Seed failed:', e);
    process.exit(1);
  })
  .finally(() => {
    void prisma.$disconnect();
  });
