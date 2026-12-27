/* Bulletproof email HTML: every layout-critical style is inline, colors are
   solid hex (no rgba - Outlook/old Gmail drop it), icons are text glyphs
   (empty spans get stripped), and an MSO ghost table fixes the width on
   desktop Outlook (Word engine ignores max-width). Corners are hard pixel edges.
   which Outlook desktop ignores (it renders square). Degrades cleanly: worst
   case is flat navy bg + system mono + square bordered panels. */
const BASE_STYLES = `
  body, table, td, a { -webkit-text-size-adjust: 100%; -ms-text-size-adjust: 100%; }
  table, td { mso-table-lspace: 0pt; mso-table-rspace: 0pt; }
  img { -ms-interpolation-mode: bicubic; border: 0; height: auto; line-height: 100%; outline: none; text-decoration: none; }
  body { margin: 0 !important; padding: 0 !important; }
  @media only screen and (max-width:620px) {
    .px-pad { padding-left: 22px !important; padding-right: 22px !important; }
    .px-title { font-size: 22px !important; }
  }
`;

/* Exact tokens from the engganyo.com front page (globals.css), converted to
   solid hex for client support. PX.gridSolid is the computed result of the
   site's rgba(96,140,255,.10) grid line over the #050918 navy. */
const PX = {
  bg: '#050918',
  grid: 'rgba(96, 140, 255, 0.10)',
  gridSolid: '#0E162F',
  panel: '#121C38',
  panel2: '#1B2650',
  border: '#2E4A8C',
  hard: '#0A0E1F',
  text: '#F2F5FF',
  muted: '#C3CDE8',
  dim: '#9CAACF',
  brand: '#1F62F0',
  light: '#8FB0FF',
  gold: '#E8A800',
  cyan: '#3DE0FF',
  ok: '#4ADE80',
  danger: '#FF6B81',
  /* Site faces, loaded from Google Fonts in <head>. Clients that strip web
     fonts (Gmail, Outlook) fall back to Courier New - same mono look. */
  pixel: "'DotGothic16', Menlo, Consolas, 'Roboto Mono', monospace",
  pixelNum: "'VT323', Menlo, Consolas, 'Roboto Mono', monospace",
  mono: "Menlo, Consolas, 'Roboto Mono', monospace",
  sans: "Verdana, Geneva, Arial, sans-serif",
};


/* Small boxed label above the title. Plain text, no glyph, no caps. */
function kicker(text: string, color: string): string {
  return `<table role="presentation" border="0" cellpadding="0" cellspacing="0">
    <tr>
      <td style="background-color:${PX.panel2};border:1px solid ${PX.border};padding:5px 13px;font-family:${PX.pixel};font-size:12px;font-weight:700;color:${color};letter-spacing:0.5px;mso-line-height-rule:exactly;line-height:16px;">${text}</td>
    </tr>
  </table>`;
}

/* Solid button. Padding lives on the anchor inside a nowrap cell so
   the label always stays on one line; gold gets dark ink for contrast. */
function ctaButton(url: string, label: string, color: string): string {
  const text = label.replace(/ /g, '&nbsp;');
  const ink = color === PX.gold ? '#0A1024' : '#FFFFFF';
  return `<table role="presentation" border="0" cellpadding="0" cellspacing="0" align="center" style="margin:0 auto;">
    <tr>
      <td align="center" bgcolor="${color}" nowrap="nowrap" style="background-color:${color};white-space:nowrap;">
        <a href="${url}" target="_blank"
           style="display:block;padding:15px 30px;font-size:15px;font-weight:800;color:${ink};text-decoration:none;font-family:${PX.pixel};letter-spacing:0.5px;white-space:nowrap;mso-line-height-rule:exactly;">${text}</a>
      </td>
    </tr>
  </table>`;
}

/* Fine-print panel. */
function noteBox(html: string): string {
  return `<table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%">
    <tr>
      <td bgcolor="${PX.panel2}" style="background-color:${PX.panel2};border:1px solid ${PX.border};padding:14px 18px;">
        <p style="margin:0;font-size:12px;color:${PX.dim};line-height:1.7;font-weight:600;font-family:${PX.sans};">${html}</p>
      </td>
    </tr>
  </table>`;
}

/* Stat card: bordered panel, pixel label, big number. */
function statCell(label: string, value: string | number, color: string, padSide: 'right' | 'left'): string {
  const card = `<table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%">
    <tr><td bgcolor="${PX.panel2}" style="background-color:${PX.panel2};border:1px solid ${PX.border};padding:16px 18px;">
      <p style="margin:0 0 4px;font-size:12px;font-weight:700;color:${PX.dim};font-family:${PX.pixel};">${label}</p>
      <p style="margin:0;font-size:30px;font-weight:800;color:${color};font-family:${PX.pixelNum};">${value}</p>
    </td></tr>
  </table>`;
  return `<td width="50%" style="padding-${padSide}:7px;">${card}</td>`;
}

function baseLayout(content: string, previewText: string, opts: { unsubscribeUrl?: string } = {}): string {
  return `<!DOCTYPE html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta http-equiv="X-UA-Compatible" content="IE=edge" />
  <meta name="x-apple-disable-message-reformatting" />
  <!-- Stop clients (Gmail/Outlook dark mode) from auto-inverting our colors -->
  <meta name="color-scheme" content="light" />
  <meta name="supported-color-schemes" content="light" />
  <title>Engganyo</title>
  <!-- Site pixel faces: DotGothic16 (display text) + VT323 (numbers). Clients
       that strip web fonts fall back to Courier New. -->
  <link href="https://fonts.googleapis.com/css2?family=DotGothic16&amp;family=VT323&amp;display=swap" rel="stylesheet" />
  <style>:root{color-scheme:light;supported-color-schemes:light}${BASE_STYLES}</style>
  <!--[if mso]>
  <style>table{border-collapse:collapse}.px-pad{}</style>
  <![endif]-->
</head>
<body style="margin:0;padding:0;background-color:${PX.bg};font-weight:600;font-family:${PX.sans};">

  <!-- Preview text (hidden) -->
  <div style="display:none;font-size:1px;color:${PX.bg};line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;">${previewText}&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;</div>

  <!-- Email wrapper: navy backdrop with the site's pixel grid. Gradients are
       stripped by Gmail, so the grid is a real hosted PNG tile - the
       background= attribute covers clients that read HTML attributes, the CSS
       url() covers Gmail/Apple Mail, and color-only clients get flat navy. -->
  <table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%"
         bgcolor="${PX.bg}"
         style="background-color:${PX.bg};background-image:linear-gradient(${PX.grid} 1px, transparent 1px),linear-gradient(90deg, ${PX.grid} 1px, transparent 1px);background-size:28px 28px;">
    <tr>
      <td align="center" bgcolor="${PX.bg}" background="https://engganyo.com/brand/grid-tile.png"
          style="padding:40px 16px;background-color:${PX.bg};background-image:url('https://engganyo.com/brand/grid-tile.png');">

        <!--[if mso]>
        <table role="presentation" border="0" cellpadding="0" cellspacing="0" width="560" align="center"><tr><td>
        <![endif]-->

        <!-- Container -->
        <table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%" align="center" style="width:100%;max-width:560px;margin:0 auto;">

          <!-- Brand header -->
          <tr>
            <td align="center" style="padding-bottom:26px;">
              <a href="https://engganyo.com" target="_blank" style="text-decoration:none;">
                <img src="https://engganyo.com/brand/logo-badge-256.png"
                     alt="Engganyo"
                     width="52"
                     height="52"
                     style="display:block;border:0;height:auto;color:${PX.text};font-family:${PX.mono};font-size:11px;" />
              </a>
              <p style="margin:12px 0 2px;font-size:17px;font-weight:800;color:${PX.text};font-family:${PX.pixel};letter-spacing:1px;">Engganyo</p>
              <p style="margin:0;font-size:12px;color:${PX.light};font-family:${PX.pixel};letter-spacing:0.5px;">Small Taps. Big Crowds.</p>
            </td>
          </tr>

          <!-- Panel card -->
          <tr>
            <td bgcolor="${PX.panel}" style="background-color:${PX.panel};border:1px solid ${PX.border};">
              ${content}
            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td align="center" style="padding-top:28px;">
              <p style="margin:0 0 6px;font-size:12px;color:${PX.dim};line-height:1.6;font-weight:600;font-family:${PX.sans};">
                You received this email because you have an account at
                <a href="https://engganyo.com" style="color:${PX.light};text-decoration:none;font-weight:700;">engganyo.com</a>
              </p>
              ${opts.unsubscribeUrl ? `<p style="margin:0 0 6px;font-size:12px;line-height:1.6;font-weight:600;font-family:${PX.sans};"><a href="${opts.unsubscribeUrl}" style="color:${PX.light};text-decoration:underline;">Unsubscribe from these emails</a></p>` : ''}
              <table role="presentation" border="0" cellpadding="0" cellspacing="0" align="center" style="margin:8px auto 10px;">
                <tr>
                  <td style="padding:0 10px;">
                    <a href="https://engganyo.com/contact" target="_blank" style="text-decoration:none;">
                      <img src="https://engganyo.com/brand/icon-mail.png" width="16" height="16" alt="Contact" style="display:inline-block;vertical-align:-3px;border:0;" />
                      <span style="font-size:12px;font-weight:700;color:${PX.muted};font-family:${PX.pixel};">&nbsp;Contact</span>
                    </a>
                  </td>
                  <td style="padding:0 10px;">
                    <a href="https://t.me/Engganyo" target="_blank" style="text-decoration:none;">
                      <img src="https://engganyo.com/brand/icon-telegram.png" width="16" height="16" alt="Telegram" style="display:inline-block;vertical-align:-3px;border:0;" />
                      <span style="font-size:12px;font-weight:700;color:${PX.muted};font-family:${PX.pixel};">&nbsp;Telegram</span>
                    </a>
                  </td>
                </tr>
              </table>
              <p style="margin:0;font-size:12px;font-weight:700;color:${PX.dim};font-family:${PX.pixel};">
                &copy; ${new Date().getFullYear()} Engganyo
              </p>
            </td>
          </tr>

        </table>

        <!--[if mso]>
        </td></tr></table>
        <![endif]-->

      </td>
    </tr>
  </table>

</body>
</html>`;
}

/* Shared card scaffold: small label, pixel title, intro copy. */
function cardHead(kickerText: string, accent: string, title: string, intro: string): string {
  return `
    <table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%">
      <tr>
        <td class="px-pad" style="padding:36px 36px 0;">
          ${kicker(kickerText, accent)}
          <h1 class="px-title" style="margin:18px 0 10px;font-size:27px;font-weight:700;color:${PX.text};line-height:1.3;font-family:${PX.pixel};">
            ${title}
          </h1>
          ${intro
            ? `<p style="margin:0;font-size:15px;color:${PX.muted};line-height:1.7;font-weight:600;font-family:${PX.sans};">${intro}</p>`
            : ''}
        </td>
      </tr>
    </table>`;
}

function linkFallback(url: string): string {
  return `
      <tr>
        <td class="px-pad" style="padding:0 36px 24px;">
          <table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%">
            <tr>
              <td style="border-top:1px solid ${PX.border};padding-top:22px;">
                <p style="margin:0 0 8px;font-size:12px;font-weight:700;color:${PX.dim};font-family:${PX.sans};">
                  Button not working? Paste this link into your browser:
                </p>
                <p style="margin:0;font-size:12px;word-break:break-all;font-weight:600;font-family:${PX.sans};">
                  <a href="${url}" style="color:${PX.light};text-decoration:none;font-weight:700;">${url}</a>
                </p>
              </td>
            </tr>
          </table>
        </td>
      </tr>`;
}

export function verificationEmailTemplate(verifyUrl: string): string {
  const content = `
    ${cardHead(
      'Action required',
      PX.brand,
      'Verify your email',
      `Welcome to Engganyo. You are one step away from growing your audience.
       Tap the button to verify your email and activate your account.`,
    )}
    <table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%">
      <tr>
        <td class="px-pad" style="padding:20px 36px 20px;">
          ${ctaButton(verifyUrl, 'Verify email', PX.brand)}
        </td>
      </tr>
      ${linkFallback(verifyUrl)}
      <tr>
        <td class="px-pad" style="padding:0 36px 34px;">
          ${noteBox(
            `This link expires in <strong style="color:${PX.muted};">24 hours</strong>. ` +
            `If you didn't create an Engganyo account, you can safely ignore this email.`,
          )}
        </td>
      </tr>
    </table>
  `;

  return baseLayout(content, 'Verify your email to activate your Engganyo account.');
}

export function passwordResetEmailTemplate(resetUrl: string): string {
  const content = `
    ${cardHead(
      'Security',
      PX.gold,
      'Reset your password',
      `We received a request to reset the password for your Engganyo account.
       Tap the button to choose a new password.`,
    )}
    <table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%">
      <tr>
        <td class="px-pad" style="padding:20px 36px 20px;">
          ${ctaButton(resetUrl, 'Reset password', PX.gold)}
        </td>
      </tr>
      ${linkFallback(resetUrl)}
      <tr>
        <td class="px-pad" style="padding:0 36px 34px;">
          ${noteBox(
            `This link expires in <strong style="color:${PX.muted};">1 hour</strong>. ` +
            `If you didn't request a password reset, you can safely ignore this email; ` +
            `your password will not be changed.`,
          )}
        </td>
      </tr>
    </table>
  `;

  return baseLayout(content, 'Reset your Engganyo password. Link expires in 1 hour.');
}

export function weeklyDigestEmailTemplate(data: {
  username: string;
  tasksCompleted: number;
  creditsEarned: number;
  currentBalance: number;
  newCampaigns: number;
  weekStart: string;
  weekEnd: string;
  xpEarned?: number;
  tasksInProgress?: number;
  tasksPending?: number;
  totalTasksCompleted?: number;
  weeklyRank?: number;
  allTimeRank?: number;
  streak?: number;
}): string {
  const { username, tasksCompleted, creditsEarned, currentBalance, newCampaigns, weekStart, weekEnd } = data;
  const xpEarned = data.xpEarned ?? 0;
  const tasksInProgress = data.tasksInProgress ?? 0;
  const tasksPending = data.tasksPending ?? 0;
  const totalTasksCompleted = data.totalTasksCompleted ?? 0;
  const weeklyRank = data.weeklyRank ?? 0;
  const allTimeRank = data.allTimeRank ?? 0;
  const streak = data.streak ?? 0;

  const extraStatsRow1 = (tasksInProgress > 0 || tasksPending > 0 || xpEarned > 0)
    ? `<tr>
      ${statCell('XP earned', xpEarned, PX.cyan, 'right')}
      ${statCell('In progress', tasksInProgress, PX.light, 'left')}
    </tr>
    <tr><td colspan="2" style="height:14px;font-size:14px;line-height:14px;">&nbsp;</td></tr>`
    : '';

  const extraStatsRow2 = (totalTasksCompleted > 0 || weeklyRank > 0 || allTimeRank > 0 || streak > 0)
    ? `<tr>
      ${statCell('Total completed', totalTasksCompleted, PX.light, 'right')}
      ${statCell('Current streak', `${streak}d`, PX.gold, 'left')}
    </tr>
    <tr><td colspan="2" style="height:14px;font-size:14px;line-height:14px;">&nbsp;</td></tr>`
    : '';

  const rankSection = (weeklyRank > 0 || allTimeRank > 0)
    ? `<tr>
      <td class="px-pad" style="padding:0 36px 26px;">
        <table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%">
          <tr>
            <td bgcolor="${PX.panel2}" style="background-color:${PX.panel2};border:1px solid ${PX.border};padding:16px 20px;">
              <p style="margin:0 0 10px;font-size:12px;font-weight:700;color:${PX.muted};font-family:${PX.pixel};">Leaderboard rankings</p>
              <table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%">
                <tr>
                  <td width="50%" style="padding-right:8px;">
                    <p style="margin:0 0 2px;font-size:12px;color:${PX.dim};font-family:${PX.pixel};">Weekly</p>
                    <p style="margin:0;font-size:24px;font-weight:800;color:${PX.ok};font-family:${PX.pixelNum};">#${weeklyRank}</p>
                  </td>
                  <td width="50%" style="padding-left:8px;">
                    <p style="margin:0 0 2px;font-size:12px;color:${PX.dim};font-family:${PX.pixel};">All-time</p>
                    <p style="margin:0;font-size:24px;font-weight:800;color:${PX.light};font-family:${PX.pixelNum};">#${allTimeRank}</p>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
        </table>
      </td>
    </tr>`
    : '';

  const content = `
    ${cardHead(
      'Weekly report',
      PX.ok,
      'Your weekly digest',
      `Hi <strong style="color:${PX.text};">${username}</strong>, here is what happened on Engganyo this week (${weekStart} - ${weekEnd}).`,
    )}
    <table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%">
      <tr>
        <td class="px-pad" style="padding:30px 36px 8px;">
          <!-- Stats grid -->
          <table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%">
            <tr>
              ${statCell('Tasks completed', tasksCompleted, PX.ok, 'right')}
              ${statCell('Credits earned', creditsEarned, PX.light, 'left')}
            </tr>
            <tr><td colspan="2" style="height:14px;font-size:14px;line-height:14px;">&nbsp;</td></tr>
            <tr>
              ${statCell('Current balance', currentBalance, PX.gold, 'right')}
              ${statCell('New campaigns', newCampaigns, PX.cyan, 'left')}
            </tr>
            <tr><td colspan="2" style="height:14px;font-size:14px;line-height:14px;">&nbsp;</td></tr>
            ${extraStatsRow1}
            ${extraStatsRow2}
          </table>
        </td>
      </tr>
      ${rankSection}
      <tr>
        <td class="px-pad" align="center" style="padding:0 36px 34px;">
          ${ctaButton('https://engganyo.com/dashboard', 'Go to dashboard', PX.brand)}
        </td>
      </tr>
    </table>
  `;

  return baseLayout(content, `Your Engganyo weekly digest: ${tasksCompleted} tasks, ${creditsEarned} credits earned.`);
}

export function twoFactorEmailTemplate(code: string): string {
  const codePanel = `<table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%">
    <tr>
      <td bgcolor="${PX.panel2}" align="center" style="background-color:${PX.panel2};border:1px solid ${PX.border};padding:28px 12px;text-align:center;">
        <p style="margin:0 0 10px;font-size:12px;font-weight:700;color:${PX.dim};font-family:${PX.pixel};text-align:center;">Verification code</p>
        <p style="margin:0;padding-left:10px;font-size:44px;font-weight:700;color:${PX.text};letter-spacing:10px;font-family:${PX.pixelNum};mso-line-height-rule:exactly;line-height:44px;text-align:center;">${code}</p>
      </td>
    </tr>
  </table>`;

  const content = `
    ${cardHead(
      'Sign-in',
      PX.cyan,
      'Your sign-in code',
      `Use the code below to finish signing in to Engganyo.
       This code expires in <strong style="color:${PX.text};">10 minutes</strong>.`,
    )}
    <table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%">
      <tr>
        <td class="px-pad" style="padding:30px 36px 26px;">
          ${codePanel}
        </td>
      </tr>
      <tr>
        <td class="px-pad" style="padding:0 36px 34px;">
          ${noteBox(
            `If you didn't try to sign in to Engganyo, please ignore this email; ` +
            `your account remains secure.`,
          )}
        </td>
      </tr>
    </table>
  `;

  return baseLayout(content, `Your Engganyo sign-in code: ${code}. Expires in 10 minutes.`);
}

/* ─── Campaign invite ─────────────────────────────────────────────────────
   Promotional look, personal structure. Gmail's Promotions classifier weighs
   marketing signals - claim-heavy headlines, dozens of links, blast-style
   copy - so this keeps the designed mini-form (all 14 platforms as a visual
   chip grid, the link field, one CTA) but the chips are NOT links, the copy
   reads like a note from the team, and the whole email carries only ~4 links
   (logo, link field, CTA, footer). */

const INVITE_BASE = 'https://engganyo.com/campaigns?new=1';

function inviteLabel(text: string): string {
  return `<p style="margin:0 0 8px;font-size:13px;font-weight:700;color:${PX.muted};font-family:${PX.pixel};">${text}</p>`;
}

/* The site's Target URL input with its submit button fused on the right -
   one control, like the form on the site. Both cells link to the prefilled
   form. Hard square edges like the pixel panels. */
function inviteUrlField(): string {
  return `<table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%">
    <tr>
      <td bgcolor="${PX.panel2}" style="background-color:${PX.panel2};border:1px solid ${PX.border};">
        <a href="${INVITE_BASE}" target="_blank"
           style="display:block;padding:12px 14px;font-size:13px;color:${PX.dim};font-family:${PX.mono};text-decoration:none;white-space:nowrap;overflow:hidden;">https://link.here</a>
      </td>
      <td width="76" bgcolor="${PX.brand}" align="center" nowrap="nowrap"
          style="background-color:${PX.brand};border:1px solid ${PX.brand};white-space:nowrap;width:76px;">
        <a href="${INVITE_BASE}" target="_blank"
           style="display:block;padding:12px 8px;font-size:14px;font-weight:800;color:#FFFFFF;font-family:${PX.pixel};text-decoration:none;white-space:nowrap;">Start</a>
      </td>
    </tr>
  </table>`;
}

/* One visual chip in the platform grid: colored glyph + platform name.
   Deliberately a <td> box, not a link - link count is what tips Gmail's
   Promotions classifier, so only the CTA and the link field carry hrefs. */
function platformChip(label: string, glyphColor: string): string {
  return `<td width="50%" style="padding:4px;">
    <table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%">
      <tr>
        <td bgcolor="${PX.panel2}" nowrap="nowrap" style="background-color:${PX.panel2};border:1px solid ${PX.border};padding:10px 10px;white-space:nowrap;overflow:hidden;">
          <span style="font-size:12px;color:${glyphColor};">&#9679;</span>&nbsp;<span style="font-size:12px;font-weight:700;color:${PX.text};font-family:${PX.pixel};white-space:nowrap;">${label.replace(/ /g, '&nbsp;')}</span>
        </td>
      </tr>
    </table>
  </td>`;
}

/* All 14 supported platforms as a static 2-column grid - the promotional
   visual without the link weight. */
function invitePlatformGrid(): string {
  const platforms: [string, string][] = [
    ['YouTube', '#FF0000'],
    ['TikTok', '#FE2C55'],
    ['Instagram', '#E879F9'],
    ['X (Twitter)', '#FFFFFF'],
    ['Facebook', '#1877F2'],
    ['Twitch', '#9146FF'],
    ['Spotify', '#1DB954'],
    ['Telegram', '#54A9EB'],
    ['Discord', '#5865F2'],
    ['WhatsApp', '#25D366'],
    ['Trustpilot', '#00B67A'],
    ['Google', '#4285F4'],
    ['Website', PX.gold],
    ['Custom link', PX.dim],
  ];
  const rows: string[] = [];
  for (let i = 0; i < platforms.length; i += 2) {
    rows.push(`<tr>${platformChip(...platforms[i])}${platforms[i + 1] ? platformChip(...platforms[i + 1]) : '<td width="50%"></td>'}</tr>`);
  }
  return `<table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%">
    ${rows.join('\n    ')}
  </table>`;
}

export function campaignInviteEmailTemplate(data: { username?: string; unsubscribeUrl?: string }): string {
  const name = data.username ? ` <strong style="color:${PX.text};">${data.username}</strong>` : '';
  const content = `
    ${cardHead(
      'New',
      PX.brand,
      'Launch a campaign in a minute',
      `Hi${name ? `${name}` : ' there'}, paste your link, pick a platform, set your budget. That is it.`,
    )}
    <table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%">
      <tr>
        <td class="px-pad" style="padding:26px 36px 8px;">
          ${inviteLabel('Your link')}
          ${inviteUrlField()}
        </td>
      </tr>
      <tr>
        <td class="px-pad" style="padding:18px 36px 8px;">
          ${inviteLabel('Works with all of these')}
          ${invitePlatformGrid()}
          <p style="margin:8px 0 0;font-size:12px;color:${PX.dim};line-height:1.6;font-weight:600;font-family:${PX.sans};">
            And any link at all - your shop, your video, your profile.
          </p>
        </td>
      </tr>
      <tr>
        <td class="px-pad" style="padding:0 36px 10px;">
          <p style="margin:0;font-size:13px;color:${PX.dim};line-height:1.7;font-weight:600;font-family:${PX.sans};">
            If you are new it will ask you to sign up or log in first - takes a
            minute, then you land right back on the form. And the first campaign
            can be on us: earn a few credits doing tasks and put them straight
            into it.
          </p>
        </td>
      </tr>
      <tr>
        <td class="px-pad" style="padding:20px 36px 34px;">
          <p style="margin:0;font-size:14px;color:${PX.muted};line-height:1.7;font-weight:600;font-family:${PX.sans};">
            The Engganyo team
          </p>
        </td>
      </tr>
    </table>
  `;

  return baseLayout(content, 'A quicker way to launch a campaign on Engganyo.', { unsubscribeUrl: data.unsubscribeUrl });
}

export function announcementEmailTemplate(data: {
  title: string;
  bodyHtml: string;
  theme: 'blue' | 'amber' | 'rose';
  ctaLabel?: string;
  ctaUrl?: string;
}): string {
  const { bodyHtml, theme, ctaUrl } = data;
  const escText = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const title = escText(data.title);
  const ctaLabel = data.ctaLabel ? escText(data.ctaLabel) : data.ctaLabel;

  const themeColors: Record<string, string> = {
    blue:  PX.brand,
    amber: PX.gold,
    rose:  PX.danger,
  };

  const t = themeColors[theme] ?? PX.brand;
  const ctaBlock = ctaLabel && ctaUrl
    ? `<tr>
        <td class="px-pad" align="center" style="padding:0 36px 34px;">
          ${ctaButton(ctaUrl, ctaLabel, t)}
        </td>
      </tr>`
    : '';

  const content = `
    ${cardHead(
      'Announcement',
      t,
      title,
      '',
    )}
    <table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%">
      <tr>
        <td class="px-pad" style="padding:0 36px 30px;">
          <div style="font-size:15px;color:${PX.muted};line-height:1.8;font-weight:600;font-family:${PX.sans};">
            ${bodyHtml}
          </div>
        </td>
      </tr>
      ${ctaBlock}
      <tr>
        <td class="px-pad" style="padding:0 36px 34px;">
          ${noteBox(
            `This is a system-generated email from Engganyo. Do not reply to this address. ` +
            `For assistance, visit the Help Center or contact support through the platform.`,
          )}
        </td>
      </tr>
    </table>
  `;

  return baseLayout(content, title);
}

/* ─── Support reply ─────────────────────────────────────────────────────
   Transactional, conversational. The agent's message is quoted in a bordered
   panel, and the hidden ref token lets the inbound poller match replies even
   when the client strips References headers. Replies thread via the
   References anchor <chat-{conversationId}@engganyo.com>. */

function escHtml(v: string): string {
  return v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function supportMessagePanel(agentName: string, message: string): string {
  const body = escHtml(message).replace(/\n/g, '<br/>');
  return `<table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%">
    <tr>
      <td bgcolor="${PX.panel2}" style="background-color:${PX.panel2};border:1px solid ${PX.border};border-left:3px solid ${PX.brand};padding:16px 20px;">
        <p style="margin:0 0 6px;font-size:11px;font-weight:700;color:${PX.dim};font-family:${PX.pixel};">${escHtml(agentName)} - Engganyo Support</p>
        <p style="margin:0;font-size:14px;color:${PX.text};line-height:1.7;font-weight:600;font-family:${PX.sans};">${body}</p>
      </td>
    </tr>
  </table>`;
}

export function supportReplyEmailTemplate(data: {
  name: string;
  agentName: string;
  messages: string[];
  chatUrl: string;
  refToken: string;
  canReplyByEmail: boolean;
}): string {
  const panels = data.messages
    .map((m) => supportMessagePanel(data.agentName, m))
    .join('<p style="margin:0;font-size:10px;line-height:10px;">&nbsp;</p>');

  // Only invite email replies when a real inbox is wired up - otherwise
  // replies would land on the no-reply address and silently vanish.
  const note = data.canReplyByEmail
    ? `Reply directly to this email - your reply is added to the conversation automatically. ` +
      `Keep the subject line as it is.<br/><span style="font-family:${PX.mono};">Conversation ref: ${escHtml(data.refToken)}</span>`
    : `To continue the conversation, open the support chat on the site.`;

  const content = `
    ${cardHead(
      'Support',
      PX.brand,
      'New reply to your conversation',
      `Hi <strong style="color:${PX.text};">${escHtml(data.name)}</strong>, our support team replied to you:`,
    )}
    <table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%">
      <tr>
        <td class="px-pad" style="padding:22px 36px 8px;">
          ${panels}
        </td>
      </tr>
      <tr>
        <td class="px-pad" align="center" style="padding:18px 36px 20px;">
          ${ctaButton(data.chatUrl, 'Open support chat', PX.brand)}
        </td>
      </tr>
      <tr>
        <td class="px-pad" style="padding:0 36px 34px;">
          ${noteBox(note)}
        </td>
      </tr>
    </table>
  `;

  return baseLayout(content, 'You have a new reply from Engganyo support.');
}

/* ─── Support receipt ───────────────────────────────────────────────────
   Sent once when a ticket opens (widget escalation or inbound email). Shows
   the ticket ref and quotes the first message so the sender can confirm we
   got the right thing. */

export function supportReceiptEmailTemplate(data: {
  name: string;
  summary: string;
  chatUrl: string;
  refToken: string;
  canReplyByEmail: boolean;
  viaEmail: boolean;
}): string {
  const summary = data.summary.trim().slice(0, 400);
  const summaryPanel = summary
    ? `<table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%">
        <tr>
          <td bgcolor="${PX.panel2}" style="background-color:${PX.panel2};border:1px solid ${PX.border};padding:16px 20px;">
            <p style="margin:0 0 6px;font-size:11px;font-weight:700;color:${PX.dim};font-family:${PX.pixel};">Your message</p>
            <p style="margin:0;font-size:14px;color:${PX.text};line-height:1.7;font-weight:600;font-family:${PX.sans};">${escHtml(summary).replace(/\n/g, '<br/>')}</p>
          </td>
        </tr>
      </table>`
    : '';

  const note = data.canReplyByEmail
    ? `Reply directly to this email - your reply is added to the conversation automatically. ` +
      `Keep the subject line as it is.<br/><span style="font-family:${PX.mono};">Ticket ref: ${escHtml(data.refToken)}</span>`
    : `Ticket ref: <span style="font-family:${PX.mono};">${escHtml(data.refToken)}</span><br/>A support agent will reply to you${data.viaEmail ? ' by email' : ' in the support chat'} soon.`;

  const content = `
    ${cardHead(
      'Support',
      PX.brand,
      'We received your message',
      `Hi <strong style="color:${PX.text};">${escHtml(data.name)}</strong>, thanks for reaching out. Your support ticket is open and an agent will get back to you.`,
    )}
    <table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%">
      ${summaryPanel ? `<tr><td class="px-pad" style="padding:22px 36px 8px;">${summaryPanel}</td></tr>` : ''}
      <tr>
        <td class="px-pad" align="center" style="padding:18px 36px 20px;">
          ${ctaButton(data.chatUrl, 'Open support chat', PX.brand)}
        </td>
      </tr>
      <tr>
        <td class="px-pad" style="padding:0 36px 34px;">
          ${noteBox(note)}
        </td>
      </tr>
    </table>
  `;

  return baseLayout(content, 'We received your support message.');
}

/** Plain-text alternative derived from the HTML version, so every outgoing
   email is multipart/alternative. Filters score HTML-only mail worse, and
   clients that block HTML still get a readable message. Links keep their URL. */
export function emailHtmlToText(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, (_m, href: string, label: string) => {
      const text = label.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
      return text ? `${text}: ${href}` : href;
    })
    .replace(/<img\b[^>]*alt=["']([^"']*)["'][^>]*>/gi, ' $1 ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<li\b[^>]*>/gi, '- ')
    .replace(/<\/(p|div|tr|li|h[1-6]|table|td|section)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;|&#x27;/g, "'")
    .replace(/&#x2F;/g, '/')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
