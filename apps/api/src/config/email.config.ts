import { registerAs } from '@nestjs/config';

export default registerAs('email', () => ({
  host: process.env['SMTP_HOST'] ?? 'localhost',
  port: parseInt(process.env['SMTP_PORT'] ?? '587', 10),
  secure: process.env['SMTP_PORT'] === '465',
  user: process.env['SMTP_USER'] ?? '',
  pass: process.env['SMTP_PASS'] ?? '',
  fromName: process.env['SMTP_FROM_NAME'] ?? 'Engganyo',
  fromEmail: process.env['SMTP_FROM_EMAIL'] ?? 'no-reply@engganyo.com',
  // Address users reply to for support. Must be a real mailbox the IMAP
  // poller below reads, otherwise replies are lost.
  supportEmail: process.env['SUPPORT_EMAIL'] ?? '',
  imap: {
    host: process.env['SUPPORT_IMAP_HOST'] ?? '',
    port: parseInt(process.env['SUPPORT_IMAP_PORT'] ?? '993', 10),
    secure: (process.env['SUPPORT_IMAP_SECURE'] ?? 'true') !== 'false',
    user: process.env['SUPPORT_IMAP_USER'] ?? '',
    pass: process.env['SUPPORT_IMAP_PASS'] ?? '',
    mailbox: process.env['SUPPORT_IMAP_MAILBOX'] ?? 'INBOX',
  },
}));
