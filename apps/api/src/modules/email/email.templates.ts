/* Bulletproof email HTML: every layout-critical style is inline, colors are
   solid hex (no rgba - Outlook/old Gmail drop it), "hard shadows" are real
   nested tables (box-shadow is dropped by Gmail + Outlook), icons are text
   glyphs (empty spans get stripped), and an MSO ghost table fixes the width
   on desktop Outlook (Word engine ignores max-width). Degrades cleanly:
   worst case is flat navy bg + Courier New + border-only panels. */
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
  muted: '#A9B6D8',
  dim: '#7E8DB3',
  brand: '#1F62F0',
  light: '#8FB0FF',
  gold: '#E8A800',
  cyan: '#3DE0FF',
  ok: '#4ADE80',
  danger: '#FF6B81',
  /* Site faces, loaded from Google Fonts in <head>. Clients that strip web
     fonts (Gmail, Outlook) fall back to Courier New - same mono look. */
  pixel: "'DotGothic16', 'Courier New', Courier, monospace",
  pixelNum: "'VT323', 'Courier New', Courier, monospace",
  mono: "'Courier New', Courier, monospace",
  sans: "Verdana, Geneva, Arial, sans-serif",
};

/* Real-table offset shadow: a dark cell behind the card, visible only on the
   bottom/right edges. box-shadow is ignored by Gmail and Outlook desktop. */
function hardShadow(inner: string, width100 = true, off = 4): string {
  return `<table role="presentation" border="0" cellpadding="0" cellspacing="0"${width100 ? ' width="100%"' : ''}>
    <tr>
      <td bgcolor="${PX.hard}" style="background-color:${PX.hard};padding:0 ${off}px ${off}px 0;">
        ${inner}
      </td>
    </tr>
  </table>`;
}

/* The site's "live" pill badge. Uses a text block glyph + nbsp instead of an
   empty styled span - empty spans are stripped by some webmail sanitizers. */
function kicker(text: string, color: string): string {
  return `<table role="presentation" border="0" cellpadding="0" cellspacing="0">
    <tr>
      <td style="background-color:${PX.panel2};border:1px solid ${PX.border};padding:7px 14px;font-family:${PX.pixel};font-size:11px;font-weight:700;color:${color};letter-spacing:2px;text-transform:uppercase;mso-line-height-rule:exactly;line-height:14px;">
        <span style="color:${color};">&#9632;</span>&nbsp;&nbsp;${text}
      </td>
    </tr>
  </table>`;
}

/* Site button: square, colored, thin edge border, hard offset shadow. Padding
   lives on the td so the button keeps its size in Outlook (anchor padding is
   ignored by the Word engine). */
function ctaButton(url: string, label: string, color: string): string {
  const btn = `<table role="presentation" border="0" cellpadding="0" cellspacing="0">
    <tr>
      <td align="center" bgcolor="${color}" style="background-color:${color};border:1px solid ${PX.border};">
        <a href="${url}"
           target="_blank"
           style="display:block;padding:15px 38px;font-size:15px;font-weight:800;color:#FFFFFF;text-decoration:none;font-family:${PX.pixel};letter-spacing:1.5px;text-transform:uppercase;mso-line-height-rule:exactly;">
          ${label} &raquo;
        </a>
      </td>
    </tr>
  </table>`;
  return `<table role="presentation" border="0" cellpadding="0" cellspacing="0" align="center" style="margin:0 auto;">
    <tr><td>${hardShadow(btn, false)}</td></tr>
  </table>`;
}

/* Thin border note, same look as the site's fine-print panels. */
function noteBox(html: string): string {
  return `<table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%" style="background-color:${PX.panel2};border:1px solid ${PX.border};">
    <tr>
      <td style="padding:14px 18px;">
        <p style="margin:0;font-size:12px;color:${PX.dim};line-height:1.7;font-family:${PX.sans};">${html}</p>
      </td>
    </tr>
  </table>`;
}

/* Stat card: like the homepage step cards - panel bg, border, big bold number. */
function statCell(label: string, value: string | number, color: string, padSide: 'right' | 'left'): string {
  const card = `<table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%" style="background-color:${PX.panel2};border:1px solid ${PX.border};">
    <tr><td style="padding:18px;">
      <p style="margin:0 0 6px;font-size:11px;font-weight:700;color:${PX.dim};text-transform:uppercase;letter-spacing:1.5px;font-family:${PX.pixel};">${label}</p>
      <p style="margin:0;font-size:30px;font-weight:800;color:${color};font-family:${PX.pixelNum};">${value}</p>
    </td></tr>
  </table>`;
  return `<td width="50%" style="padding-${padSide}:7px;">${hardShadow(card, true, 3)}</td>`;
}

/* A strip of the site's signature pixel grid, drawn with real table cells so
   it renders everywhere. Solid hex - rgba borders are dropped by Outlook. */
function gridStrip(): string {
  const cell = `<td style="border-left:1px solid ${PX.gridSolid};border-right:1px solid ${PX.gridSolid};font-size:0;line-height:0;height:26px;">&nbsp;</td>`;
  return `<table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%" style="border-top:1px solid ${PX.border};border-collapse:collapse;">
    <tr>${cell.repeat(8)}</tr>
  </table>`;
}

function baseLayout(content: string, previewText: string): string {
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
<body style="margin:0;padding:0;background-color:${PX.bg};font-family:${PX.sans};">

  <!-- Preview text (hidden) -->
  <div style="display:none;font-size:1px;color:${PX.bg};line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;">${previewText}&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;</div>

  <!-- Email wrapper: navy backdrop with the site's pixel grid where supported
       (gradient is ignored by Gmail - falls back to flat navy) -->
  <table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%"
         bgcolor="${PX.bg}"
         style="background-color:${PX.bg};background-image:linear-gradient(${PX.grid} 1px, transparent 1px),linear-gradient(90deg, ${PX.grid} 1px, transparent 1px);background-size:28px 28px;">
    <tr>
      <td align="center" style="padding:40px 16px;">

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
              <p style="margin:12px 0 2px;font-size:13px;font-weight:800;color:${PX.text};font-family:${PX.pixel};letter-spacing:4px;text-transform:uppercase;">ENGGANYO</p>
              <p style="margin:0;font-size:10px;color:${PX.light};font-family:${PX.pixel};letter-spacing:2px;text-transform:uppercase;">SMALL TAPS. BIG CROWDS.</p>
            </td>
          </tr>

          <!-- Panel card (real-table hard shadow works in every client) -->
          <tr>
            <td>
              ${hardShadow(`<table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%">
                <tr>
                  <td bgcolor="${PX.panel}" style="background-color:${PX.panel};border:1px solid ${PX.border};">
                    ${content}
                  </td>
                </tr>
              </table>`)}
            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td align="center" style="padding-top:28px;">
              <p style="margin:0 0 6px;font-size:12px;color:${PX.dim};line-height:1.6;font-family:${PX.sans};">
                You received this email because you have an account at
                <a href="https://engganyo.com" style="color:${PX.light};text-decoration:none;font-weight:700;">engganyo.com</a>
              </p>
              <p style="margin:0;font-size:11px;font-weight:700;color:${PX.dim};font-family:${PX.mono};letter-spacing:1px;">
                &copy; ${new Date().getFullYear()} ENGGANYO &middot; SMALL TAPS. BIG CROWDS.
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

/* Shared card scaffold: kicker pill, bold mono title, intro copy, then a
   grid strip before the action area - mirroring the homepage hero block. */
function cardHead(kickerText: string, accent: string, title: string, intro: string): string {
  return `
    <table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%">
      <tr>
        <td class="px-pad" style="padding:36px 36px 0;">
          ${kicker(kickerText, accent)}
          <h1 class="px-title" style="margin:20px 0 10px;font-size:28px;font-weight:800;color:${PX.text};line-height:1.25;font-family:${PX.pixel};text-transform:uppercase;letter-spacing:0.5px;">
            ${title}
          </h1>
          ${intro
            ? `<p style="margin:0;font-size:15px;color:${PX.muted};line-height:1.7;font-family:${PX.sans};">${intro}</p>`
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
                <p style="margin:0 0 8px;font-size:11px;font-weight:700;color:${PX.dim};font-family:${PX.mono};letter-spacing:1.5px;">
                  BUTTON NOT WORKING? PASTE THIS LINK:
                </p>
                <p style="margin:0;font-size:12px;word-break:break-all;font-family:${PX.sans};">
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
          ${ctaButton(verifyUrl, 'Verify Email', PX.brand)}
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
      <tr><td style="padding:0;">${gridStrip()}</td></tr>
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
          ${ctaButton(resetUrl, 'Reset Password', PX.gold)}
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
      <tr><td style="padding:0;">${gridStrip()}</td></tr>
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
      ${statCell('XP Earned', xpEarned, PX.cyan, 'right')}
      ${statCell('In Progress', tasksInProgress, PX.light, 'left')}
    </tr>
    <tr><td colspan="2" style="height:14px;font-size:14px;line-height:14px;">&nbsp;</td></tr>`
    : '';

  const extraStatsRow2 = (totalTasksCompleted > 0 || weeklyRank > 0 || allTimeRank > 0 || streak > 0)
    ? `<tr>
      ${statCell('Total Completed', totalTasksCompleted, PX.light, 'right')}
      ${statCell('Current Streak', `${streak}d`, PX.gold, 'left')}
    </tr>
    <tr><td colspan="2" style="height:14px;font-size:14px;line-height:14px;">&nbsp;</td></tr>`
    : '';

  const rankSection = (weeklyRank > 0 || allTimeRank > 0)
    ? `<tr>
      <td class="px-pad" style="padding:0 36px 26px;">
        <table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%" style="background-color:${PX.panel2};border:1px solid ${PX.border};">
          <tr>
            <td style="padding:16px 20px;">
              <p style="margin:0 0 10px;font-size:11px;font-weight:700;color:${PX.muted};font-family:${PX.pixel};text-transform:uppercase;letter-spacing:1.5px;">Leaderboard Rankings</p>
              <table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%">
                <tr>
                  <td width="50%" style="padding-right:8px;">
                    <p style="margin:0 0 2px;font-size:11px;color:${PX.dim};text-transform:uppercase;letter-spacing:1.5px;font-family:${PX.pixel};">Weekly</p>
                    <p style="margin:0;font-size:22px;font-weight:800;color:${PX.ok};font-family:${PX.pixelNum};">#${weeklyRank}</p>
                  </td>
                  <td width="50%" style="padding-left:8px;">
                    <p style="margin:0 0 2px;font-size:11px;color:${PX.dim};text-transform:uppercase;letter-spacing:1.5px;font-family:${PX.pixel};">All-Time</p>
                    <p style="margin:0;font-size:22px;font-weight:800;color:${PX.light};font-family:${PX.pixelNum};">#${allTimeRank}</p>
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
              ${statCell('Tasks Completed', tasksCompleted, PX.ok, 'right')}
              ${statCell('Credits Earned', creditsEarned, PX.light, 'left')}
            </tr>
            <tr><td colspan="2" style="height:14px;font-size:14px;line-height:14px;">&nbsp;</td></tr>
            <tr>
              ${statCell('Current Balance', currentBalance, PX.gold, 'right')}
              ${statCell('New Campaigns', newCampaigns, PX.cyan, 'left')}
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
          ${ctaButton('https://engganyo.com/dashboard', 'Go to Dashboard', PX.brand)}
        </td>
      </tr>
      <tr><td style="padding:0;">${gridStrip()}</td></tr>
    </table>
  `;

  return baseLayout(content, `Your Engganyo weekly digest: ${tasksCompleted} tasks, ${creditsEarned} credits earned.`);
}

export function twoFactorEmailTemplate(code: string): string {
  const codePanel = `<table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%">
    <tr>
      <td bgcolor="${PX.panel2}" align="center" style="background-color:${PX.panel2};border:1px solid ${PX.border};padding:30px 20px;">
        <p style="margin:0 0 10px;font-size:11px;font-weight:700;color:${PX.dim};letter-spacing:1.5px;text-transform:uppercase;font-family:${PX.pixel};">Verification code</p>
        <p style="margin:0;font-size:44px;font-weight:800;color:${PX.text};letter-spacing:10px;font-family:${PX.pixelNum};mso-line-height-rule:exactly;line-height:44px;">${code}</p>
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
          ${hardShadow(codePanel)}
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
      <tr><td style="padding:0;">${gridStrip()}</td></tr>
    </table>
  `;

  return baseLayout(content, `Your Engganyo sign-in code: ${code}. Expires in 10 minutes.`);
}

/* ─── Interactive campaign invite ─────────────────────────────────────────
   A mini version of the site's "Create campaign" form rendered inside the
   email: the Task type PlatformSelect shown open with platform-icon glyphs,
   a Target URL mock input, and the site's 25/50/100% quick-spend buttons.
   Email clients cannot run real forms - every control is a deep link to the
   prefilled form at /campaigns?new=1&task=X (sign-up/login first if needed,
   then straight back to the form). */

const INVITE_BASE = 'https://engganyo.com/campaigns?new=1';

function inviteLabel(text: string): string {
  return `<p style="margin:0 0 8px;font-size:11px;font-weight:700;color:${PX.muted};font-family:${PX.pixel};letter-spacing:1.5px;text-transform:uppercase;">${text}</p>`;
}

/* One grid cell under the Task type select: icon glyph in the platform's
   brand color + task label. Whole cell links to the prefilled form. */
function gridOption(label: string, glyphColor: string, task: string): string {
  return `<td width="50%" style="padding:4px;">
    <table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%">
      <tr>
        <td bgcolor="${PX.panel2}" style="background-color:${PX.panel2};border:1px solid ${PX.border};">
          <a href="${INVITE_BASE}&task=${task}" target="_blank"
             style="display:block;padding:11px 12px;font-size:11px;font-weight:700;color:${PX.text};font-family:${PX.pixel};letter-spacing:0.5px;text-decoration:none;">
            <span style="color:${glyphColor};">&#9632;</span>&nbsp;${label}
          </a>
        </td>
      </tr>
    </table>
  </td>`;
}

/* The site's Task type PlatformSelect: select box with icon + label + chevron
   on top, then all supported platforms as a 2-column option grid - reads far
   better on phones than one long straight list. */
function inviteDropdown(): string {
  const options: [string, string, string][] = [
    ['YouTube &middot; Subscribe', '#FF0000', 'YOUTUBE_SUBSCRIBE'],
    ['TikTok &middot; Follow', '#FE2C55', 'TIKTOK_FOLLOW'],
    ['Instagram &middot; Follow', '#E879F9', 'INSTAGRAM_FOLLOW'],
    ['X (Twitter) &middot; Follow', '#FFFFFF', 'TWITTER_FOLLOW'],
    ['Facebook &middot; Page Like', '#1877F2', 'FACEBOOK_PAGE_LIKE'],
    ['Twitch &middot; Follow', '#9146FF', 'TWITCH_FOLLOW'],
    ['Spotify &middot; Follow', '#1DB954', 'SPOTIFY_FOLLOW'],
    ['Telegram &middot; Join Channel', '#54A9EB', 'TELEGRAM_JOIN_CHANNEL'],
    ['Discord &middot; Join Server', '#5865F2', 'DISCORD_JOIN_SERVER'],
    ['WhatsApp &middot; Join Group', '#25D366', 'WHATSAPP_JOIN_GROUP'],
    ['Trustpilot &middot; Review', '#00B67A', 'TRUSTPILOT_REVIEW'],
    ['Google &middot; Review', '#4285F4', 'GOOGLE_REVIEW'],
    ['Website &middot; Visit', PX.gold, 'WEBSITE_VISIT'],
    ['Custom &middot; Link', PX.dim, 'CUSTOM_LINK'],
  ];
  const rows: string[] = [];
  for (let i = 0; i < options.length; i += 2) {
    rows.push(`<tr>${gridOption(...options[i])}${options[i + 1] ? gridOption(...options[i + 1]) : '<td width="50%"></td>'}</tr>`);
  }
  return `<table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%">
    <tr>
      <td bgcolor="${PX.panel2}" style="background-color:${PX.panel2};border:1px solid ${PX.light};padding:0;">
        <table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%">
          <tr>
            <td style="padding:11px 14px;">
              <a href="${INVITE_BASE}" target="_blank"
                 style="display:block;font-size:12px;font-weight:700;color:${PX.dim};font-family:${PX.pixel};letter-spacing:0.5px;text-decoration:none;">
                <span style="color:${PX.brand};">&#9632;</span>&nbsp;&nbsp;Select type
              </a>
            </td>
            <td width="30" align="center" style="padding:11px 14px 11px 0;">
              <a href="${INVITE_BASE}" target="_blank"
                 style="display:block;font-size:11px;color:${PX.dim};text-decoration:none;">&#9662;</a>
            </td>
          </tr>
        </table>
      </td>
    </tr>
    <tr><td style="font-size:4px;line-height:4px;">&nbsp;</td></tr>
  </table>
  <table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%">
    ${rows.join('\n    ')}
  </table>`;
}

/* The site's Target URL input: bordered field with placeholder text. */
function inviteUrlField(): string {
  return `<table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%">
    <tr>
      <td bgcolor="${PX.panel2}" style="background-color:${PX.panel2};border:1px solid ${PX.border};">
        <a href="${INVITE_BASE}" target="_blank"
           style="display:block;padding:11px 14px;font-size:12px;color:${PX.dim};font-family:${PX.mono};text-decoration:none;">https://youtube.com/@yourchannel</a>
      </td>
    </tr>
  </table>`;
}

/* Promotional banner: gold-bordered panel advertising the free first campaign. */
function promoBanner(): string {
  const inner = `<table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%">
    <tr>
      <td bgcolor="${PX.panel2}" align="center" style="background-color:${PX.panel2};border:1px solid ${PX.gold};padding:16px 18px;">
        <p style="margin:0;font-size:14px;font-weight:800;color:${PX.gold};font-family:${PX.pixel};letter-spacing:2px;text-transform:uppercase;">
          <a href="${INVITE_BASE}" target="_blank" style="color:${PX.gold};text-decoration:none;">Run your campaign for free</a>
        </p>
      </td>
    </tr>
  </table>`;
  return hardShadow(inner, true, 3);
}

export function campaignInviteEmailTemplate(data: { username?: string }): string {
  const greeting = data.username
    ? `Hi <strong style="color:${PX.text};">${data.username}</strong>, `
    : '';
  const content = `
    ${cardHead(
      'Launch',
      PX.brand,
      'Create a campaign',
      `${greeting}here is your campaign form, ready to go. Tap any field and it opens on the site so you can finish it there.`,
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
          ${inviteLabel('Task type')}
          ${inviteDropdown()}
        </td>
      </tr>
      <tr>
        <td class="px-pad" style="padding:18px 36px 8px;">
          ${promoBanner()}
        </td>
      </tr>
      <tr>
        <td class="px-pad" align="center" style="padding:24px 36px 30px;">
          ${ctaButton(INVITE_BASE, 'Create campaign', PX.brand)}
        </td>
      </tr>
      <tr>
        <td class="px-pad" style="padding:0 36px 34px;">
          ${noteBox(
            `New here? No problem. Tap any field and we will ask you to sign up or log in first. ` +
            `Then you come right back to this same form.`,
          )}
        </td>
      </tr>
      <tr><td style="padding:0;">${gridStrip()}</td></tr>
    </table>
  `;

  return baseLayout(content, 'Your campaign form is ready. Pick a platform, paste your link, and go live.');
}

export function announcementEmailTemplate(data: {
  title: string;
  bodyHtml: string;
  theme: 'blue' | 'amber' | 'rose';
  ctaLabel?: string;
  ctaUrl?: string;
}): string {
  const { title, bodyHtml, theme, ctaLabel, ctaUrl } = data;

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
          <div style="font-size:15px;color:${PX.muted};line-height:1.8;font-family:${PX.sans};">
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
      <tr><td style="padding:0;">${gridStrip()}</td></tr>
    </table>
  `;

  return baseLayout(content, title);
}
