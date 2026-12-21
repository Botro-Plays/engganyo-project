import { BadRequestException } from '@nestjs/common';
import { assertTargetUrlMatchesTaskType } from './task-url.util';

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
