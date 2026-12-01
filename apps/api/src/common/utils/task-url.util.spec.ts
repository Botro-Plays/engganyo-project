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

  it('rejects a malformed URL for restricted types', () => {
    expect(() =>
      assertTargetUrlMatchesTaskType('TIKTOK_FOLLOW', 'not a url'),
    ).toThrow(BadRequestException);
  });
});
