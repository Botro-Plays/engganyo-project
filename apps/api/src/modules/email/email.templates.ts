const BASE_STYLES = `
  body, table, td, a { -webkit-text-size-adjust: 100%; -ms-text-size-adjust: 100%; }
  table, td { mso-table-lspace: 0pt; mso-table-rspace: 0pt; }
  img { -ms-interpolation-mode: bicubic; border: 0; height: auto; line-height: 100%; outline: none; text-decoration: none; }
  body { margin: 0 !important; padding: 0 !important; }
`;

/* Exact tokens from the engganyo.com front page (globals.css):
   navy bg + blue pixel grid, panel cards with thin borders and hard
   offset shadows, square blue CTAs, mono headings on a pixel typeface. */
const PX = {
  bg: '#050918',
  grid: 'rgba(96, 140, 255, 0.10)',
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
     fonts (Gmail, Outlook desktop) fall back to Courier New - same as before. */
  pixel: "'DotGothic16', 'Courier New', Courier, monospace",
  pixelNum: "'VT323', 'Courier New', Courier, monospace",
  mono: "'Courier New', Courier, monospace",
  sans: "Verdana, Geneva, Arial, sans-serif",
};

/* The site's "live" pill badge: dot + bold uppercase label on a tinted panel. */
function kicker(text: string, color: string): string {
  return `<table role="presentation" border="0" cellpadding="0" cellspacing="0">
    <tr>
      <td style="background:${PX.panel2};border:1px solid ${PX.border};padding:7px 14px;">
        <span style="display:inline-block;width:8px;height:8px;background:${color};vertical-align:middle;"></span>
        <span style="font-size:11px;font-weight:700;color:${color};font-family:${PX.pixel};letter-spacing:2px;text-transform:uppercase;vertical-align:middle;padding-left:8px;">${text}</span>
      </td>
    </tr>
  </table>`;
}

/* Site button: square, blue, thin edge border, hard 3px offset shadow. */
function ctaButton(url: string, label: string, color: string): string {
  return `<table role="presentation" border="0" cellpadding="0" cellspacing="0" align="center" style="margin:0 auto;">
    <tr>
      <td style="background:${color};border:1px solid ${PX.border};box-shadow:4px 4px 0 0 ${PX.hard};">
        <a href="${url}"
           target="_blank"
           style="display:inline-block;padding:15px 38px;font-size:15px;font-weight:800;color:#FFFFFF;text-decoration:none;font-family:${PX.pixel};letter-spacing:1.5px;text-transform:uppercase;">
          ${label} &raquo;
        </a>
      </td>
    </tr>
  </table>`;
}

/* Thin border note, same look as the site's fine-print panels. */
function noteBox(html: string): string {
  return `<table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%" style="background:${PX.panel2};border:1px solid ${PX.border};">
    <tr>
      <td style="padding:14px 18px;">
        <p style="margin:0;font-size:12px;color:${PX.dim};line-height:1.7;font-family:${PX.sans};">${html}</p>
      </td>
    </tr>
  </table>`;
}

/* Stat card: like the homepage step cards - panel bg, border, big bold number. */
function statCell(label: string, value: string | number, color: string, padSide: 'right' | 'left'): string {
  return `<td width="50%" style="padding-${padSide}:7px;">
    <table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%" style="background:${PX.panel2};border:1px solid ${PX.border};box-shadow:3px 3px 0 0 ${PX.hard};">
      <tr><td style="padding:18px;">
        <p style="margin:0 0 6px;font-size:11px;font-weight:700;color:${PX.dim};text-transform:uppercase;letter-spacing:1.5px;font-family:${PX.pixel};">${label}</p>
        <p style="margin:0;font-size:30px;font-weight:800;color:${color};font-family:${PX.pixelNum};">${value}</p>
      </td></tr>
    </table>
  </td>`;
}

/* A strip of the site's signature pixel grid, drawn with real table cells so it
   renders everywhere (clients that drop background-image still get the line). */
function gridStrip(): string {
  const cell = `<td style="border-left:1px solid ${PX.grid};border-right:1px solid ${PX.grid};height:26px;">&nbsp;</td>`;
  return `<table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%" style="border-top:1px solid ${PX.border};">
    <tr>${cell.repeat(8)}</tr>
  </table>`;
}

function baseLayout(content: string, previewText: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta http-equiv="X-UA-Compatible" content="IE=edge" />
  <meta name="x-apple-disable-message-reformatting" />
  <title>Engganyo</title>
  <!-- Site pixel faces: DotGothic16 (display text) + VT323 (numbers) -->
  <link href="https://fonts.googleapis.com/css2?family=DotGothic16&amp;family=VT323&amp;display=swap" rel="stylesheet" />
  <style>@import url('https://fonts.googleapis.com/css2?family=DotGothic16&amp;display=swap');@import url('https://fonts.googleapis.com/css2?family=VT323&amp;display=swap');${BASE_STYLES}</style>
</head>
<body style="margin:0;padding:0;background-color:${PX.bg};font-family:${PX.sans};">

  <!-- Preview text (hidden) -->
  <div style="display:none;max-height:0;overflow:hidden;mso-hide:all;">${previewText}&nbsp;&#847;&nbsp;&#847;&nbsp;&#847;&nbsp;&#847;&nbsp;&#847;</div>

  <!-- Email wrapper: navy backdrop with the site's pixel grid where supported -->
  <table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%"
         bgcolor="${PX.bg}"
         style="background-color:${PX.bg};background-image:linear-gradient(${PX.grid} 1px, transparent 1px),linear-gradient(90deg, ${PX.grid} 1px, transparent 1px);background-size:28px 28px;">
    <tr>
      <td align="center" style="padding:40px 16px;">

        <!-- Container -->
        <table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%" style="max-width:560px;">

          <!-- Brand header -->
          <tr>
            <td align="center" style="padding-bottom:26px;">
              <a href="https://engganyo.com" target="_blank" style="display:inline-block;text-decoration:none;">
                <img src="https://engganyo.com/brand/logo-badge-256.png"
                     alt="Engganyo"
                     width="52"
                     height="52"
                     style="display:block;border:0;height:auto;" />
              </a>
              <p style="margin:12px 0 2px;font-size:13px;font-weight:800;color:${PX.text};font-family:${PX.pixel};letter-spacing:4px;text-transform:uppercase;">ENGGANYO</p>
              <p style="margin:0;font-size:10px;color:${PX.light};font-family:${PX.pixel};letter-spacing:2px;text-transform:uppercase;">SMALL TAPS. BIG CROWDS.</p>
            </td>
          </tr>

          <!-- Panel card -->
          <tr>
            <td style="background:${PX.panel};border:1px solid ${PX.border};box-shadow:4px 4px 0 0 ${PX.hard};">
              ${content}
            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td align="center" style="padding-top:28px;">
              <p style="margin:0 0 6px;font-size:12px;color:${PX.dim};line-height:1.6;">
                You received this email because you have an account at
                <a href="https://engganyo.com" style="color:${PX.light};text-decoration:none;font-weight:700;">engganyo.com</a>
              </p>
              <p style="margin:0;font-size:11px;font-weight:700;color:${PX.dim};font-family:${PX.mono};letter-spacing:1px;">
                &copy; ${new Date().getFullYear()} ENGGANYO &middot; SMALL TAPS. BIG CROWDS.
              </p>
            </td>
          </tr>

        </table>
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
        <td style="padding:36px 36px 0;">
          ${kicker(kickerText, accent)}
          <h1 style="margin:20px 0 10px;font-size:28px;font-weight:800;color:${PX.text};line-height:1.25;font-family:${PX.pixel};text-transform:uppercase;letter-spacing:0.5px;">
            ${title}
          </h1>
          ${intro
            ? `<p style="margin:0;font-size:15px;color:${PX.muted};line-height:1.7;">${intro}</p>`
            : ''}
        </td>
      </tr>
    </table>`;
}

function linkFallback(url: string): string {
  return `
      <tr>
        <td style="padding:0 36px 24px;">
          <table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%">
            <tr>
              <td style="border-top:1px solid ${PX.border};padding-top:22px;">
                <p style="margin:0 0 8px;font-size:11px;font-weight:700;color:${PX.dim};font-family:${PX.mono};letter-spacing:1.5px;">
                  BUTTON NOT WORKING? PASTE THIS LINK:
                </p>
                <p style="margin:0;font-size:12px;word-break:break-all;">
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
        <td style="padding:20px 36px 20px;">
          ${ctaButton(verifyUrl, 'Verify Email', PX.brand)}
        </td>
      </tr>
      ${linkFallback(verifyUrl)}
      <tr>
        <td style="padding:0 36px 34px;">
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
        <td style="padding:20px 36px 20px;">
          ${ctaButton(resetUrl, 'Reset Password', PX.gold)}
        </td>
      </tr>
      ${linkFallback(resetUrl)}
      <tr>
        <td style="padding:0 36px 34px;">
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
    <tr><td colspan="2" style="height:14px;"></td></tr>`
    : '';

  const extraStatsRow2 = (totalTasksCompleted > 0 || weeklyRank > 0 || allTimeRank > 0 || streak > 0)
    ? `<tr>
      ${statCell('Total Completed', totalTasksCompleted, PX.light, 'right')}
      ${statCell('Current Streak', `${streak}d`, PX.gold, 'left')}
    </tr>
    <tr><td colspan="2" style="height:14px;"></td></tr>`
    : '';

  const rankSection = (weeklyRank > 0 || allTimeRank > 0)
    ? `<tr>
      <td style="padding:0 36px 26px;">
        <table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%" style="background:${PX.panel2};border:1px solid ${PX.border};">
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
        <td style="padding:30px 36px 8px;">
          <!-- Stats grid -->
          <table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%">
            <tr>
              ${statCell('Tasks Completed', tasksCompleted, PX.ok, 'right')}
              ${statCell('Credits Earned', creditsEarned, PX.light, 'left')}
            </tr>
            <tr><td colspan="2" style="height:14px;"></td></tr>
            <tr>
              ${statCell('Current Balance', currentBalance, PX.gold, 'right')}
              ${statCell('New Campaigns', newCampaigns, PX.cyan, 'left')}
            </tr>
            <tr><td colspan="2" style="height:14px;"></td></tr>
            ${extraStatsRow1}
            ${extraStatsRow2}
          </table>
        </td>
      </tr>
      ${rankSection}
      <tr>
        <td style="padding:0 36px 34px;">
          ${ctaButton('https://engganyo.com/dashboard', 'Go to Dashboard', PX.brand)}
        </td>
      </tr>
      <tr><td style="padding:0;">${gridStrip()}</td></tr>
    </table>
  `;

  return baseLayout(content, `Your Engganyo weekly digest: ${tasksCompleted} tasks, ${creditsEarned} credits earned.`);
}

export function twoFactorEmailTemplate(code: string): string {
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
        <td style="padding:30px 36px 26px;">
          <table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%"
                 style="background:${PX.panel2};border:1px solid ${PX.border};box-shadow:4px 4px 0 0 ${PX.hard};">
            <tr>
              <td align="center" style="padding:30px 20px;">
                <p style="margin:0 0 10px;font-size:11px;font-weight:700;color:${PX.dim};letter-spacing:1.5px;text-transform:uppercase;font-family:${PX.pixel};">Verification code</p>
                <p style="margin:0;font-size:44px;font-weight:800;color:${PX.text};letter-spacing:10px;font-family:${PX.pixelNum};">${code}</p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
      <tr>
        <td style="padding:0 36px 34px;">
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
        <td align="center" style="padding:0 36px 34px;">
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
        <td style="padding:0 36px 30px;">
          <div style="font-size:15px;color:${PX.muted};line-height:1.8;">
            ${bodyHtml}
          </div>
        </td>
      </tr>
      ${ctaBlock}
      <tr>
        <td style="padding:0 36px 34px;">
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
