const BASE_STYLES = `
  body, table, td, a { -webkit-text-size-adjust: 100%; -ms-text-size-adjust: 100%; }
  table, td { mso-table-lspace: 0pt; mso-table-rspace: 0pt; }
  img { -ms-interpolation-mode: bicubic; border: 0; height: auto; line-height: 100%; outline: none; text-decoration: none; }
  body { margin: 0 !important; padding: 0 !important; }
`;

/* Pixel theme shared tokens: sharp corners, chunky borders, high contrast. */
const PX = {
  bg: '#070B16',
  card: '#101A33',
  panel: '#0A1122',
  border: '#33508F',
  text: '#F2F6FF',
  muted: '#B9C6E8',
  dim: '#7E8DB3',
  brand: '#3D7BFF',
  gold: '#F0B429',
  mono: "'Courier New', Courier, monospace",
  sans: "Verdana, Geneva, Arial, sans-serif",
};

function pixelTag(char: string, color: string): string {
  return `<table role="presentation" border="0" cellpadding="0" cellspacing="0">
    <tr>
      <td style="background:${color};padding:10px 12px;border:3px solid #070B16;box-shadow:0 0 0 1px ${PX.border};">
        <div style="font-size:20px;line-height:1;font-family:${PX.mono};font-weight:700;color:#070B16;">${char}</div>
      </td>
    </tr>
  </table>`;
}

function ctaButton(url: string, label: string, color: string): string {
  return `<table role="presentation" border="0" cellpadding="0" cellspacing="0">
    <tr>
      <td style="background:${color};border:3px solid #070B16;box-shadow:0 0 0 1px ${PX.border};">
        <a href="${url}"
           target="_blank"
           style="display:inline-block;padding:14px 34px;font-size:15px;font-weight:700;color:#070B16;text-decoration:none;font-family:${PX.mono};letter-spacing:1px;text-transform:uppercase;">
          ${label}
        </a>
      </td>
    </tr>
  </table>`;
}

function noteBox(html: string): string {
  return `<table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%" style="background:${PX.panel};border:2px dashed ${PX.border};">
    <tr>
      <td style="padding:16px 20px;">
        <p style="margin:0;font-size:12px;color:${PX.dim};line-height:1.7;font-family:${PX.sans};">${html}</p>
      </td>
    </tr>
  </table>`;
}

function statCell(label: string, value: string | number, color: string, padSide: 'right' | 'left'): string {
  return `<td width="50%" style="padding-${padSide}:8px;">
    <table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%" style="background:${PX.panel};border:2px solid ${PX.border};">
      <tr><td style="padding:18px;">
        <p style="margin:0 0 6px;font-size:11px;color:${PX.dim};text-transform:uppercase;letter-spacing:0.1em;font-family:${PX.mono};">${label}</p>
        <p style="margin:0;font-size:28px;font-weight:700;color:${color};font-family:${PX.mono};">${value}</p>
      </td></tr>
    </table>
  </td>`;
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
  <style>${BASE_STYLES}</style>
</head>
<body style="margin:0;padding:0;background-color:${PX.bg};font-family:${PX.sans};">

  <!-- Preview text (hidden) -->
  <div style="display:none;max-height:0;overflow:hidden;mso-hide:all;">${previewText}&nbsp;&#847;&nbsp;&#847;&nbsp;&#847;&nbsp;&#847;&nbsp;&#847;</div>

  <!-- Email wrapper -->
  <table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%" style="background-color:${PX.bg};">
    <tr>
      <td align="center" style="padding:40px 16px;">

        <!-- Container -->
        <table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%" style="max-width:560px;">

          <!-- Logo header -->
          <tr>
            <td align="center" style="padding-bottom:28px;">
              <a href="https://engganyo.com" target="_blank" style="display:inline-block;text-decoration:none;">
                <img src="https://engganyo.com/brand/logo-badge-256.png"
                     alt="Engganyo"
                     width="48"
                     height="48"
                     style="display:block;border:0;height:auto;" />
              </a>
              <p style="margin:12px 0 0;font-size:11px;color:${PX.dim};font-family:${PX.mono};letter-spacing:2px;text-transform:uppercase;">ENGGANYO</p>
            </td>
          </tr>

          <!-- Card body -->
          <tr>
            <td style="background:${PX.card};border:3px solid ${PX.border};">
              ${content}
            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td align="center" style="padding-top:28px;">
              <p style="margin:0 0 6px;font-size:12px;color:${PX.dim};line-height:1.6;">
                You received this email because you have an account at
                <a href="https://engganyo.com" style="color:${PX.brand};text-decoration:none;">engganyo.com</a>
              </p>
              <p style="margin:0;font-size:11px;color:${PX.dim};font-family:${PX.mono};letter-spacing:1px;">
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

export function verificationEmailTemplate(verifyUrl: string): string {
  const content = `
    <!-- Top accent bar -->
    <table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%">
      <tr>
        <td style="background:${PX.brand};height:6px;"></td>
      </tr>
    </table>

    <!-- Body content -->
    <table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%">
      <tr>
        <td style="padding:40px 40px 0;">
          ${pixelTag('@', PX.brand)}
          <h1 style="margin:20px 0 8px;font-size:24px;font-weight:700;color:${PX.text};line-height:1.3;font-family:${PX.mono};">
            VERIFY YOUR EMAIL
          </h1>
          <p style="margin:0;font-size:15px;color:${PX.muted};line-height:1.7;">
            Welcome to Engganyo. You are one step away from growing your audience.
            Click the button below to verify your email and activate your account.
          </p>
        </td>
      </tr>
      <tr>
        <td style="padding:32px 40px;">
          ${ctaButton(verifyUrl, 'Verify Email &raquo;', PX.brand)}
        </td>
      </tr>
      <tr>
        <td style="padding:0 40px 24px;">
          <table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%">
            <tr>
              <td style="border-top:2px solid ${PX.border};padding-top:24px;">
                <p style="margin:0 0 8px;font-size:12px;color:${PX.dim};font-family:${PX.mono};">
                  BUTTON NOT WORKING? PASTE THIS LINK:
                </p>
                <p style="margin:0;font-size:12px;word-break:break-all;">
                  <a href="${verifyUrl}" style="color:${PX.brand};text-decoration:none;">${verifyUrl}</a>
                </p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
      <tr>
        <td style="padding:0 40px 32px;">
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
    <!-- Top accent bar -->
    <table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%">
      <tr>
        <td style="background:${PX.gold};height:6px;"></td>
      </tr>
    </table>

    <!-- Body content -->
    <table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%">
      <tr>
        <td style="padding:40px 40px 0;">
          ${pixelTag('*', PX.gold)}
          <h1 style="margin:20px 0 8px;font-size:24px;font-weight:700;color:${PX.text};line-height:1.3;font-family:${PX.mono};">
            RESET YOUR PASSWORD
          </h1>
          <p style="margin:0;font-size:15px;color:${PX.muted};line-height:1.7;">
            We received a request to reset the password for your Engganyo account.
            Click the button below to choose a new password.
          </p>
        </td>
      </tr>
      <tr>
        <td style="padding:32px 40px;">
          ${ctaButton(resetUrl, 'Reset Password &raquo;', PX.gold)}
        </td>
      </tr>
      <tr>
        <td style="padding:0 40px 24px;">
          <table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%">
            <tr>
              <td style="border-top:2px solid ${PX.border};padding-top:24px;">
                <p style="margin:0 0 8px;font-size:12px;color:${PX.dim};font-family:${PX.mono};">
                  BUTTON NOT WORKING? PASTE THIS LINK:
                </p>
                <p style="margin:0;font-size:12px;word-break:break-all;">
                  <a href="${resetUrl}" style="color:${PX.brand};text-decoration:none;">${resetUrl}</a>
                </p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
      <tr>
        <td style="padding:0 40px 32px;">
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
      ${statCell('XP Earned', xpEarned, '#8b5cf6', 'right')}
      ${statCell('In Progress', tasksInProgress, '#06b6d4', 'left')}
    </tr>
    <tr><td colspan="2" style="height:16px;"></td></tr>`
    : '';

  const extraStatsRow2 = (totalTasksCompleted > 0 || weeklyRank > 0 || allTimeRank > 0 || streak > 0)
    ? `<tr>
      ${statCell('Total Completed', totalTasksCompleted, '#ec4899', 'right')}
      ${statCell('Current Streak', `${streak}d`, '#f97316', 'left')}
    </tr>
    <tr><td colspan="2" style="height:16px;"></td></tr>`
    : '';

  const rankSection = (weeklyRank > 0 || allTimeRank > 0)
    ? `<tr>
      <td style="padding:0 40px 24px;">
        <table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%" style="background:${PX.panel};border:2px solid ${PX.border};">
          <tr>
            <td style="padding:16px 20px;">
              <p style="margin:0 0 10px;font-size:12px;color:${PX.muted};line-height:1.5;font-family:${PX.mono};text-transform:uppercase;letter-spacing:0.1em;">Leaderboard Rankings</p>
              <table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%">
                <tr>
                  <td width="50%" style="padding-right:8px;">
                    <p style="margin:0 0 2px;font-size:11px;color:${PX.dim};text-transform:uppercase;letter-spacing:0.1em;font-family:${PX.mono};">Weekly</p>
                    <p style="margin:0;font-size:20px;font-weight:700;color:#10b981;font-family:${PX.mono};">#${weeklyRank}</p>
                  </td>
                  <td width="50%" style="padding-left:8px;">
                    <p style="margin:0 0 2px;font-size:11px;color:${PX.dim};text-transform:uppercase;letter-spacing:0.1em;font-family:${PX.mono};">All-Time</p>
                    <p style="margin:0;font-size:20px;font-weight:700;color:${PX.brand};font-family:${PX.mono};">#${allTimeRank}</p>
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
    <!-- Top accent bar -->
    <table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%">
      <tr>
        <td style="background:#10b981;height:6px;"></td>
      </tr>
    </table>

    <!-- Body content -->
    <table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%">
      <tr>
        <td style="padding:40px 40px 0;">
          ${pixelTag('#', '#10b981')}
          <h1 style="margin:20px 0 8px;font-size:24px;font-weight:700;color:${PX.text};line-height:1.3;font-family:${PX.mono};">
            YOUR WEEKLY DIGEST
          </h1>
          <p style="margin:0;font-size:15px;color:${PX.muted};line-height:1.7;">
            Hi ${username}, here is what happened on Engganyo this week (${weekStart} - ${weekEnd}).
          </p>
        </td>
      </tr>
      <tr>
        <td style="padding:32px 40px;">
          <!-- Stats grid -->
          <table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%">
            <tr>
              ${statCell('Tasks Completed', tasksCompleted, '#10b981', 'right')}
              ${statCell('Credits Earned', creditsEarned, PX.brand, 'left')}
            </tr>
            <tr><td colspan="2" style="height:16px;"></td></tr>
            <tr>
              ${statCell('Current Balance', currentBalance, PX.gold, 'right')}
              ${statCell('New Campaigns', newCampaigns, '#f59e0b', 'left')}
            </tr>
            <tr><td colspan="2" style="height:16px;"></td></tr>
            ${extraStatsRow1}
            ${extraStatsRow2}
          </table>
        </td>
      </tr>
      ${rankSection}
      <tr>
        <td style="padding:0 40px 32px;">
          <table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%" style="background:${PX.panel};border:2px solid ${PX.border};">
            <tr>
              <td align="center" style="padding:20px;">
                ${ctaButton('https://engganyo.com/dashboard', 'Go to Dashboard &raquo;', PX.brand)}
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  `;

  return baseLayout(content, `Your Engganyo weekly digest: ${tasksCompleted} tasks, ${creditsEarned} credits earned.`);
}

export function twoFactorEmailTemplate(code: string): string {
  const content = `
    <!-- Top accent bar -->
    <table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%">
      <tr>
        <td style="background:${PX.brand};height:6px;"></td>
      </tr>
    </table>

    <!-- Body content -->
    <table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%">
      <tr>
        <td style="padding:40px 40px 0;">
          ${pixelTag('#', PX.brand)}
          <h1 style="margin:20px 0 8px;font-size:24px;font-weight:700;color:${PX.text};line-height:1.3;font-family:${PX.mono};">
            YOUR SIGN-IN CODE
          </h1>
          <p style="margin:0;font-size:15px;color:${PX.muted};line-height:1.7;">
            Use the code below to complete your sign-in to Engganyo.
            This code expires in <strong style="color:${PX.text};">10 minutes</strong>.
          </p>
        </td>
      </tr>
      <tr>
        <td style="padding:32px 40px;">
          <table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%"
                 style="background:${PX.panel};border:3px solid ${PX.border};">
            <tr>
              <td align="center" style="padding:32px 20px;">
                <p style="margin:0 0 10px;font-size:12px;color:${PX.dim};letter-spacing:0.1em;text-transform:uppercase;font-family:${PX.mono};">Verification code</p>
                <p style="margin:0;font-size:44px;font-weight:700;color:${PX.text};letter-spacing:10px;font-family:${PX.mono};">${code}</p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
      <tr>
        <td style="padding:0 40px 40px;">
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
    amber: '#f59e0b',
    rose:  '#f43f5e',
  };

  const t = themeColors[theme] ?? PX.brand;
  const ctaBlock = ctaLabel && ctaUrl
    ? `<tr>
        <td align="center" style="padding:0 40px 32px;">
          ${ctaButton(ctaUrl, ctaLabel, t)}
        </td>
      </tr>`
    : '';

  const content = `
    <!-- Top accent bar -->
    <table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%">
      <tr>
        <td style="background:${t};height:6px;"></td>
      </tr>
    </table>

    <!-- Body content -->
    <table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%">
      <tr>
        <td style="padding:40px 40px 24px;">
          ${pixelTag('!', t)}
          <h1 style="margin:20px 0 12px;font-size:24px;font-weight:700;color:${PX.text};line-height:1.3;font-family:${PX.mono};text-transform:uppercase;">
            ${title}
          </h1>
        </td>
      </tr>
      <tr>
        <td style="padding:0 40px 32px;">
          <div style="font-size:15px;color:${PX.muted};line-height:1.8;">
            ${bodyHtml}
          </div>
        </td>
      </tr>
      ${ctaBlock}
      <tr>
        <td style="padding:0 40px 40px;">
          ${noteBox(
            `This is a system-generated email from Engganyo. Do not reply to this address. ` +
            `For assistance, visit our Help Center or contact support through the platform.`,
          )}
        </td>
      </tr>
    </table>
  `;

  return baseLayout(content, title);
}
