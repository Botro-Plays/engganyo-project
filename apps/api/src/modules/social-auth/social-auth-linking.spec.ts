import { TaskType } from '@prisma/client';
import { SocialPlatform } from '@prisma/client';
import { SocialAuthService } from './social-auth.service';

// With platform-API verification removed, the claim gate is a saved profile
// handle (manual link, no OAuth) for every platform-backed task type. The
// gate key is getPlatformForTaskType: non-null means a saved handle is
// required before assigning.
describe('SocialAuthService.getPlatformForTaskType', () => {
  it.each([
    [TaskType.YOUTUBE_SUBSCRIBE, SocialPlatform.YOUTUBE],
    [TaskType.YOUTUBE_LIKE, SocialPlatform.YOUTUBE],
    [TaskType.YOUTUBE_COMMENT, SocialPlatform.YOUTUBE],
    [TaskType.YOUTUBE_WATCH, SocialPlatform.YOUTUBE],
    [TaskType.TIKTOK_FOLLOW, SocialPlatform.TIKTOK],
    [TaskType.INSTAGRAM_FOLLOW, SocialPlatform.INSTAGRAM],
    [TaskType.TWITTER_FOLLOW, SocialPlatform.TWITTER],
    [TaskType.TWITTER_RETWEET, SocialPlatform.TWITTER],
    [TaskType.FACEBOOK_PAGE_LIKE, SocialPlatform.FACEBOOK],
    [TaskType.FACEBOOK_SHARE, SocialPlatform.FACEBOOK],
    [TaskType.TWITCH_FOLLOW, SocialPlatform.TWITCH],
    [TaskType.SPOTIFY_FOLLOW, SocialPlatform.SPOTIFY],
    [TaskType.TRUSTPILOT_REVIEW, SocialPlatform.TRUSTPILOT],
    [TaskType.GOOGLE_REVIEW, SocialPlatform.GOOGLE],
  ])('maps %s to %s (saved handle required)', (taskType, platform) => {
    expect(SocialAuthService.getPlatformForTaskType(taskType)).toBe(platform);
  });

  it.each([
    TaskType.TELEGRAM_JOIN_CHANNEL,
    TaskType.TELEGRAM_JOIN_GROUP,
    TaskType.DISCORD_JOIN_SERVER,
    TaskType.WHATSAPP_JOIN_GROUP,
    TaskType.WHATSAPP_JOIN_COMMUNITY,
    TaskType.WHATSAPP_JOIN_CHANNEL,
    TaskType.WEBSITE_VISIT,
    TaskType.CUSTOM_LINK,
  ])('has no platform handle for %s (no saved handle needed)', (taskType) => {
    expect(SocialAuthService.getPlatformForTaskType(taskType)).toBeNull();
  });
});
