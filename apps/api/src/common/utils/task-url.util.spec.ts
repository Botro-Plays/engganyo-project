import { BadRequestException } from '@nestjs/common';
import { assertTargetUrlMatchesTaskType, resolveTaskTypeForUrl } from './task-url.util';

describe('assertTargetUrlMatchesTaskType', () => {
  it('accepts a matching platform URL', () => {
    expect(() =>
      assertTargetUrlMatchesTaskType('TIKTOK_FOLLOW', 'https://www.tiktok.com/@user'),
    ).not.toThrow();
  });

  it('accepts subdomain variants of the platform host', () => {
    expect(() =>
      assertTargetUrlMatchesTaskType('TIKTOK_FOLLOW', 'https://m.tiktok.com/v/123'),
    ).not.toThrow();
    expect(() =>
      assertTargetUrlMatchesTaskType('TWITTER_RETWEET', 'https://x.com/post/1'),
    ).not.toThrow();
    expect(() =>
      assertTargetUrlMatchesTaskType('INSTAGRAM_LIKE', 'https://instagram.com/p/abc'),
    ).not.toThrow();
  });

  it('rejects a URL on a different platform', () => {
    expect(() =>
      assertTargetUrlMatchesTaskType('TIKTOK_FOLLOW', 'https://youtube.com/@x'),
    ).toThrow(BadRequestException);
    expect(() =>
      assertTargetUrlMatchesTaskType('YOUTUBE_SUBSCRIBE', 'https://tiktok.com/@x'),
    ).toThrow(BadRequestException);
  });

  it('rejects lookalike hosts that merely contain the domain', () => {
    expect(() =>
      assertTargetUrlMatchesTaskType('TIKTOK_FOLLOW', 'https://tiktok.com.evil.com/@x'),
    ).toThrow(BadRequestException);
    expect(() =>
      assertTargetUrlMatchesTaskType('TIKTOK_FOLLOW', 'https://nottiktok.com/@x'),
    ).toThrow(BadRequestException);
  });

  it('accepts any URL for WEBSITE_VISIT', () => {
    expect(() =>
      assertTargetUrlMatchesTaskType('WEBSITE_VISIT', 'https://example.com/page'),
    ).not.toThrow();
    expect(() =>
      assertTargetUrlMatchesTaskType('WEBSITE_VISIT', 'https://anything.example.org'),
    ).not.toThrow();
  });

  it('accepts WhatsApp group/community invite links', () => {
    for (const t of ['WHATSAPP_JOIN_GROUP', 'WHATSAPP_JOIN_COMMUNITY']) {
      expect(() =>
        assertTargetUrlMatchesTaskType(t, 'https://chat.whatsapp.com/AbCdEfGhIjKlMnOpQrStUv'),
      ).not.toThrow();
    }
  });

  it('accepts WhatsApp channel links', () => {
    expect(() =>
      assertTargetUrlMatchesTaskType('WHATSAPP_JOIN_CHANNEL', 'https://www.whatsapp.com/channel/0029VaAbCdEfGhIjKlMnOp'),
    ).not.toThrow();
  });

  it('rejects wa.me and bare hosts for WhatsApp join types', () => {
    // wa.me is click-to-chat, not a join link
    expect(() =>
      assertTargetUrlMatchesTaskType('WHATSAPP_JOIN_GROUP', 'https://wa.me/15551234567'),
    ).toThrow(BadRequestException);
    expect(() =>
      assertTargetUrlMatchesTaskType('WHATSAPP_JOIN_CHANNEL', 'https://wa.me/15551234567'),
    ).toThrow(BadRequestException);
    // invite link with no code
    expect(() =>
      assertTargetUrlMatchesTaskType('WHATSAPP_JOIN_GROUP', 'https://chat.whatsapp.com/'),
    ).toThrow(BadRequestException);
    // group invite is not a channel link
    expect(() =>
      assertTargetUrlMatchesTaskType('WHATSAPP_JOIN_CHANNEL', 'https://chat.whatsapp.com/AbCdEf'),
    ).toThrow(BadRequestException);
    expect(() =>
      assertTargetUrlMatchesTaskType('WHATSAPP_JOIN_GROUP', 'https://whatsapp.com/channel/abc'),
    ).toThrow(BadRequestException);
    // lookalike host
    expect(() =>
      assertTargetUrlMatchesTaskType('WHATSAPP_JOIN_GROUP', 'https://chat.whatsapp.com.evil.com/abc'),
    ).toThrow(BadRequestException);
  });

  it('requires a path on Trustpilot review links', () => {
    expect(() =>
      assertTargetUrlMatchesTaskType('TRUSTPILOT_REVIEW', 'https://www.trustpilot.com/review/engganyo.com'),
    ).not.toThrow();
    expect(() =>
      assertTargetUrlMatchesTaskType('TRUSTPILOT_REVIEW', 'https://trustpilot.com'),
    ).toThrow(BadRequestException);
    expect(() =>
      assertTargetUrlMatchesTaskType('TRUSTPILOT_REVIEW', 'https://trustpilot.example.com/review/x.com'),
    ).toThrow(BadRequestException);
  });

  it('rejects a malformed URL for restricted types', () => {
    expect(() =>
      assertTargetUrlMatchesTaskType('TIKTOK_FOLLOW', 'not a url'),
    ).toThrow(BadRequestException);
  });
});

describe('resolveTaskTypeForUrl', () => {
  it('auto-corrects a Telegram bot link picked as Join Channel', () => {
    expect(resolveTaskTypeForUrl(
      'TELEGRAM_JOIN_CHANNEL', 'https://t.me/FarsPremiumBot?start=fp_9ebf3154a716c15faa',
    )).toBe('TELEGRAM_START_BOT');
    expect(resolveTaskTypeForUrl(
      'TELEGRAM_JOIN_GROUP', 'https://t.me/some_bot',
    )).toBe('TELEGRAM_START_BOT');
  });

  it('accepts a bot link for Start Bot and rejects channel/invite links', () => {
    expect(resolveTaskTypeForUrl('TELEGRAM_START_BOT', 'https://t.me/FarsPremiumBot?start=abc'))
      .toBe('TELEGRAM_START_BOT');
    expect(() => resolveTaskTypeForUrl('TELEGRAM_START_BOT', 'https://t.me/mychannel'))
      .toThrow(BadRequestException);
    expect(() => resolveTaskTypeForUrl('TELEGRAM_START_BOT', 'https://t.me/+AbCdEfGh'))
      .toThrow(BadRequestException);
    expect(() => resolveTaskTypeForUrl('TELEGRAM_START_BOT', 'https://t.me/joinchat/AbCdEf'))
      .toThrow(BadRequestException);
  });

  it('keeps channel and group joins valid for non-bot Telegram links', () => {
    expect(resolveTaskTypeForUrl('TELEGRAM_JOIN_CHANNEL', 'https://t.me/mychannel'))
      .toBe('TELEGRAM_JOIN_CHANNEL');
    expect(resolveTaskTypeForUrl('TELEGRAM_JOIN_GROUP', 'https://t.me/+AbCdEfGh'))
      .toBe('TELEGRAM_JOIN_GROUP');
    expect(resolveTaskTypeForUrl('TELEGRAM_JOIN_GROUP', 'https://t.me/joinchat/AbCdEf'))
      .toBe('TELEGRAM_JOIN_GROUP');
  });

  it('auto-corrects a channel link picked as a YouTube video task', () => {
    expect(resolveTaskTypeForUrl('YOUTUBE_WATCH', 'https://youtube.com/@creator'))
      .toBe('YOUTUBE_SUBSCRIBE');
    expect(resolveTaskTypeForUrl('YOUTUBE_LIKE', 'https://youtube.com/channel/UCabc'))
      .toBe('YOUTUBE_SUBSCRIBE');
  });

  it('rejects a video link for YouTube Subscribe (ambiguous intent)', () => {
    expect(() => resolveTaskTypeForUrl('YOUTUBE_SUBSCRIBE', 'https://youtube.com/watch?v=abc'))
      .toThrow(BadRequestException);
    expect(() => resolveTaskTypeForUrl('YOUTUBE_SUBSCRIBE', 'https://youtu.be/abc123'))
      .toThrow(BadRequestException);
    expect(resolveTaskTypeForUrl('YOUTUBE_WATCH', 'https://youtu.be/abc123'))
      .toBe('YOUTUBE_WATCH');
  });

  it('auto-corrects a profile link picked as an Instagram post task', () => {
    expect(resolveTaskTypeForUrl('INSTAGRAM_LIKE', 'https://instagram.com/someuser'))
      .toBe('INSTAGRAM_FOLLOW');
    expect(() => resolveTaskTypeForUrl('INSTAGRAM_FOLLOW', 'https://instagram.com/p/abc'))
      .toThrow(BadRequestException);
    expect(resolveTaskTypeForUrl('INSTAGRAM_LIKE', 'https://instagram.com/reel/abc'))
      .toBe('INSTAGRAM_LIKE');
  });

  it('auto-corrects a profile link picked as a TikTok video task', () => {
    expect(resolveTaskTypeForUrl('TIKTOK_LIKE', 'https://tiktok.com/@someuser'))
      .toBe('TIKTOK_FOLLOW');
    expect(() => resolveTaskTypeForUrl('TIKTOK_FOLLOW', 'https://tiktok.com/@u/video/123'))
      .toThrow(BadRequestException);
  });

  it('auto-corrects a profile link picked as an X tweet task', () => {
    expect(resolveTaskTypeForUrl('TWITTER_RETWEET', 'https://x.com/someuser'))
      .toBe('TWITTER_FOLLOW');
    expect(() => resolveTaskTypeForUrl('TWITTER_FOLLOW', 'https://x.com/u/status/123'))
      .toThrow(BadRequestException);
  });

  it('handles Facebook group links both ways', () => {
    expect(resolveTaskTypeForUrl('FACEBOOK_POST_LIKE', 'https://facebook.com/groups/mygroup'))
      .toBe('FACEBOOK_GROUP_JOIN');
    expect(() => resolveTaskTypeForUrl('FACEBOOK_GROUP_JOIN', 'https://facebook.com/somepage'))
      .toThrow(BadRequestException);
  });

  it('requires a real invite for Discord join', () => {
    expect(resolveTaskTypeForUrl('DISCORD_JOIN_SERVER', 'https://discord.gg/abc123'))
      .toBe('DISCORD_JOIN_SERVER');
    expect(resolveTaskTypeForUrl('DISCORD_JOIN_SERVER', 'https://discord.com/invite/abc123'))
      .toBe('DISCORD_JOIN_SERVER');
    expect(() => resolveTaskTypeForUrl('DISCORD_JOIN_SERVER', 'https://discord.com/channels/123/456'))
      .toThrow(BadRequestException);
  });

  it('auto-corrects Spotify artist/media mixups', () => {
    expect(resolveTaskTypeForUrl('SPOTIFY_FOLLOW', 'https://open.spotify.com/track/abc'))
      .toBe('SPOTIFY_STREAM');
    expect(resolveTaskTypeForUrl('SPOTIFY_STREAM', 'https://open.spotify.com/artist/abc'))
      .toBe('SPOTIFY_FOLLOW');
  });

  it('still rejects cross-platform URLs before kind checks run', () => {
    expect(() => resolveTaskTypeForUrl('TELEGRAM_START_BOT', 'https://youtube.com/@x'))
      .toThrow(BadRequestException);
  });
});
