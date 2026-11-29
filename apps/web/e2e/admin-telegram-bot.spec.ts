import { expect, test, type APIRequestContext } from '@playwright/test';
import { totpCodeStable } from './totp';

const API = process.env.E2E_API_URL ?? 'http://localhost:3001/api';
const EMAIL = process.env.E2E_SUPER_ADMIN_EMAIL ?? 'e2esuperadmin@engganyo.com';
const PASSWORD = process.env.E2E_SUPER_ADMIN_PASSWORD ?? 'E2eSuperAdmin@123';
const BOT_KEY = process.env.E2E_TELEGRAM_BOT_SERVICE_KEY ?? 'e2e-telegram-service-key';

let adminToken = '';
let adminUser: any = null;

function unwrap(body: any) {
  return body?.data ?? body;
}

function resultFor(type: string): Record<string, unknown> {
  if (type === 'ANNOUNCEMENT_OPTIONS_GET') {
    return {
      bots: [
        { botId: 999, label: '@E2eMainBot (main)' },
        { botId: 202, label: '@E2eCloneBot' },
      ],
      groups: [{ chatId: -1001, title: 'E2E Main Group', memberCount: 42, botId: 999 }],
      channels: [{ chatId: -2002, title: 'E2E Clone Channel', memberCount: 500, botId: 202 }],
      everyChoices: [1, 2, 3, 5, 10, 20],
      mediaTypes: ['animation', 'audio', 'document', 'photo', 'video'],
    };
  }
  if (type === 'ANNOUNCEMENT_CREATE') return { announcementId: 9, created: true };
  if (type === 'ANNOUNCEMENT_GET')
    return {
      announcement: {
        id: 77,
        active: true,
        groupsMode: false,
        mentionEvery: 1,
        bots: ['all'],
        selectedGroups: [],
        selectedUsers: [],
        message: { text: 'Seeded hello', buttons: '', media: null },
      },
    };
  if (type === 'ANNOUNCEMENT_DELIVERY_GET')
    return {
      delivery: {
        announcementId: 9,
        exists: true,
        sent: 3,
        failed: 0,
        shown: 1,
        lastAt: 1770000000,
        jobs: [{ status: 'done', targetsOk: 3, targetsBad: 0 }],
        webRun: { status: 'done' },
      },
    };
  return { ok: true };
}

async function completeBotCommands(request: APIRequestContext, expectedType?: string) {
  const headers = { 'x-telegram-bot-key': BOT_KEY };
  let sawCommand = false;
  let quietRounds = 0;
  for (let round = 0; round < 30; round += 1) {
    const claim = await request.post(`${API}/telegram/bot/admin-commands/claim`, {
      headers,
      data: { workerId: 'playwright-bot', limit: 10 },
    });
    expect(claim.ok()).toBeTruthy();
    const commands = unwrap(await claim.json()).commands ?? [];
    if (!commands.length) {
      if (sawCommand) {
        quietRounds += 1;
        // The page polls a finished command every 1.2s before queuing the next
        // step of a chained flow, so a couple of quiet rounds is not enough.
        if (quietRounds >= 10) return;
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
      continue;
    }
    sawCommand = true;
    quietRounds = 0;
    for (const command of commands) {
      const done = await request.post(`${API}/telegram/bot/admin-commands/complete`, {
        headers,
        data: {
          commandId: command.commandId,
          claimToken: command.claimToken,
          result: resultFor(command.type),
        },
      });
      expect(done.ok()).toBeTruthy();
    }
  }
  throw new Error(`No bot command was claimable${expectedType ? ` for ${expectedType}` : ''}`);
}

async function seedDirectory(request: APIRequestContext) {
  const headers = { 'x-telegram-bot-key': BOT_KEY };
  const sweep = `e2e-${Date.now()}`;
  const post = async (path: string, data: unknown) => {
    const res = await request.post(`${API}/telegram/bot/${path}`, { headers, data });
    expect(res.ok(), await res.text()).toBeTruthy();
  };
  const main = { botLabel: '@E2eMainBot (main)', isMain: true };
  const clone = { botLabel: '@E2eCloneBot', isMain: false };
  await post('directory/sync', {
    kind: 'bots',
    sweep,
    rows: [
      {
        botId: 999,
        label: '@E2eMainBot (main)',
        isMain: true,
        active: true,
        userCount: 2,
        groupCount: 1,
        channelCount: 0,
      },
      {
        botId: 202,
        label: '@E2eCloneBot',
        isMain: false,
        active: true,
        ownerId: 101,
        ownerLabel: '@ada',
        userCount: 1,
        groupCount: 1,
        channelCount: 1,
      },
    ],
  });
  await post('directory/sync', {
    kind: 'users',
    sweep,
    rows: [
      {
        botId: 999,
        userId: 101,
        ...main,
        firstName: 'Ada',
        lastName: 'Lovelace',
        username: 'ada',
        lang: 'en',
        started: true,
        seenAt: 1770000300,
      },
      {
        botId: 999,
        userId: 102,
        ...main,
        firstName: 'Bob',
        lastName: 'Builder',
        username: 'bob',
        lang: 'tl',
        started: true,
        seenAt: 1770000200,
      },
      {
        botId: 202,
        userId: 101,
        ...clone,
        firstName: 'Ada',
        lastName: 'Lovelace',
        username: 'ada',
        lang: 'en',
        started: true,
        seenAt: 1770000100,
      },
      {
        botId: 999,
        userId: 103,
        ...main,
        firstName: 'Eve',
        lastName: 'Vil',
        username: 'eve',
        lang: 'en',
        started: false,
        seenAt: 1770000050,
      },
      {
        botId: 999,
        userId: 104,
        ...main,
        firstName: 'Mallory',
        lastName: 'Ghost',
        username: 'mallory',
        lang: 'en',
        started: false,
        seenAt: 1770000040,
      },
    ],
  });
  await post('directory/sync', {
    kind: 'chats',
    sweep,
    rows: [
      {
        botId: 999,
        chatId: -1001,
        ...main,
        title: 'E2E Main Group',
        type: 'supergroup',
        memberCount: 42,
        active: true,
        banned: false,
        seenAt: 1770000000,
      },
      {
        botId: 202,
        chatId: -1002,
        ...clone,
        title: 'E2E Clone Group',
        type: 'group',
        memberCount: 7,
        active: true,
        banned: false,
        seenAt: 1770000000,
      },
      {
        botId: 202,
        chatId: -2002,
        ...clone,
        title: 'E2E Clone Channel',
        type: 'channel',
        memberCount: 500,
        active: true,
        banned: false,
        seenAt: 1770000000,
      },
      {
        botId: 999,
        chatId: -1003,
        ...main,
        title: 'E2E Removed Group',
        type: 'group',
        memberCount: 9,
        active: false,
        banned: false,
        seenAt: 1770000000,
      },
    ],
  });
  await post('directory/sync', {
    kind: 'blocklist',
    sweep,
    rows: [
      {
        userId: 103,
        reason: 'spam',
        until: 0,
        firstName: 'Eve',
        username: 'eve',
        createdAt: 1770000000,
      },
    ],
  });
  await post('directory/sync', {
    kind: 'state',
    sweep,
    rows: [{ reduced: false, whitelist: ['example.com'] }],
  });
  await post('directory/sync', {
    kind: 'announcements',
    sweep,
    rows: [
      {
        id: 77,
        snippet: 'Seeded hello',
        hasMedia: false,
        hasButtons: false,
        audience: { bots: 'all' },
        sent: 2,
        failed: 0,
        active: true,
        createdAt: 1770000000,
        lastAt: 1770000000,
      },
    ],
  });
  for (const kind of ['bots', 'users', 'chats', 'blocklist', 'state', 'announcements']) {
    await post('directory/finish', { kind, sweep });
  }
}

async function expectCommandsDone(request: APIRequestContext, types: string[]) {
  const list = await request.get(`${API}/admin/telegram-bot/commands?limit=100`, {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  expect(list.ok()).toBeTruthy();
  const items = unwrap(await list.json()).items ?? [];
  for (const type of types) {
    expect(
      items.some((item: any) => item.type === type && item.status === 'DONE'),
      type,
    ).toBeTruthy();
  }
  return items;
}

test.describe('admin telegram bot control center', () => {
  test.use({ storageState: { cookies: [], origins: [] } });
  test.describe.configure({ mode: 'serial' });

  test.beforeAll(async ({ request }) => {
    const login = await request.post(`${API}/auth/login`, {
      data: { emailOrUsername: EMAIL, password: PASSWORD },
    });
    expect(login.ok()).toBeTruthy();
    let body = await login.json();
    const twoFactorToken = body.data?.twoFactorToken ?? body.twoFactorToken;
    if ((body.data?.requiresTwoFactor ?? body.requiresTwoFactor) && twoFactorToken) {
      const verify = await request.post(`${API}/auth/2fa/verify`, {
        data: {
          twoFactorToken,
          code: await totpCodeStable(process.env.E2E_ADMIN_TOTP_SECRET ?? ''),
          method: 'totp',
        },
      });
      expect(verify.ok()).toBeTruthy();
      body = await verify.json();
    }
    const token = body.data?.accessToken ?? body.accessToken;
    expect(token).toBeTruthy();
    adminToken = token;
    const me = await request.get(`${API}/auth/me`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(me.ok()).toBeTruthy();
    adminUser = (await me.json()).data;
    expect(adminUser.role).toBe('SUPER_ADMIN');
  });

  test.beforeEach(async ({ page }) => {
    await page.addInitScript(
      ([t, u]) => {
        localStorage.setItem('access_token', t);
        localStorage.setItem(
          'engganyo-auth',
          JSON.stringify({
            state: { accessToken: t, isAuthenticated: true, adminPin: null, user: u },
            version: 0,
          }),
        );
      },
      [adminToken, adminUser],
    );
  });

  test('four sections render and DB-backed tables show synced data without bot calls', async ({
    page,
    request,
  }) => {
    test.setTimeout(120_000);
    await seedDirectory(request);
    await page.goto('/admin/telegram-bot');
    await expect(page.getByRole('heading', { name: 'Telegram Bot Admin' })).toBeVisible();

    for (const tab of ['Announcements', 'Access Control', 'System', 'Command Log']) {
      await expect(page.getByRole('tab', { name: tab })).toBeVisible();
    }
    for (const gone of [
      'Overview',
      'Clone Bots',
      'Groups',
      'Audience',
      'Start Studio',
      'Mention Mode',
      'Owner Settings',
    ]) {
      await expect(page.getByRole('tab', { name: gone })).toHaveCount(0);
    }

    // Announcements is the default section and reads the inventory from Postgres.
    await expect(
      page.getByRole('heading', { name: 'New announcement' }),
    ).toBeVisible();
    await expect(page.getByText('Seeded hello').first()).toBeVisible();
    await expect(page.getByText('#77').first()).toBeVisible();

    // Access Control tables come straight from the mirrored database.
    await page.getByRole('tab', { name: 'Access Control' }).click();
    await expect(page.getByRole('heading', { name: 'Global blocklist' })).toBeVisible();
    const blockedRow = page.getByRole('row').filter({ hasText: '103' }).filter({ hasText: 'spam' });
    await expect(blockedRow).toContainText('spam');
    await expect(page.getByRole('heading', { name: 'Global whitelist' })).toBeVisible();
    // The People table lists everyone with a per-row action and reachability tags.
    await expect(page.getByRole('heading', { name: 'People' })).toBeVisible();
    const peopleRow = page.getByRole('row').filter({ hasText: 'Bob Builder' });
    await expect(peopleRow).toBeVisible();
    await expect(peopleRow.getByRole('button', { name: 'Block' })).toBeVisible();
    await expect(page.getByRole('row').filter({ hasText: 'Mallory' })).toContainText(
      'Unavailable: blocked or deleted the bot',
    );
    await expect(page.getByRole('row').filter({ hasText: 'Eve Vil' })).toContainText('Blocked');
    await expect(page.getByRole('row').filter({ hasText: 'example.com' })).toBeVisible();

    // System reads the mirrored state row.
    await page.getByRole('tab', { name: 'System' }).click();
    await expect(page.getByRole('heading', { name: 'System' })).toBeVisible();
    await expect(page.getByText('Normal mode')).toBeVisible();
    await expect(page.getByRole('row').filter({ hasText: 'Reduced mode' })).toBeVisible();
    await expect(page.getByRole('row').filter({ hasText: 'Whitelist entries' })).toContainText(
      '1',
    );

    // Command log is a table of every bridge command.
    await page.getByRole('tab', { name: 'Command Log' }).click();
    await expect(page.getByRole('heading', { name: 'Command log' })).toBeVisible();
    await expect(
      page.getByRole('columnheader', { name: 'Type' }),
    ).toBeVisible();
  });

  test('composer picks people and groups, formats, attaches, creates and sends', async ({
    page,
    request,
  }) => {
    test.setTimeout(120_000);
    await seedDirectory(request);
    await page.goto('/admin/telegram-bot');
    await page.getByRole('tab', { name: 'Announcements' }).click();

    // The composer asks the bot once for option lists; the fake bot answers.
    await completeBotCommands(request, 'ANNOUNCEMENT_OPTIONS_GET');

    // Owners-only audience shows the owner tag table.
    await page.getByRole('radio', { name: /Bot owners only/ }).click();
    const ownerRow = page.getByRole('row').filter({ hasText: '@E2eCloneBot' });
    await expect(ownerRow).toContainText('@ada');

    // Custom audience exposes the live directory.
    await page.getByRole('radio', { name: /Choose specific/ }).click();
    const dir = page.getByRole('region', { name: 'Bot audience directory' });
    await expect(dir.getByText(/Live/).first()).toBeVisible();
    const tbody = dir.locator('tbody');
    await expect(tbody.getByText('@E2eMainBot (main)').first()).toBeVisible();
    await expect(tbody.getByText('@E2eCloneBot').first()).toBeVisible();
    await expect(tbody.getByText(/Owner: @ada/).first()).toBeVisible();

    const rowOf = (text: string) => dir.getByRole('row').filter({ hasText: text });
    await expect(rowOf('Ada Lovelace').first()).toBeVisible();
    await expect(rowOf('Bob Builder')).toBeVisible();
    // Unreachable people are tagged with the reason instead of being silently dropped.
    await expect(rowOf('Mallory Ghost')).toContainText('Unavailable: blocked or deleted the bot');
    await dir.getByLabel('Search').fill('bob');
    await expect(rowOf('Ada Lovelace')).toHaveCount(0);
    await dir.getByLabel('Search').fill('');
    await expect(rowOf('Ada Lovelace').first()).toBeVisible();

    await dir.getByRole('tab', { name: /^People/ }).click();
    await dir.getByRole('button', { name: /Select all .* matching/ }).click();
    await expect(dir.getByText('Selected all 3 matching people.')).toBeVisible();

    await dir.getByRole('tab', { name: /Channels, view only/ }).click();
    await expect(dir.getByText('E2E Clone Channel')).toBeVisible();
    await expect(dir.getByRole('checkbox', { name: /Select E2E Clone Channel/ })).toHaveCount(0);

    await dir.getByRole('tab', { name: /^Groups/ }).click();
    // A group the bot was removed from is tagged and cannot be picked.
    await expect(rowOf('E2E Removed Group')).toContainText('Unavailable: bot removed');
    await expect(dir.getByLabel('Select E2E Removed Group')).toBeDisabled();
    await dir.getByLabel('Select E2E Main Group').check();

    await page.locator('#ann-text').fill('Hello team');
    await page.locator('#ann-text').selectText();
    await page.getByRole('button', { name: 'Bold', exact: true }).click();
    await expect(page.locator('#ann-text')).toHaveValue('<b>Hello team</b>');
    await expect(page.getByLabel('Message preview').locator('strong')).toHaveText('Hello team');
    await page.locator('#ann-text').fill('<b>open');
    await expect(page.getByRole('alert').filter({ hasText: 'never closed' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Create Announcement' })).toHaveCount(0);
    await page.locator('#ann-text').fill('<b>Hello team</b>');

    await page.locator('#ann-file').setInputFiles({
      name: 'promo.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4 e2e'),
    });
    await expect(page.getByText(/Attached: promo\.pdf/)).toBeVisible({ timeout: 15000 });
    await expect(page.locator('#ann-media-type')).toHaveValue('document');

    await page.getByText('More options').click();
    await page.getByLabel('Show in groups with /mentionall').check();

    await page.getByRole('button', { name: 'Create Announcement' }).click();
    await page.getByRole('button', { name: 'Confirm Create' }).click();
    await completeBotCommands(request, 'ANNOUNCEMENT_CREATE');
    await expect(page.getByText('"announcementId": 9')).toBeVisible({ timeout: 10000 });

    await page.getByRole('button', { name: 'Send Now to private chats' }).first().click();
    await page.getByRole('button', { name: 'Confirm Send' }).first().click();
    await completeBotCommands(request, 'ANNOUNCEMENT_SEND_NOW');
    await expect(page.getByText(/Delivery progress/)).toBeVisible({ timeout: 15000 });

    const items = await expectCommandsDone(request, [
      'ANNOUNCEMENT_CREATE',
      'ANNOUNCEMENT_SEND_NOW',
    ]);
    const created = items.find(
      (item: any) => item.type === 'ANNOUNCEMENT_CREATE' && item.status === 'DONE',
    );
    expect(created?.params?.mentionEnabled).toBe(true);
    expect(created?.params?.text).toBe('<b>Hello team</b>');
    expect(created?.params?.mediaType).toBe('document');
    expect(String(created?.params?.attachmentId)).toMatch(/^[a-z0-9]{20,40}$/);
    expect(created?.params?.groups).toEqual([-1001]);
    expect(created?.params?.users).toEqual(['202:101', '999:101', '999:102']);
    expect(created?.params?.bots).toEqual([]);
    expect(created?.params).not.toHaveProperty('channels');
  });

  test('owners-only audience sends picks for every clone owner', async ({ page, request }) => {
    test.setTimeout(120_000);
    await seedDirectory(request);
    await page.goto('/admin/telegram-bot');
    await completeBotCommands(request, 'ANNOUNCEMENT_OPTIONS_GET');

    await page.getByRole('radio', { name: /Bot owners only/ }).click();
    await page.locator('#ann-text').fill('Owner ping');
    await page.getByRole('button', { name: 'Create Announcement' }).click();
    await page.getByRole('button', { name: 'Confirm Create' }).click();
    await completeBotCommands(request, 'ANNOUNCEMENT_CREATE');
    await expect(page.getByText('"announcementId": 9')).toBeVisible({ timeout: 10000 });

    const items = await expectCommandsDone(request, ['ANNOUNCEMENT_CREATE']);
    const created = items.find(
      (item: any) => item.type === 'ANNOUNCEMENT_CREATE' && item.status === 'DONE',
    );
    expect(created?.params?.users).toEqual(['202:101']);
    expect(created?.params?.bots).toEqual([]);
    expect(created?.params?.groups).toEqual([]);
  });

  test('blocklist, whitelist and system controls complete through the bridge', async ({
    page,
    request,
  }) => {
    test.setTimeout(120_000);
    await seedDirectory(request);
    await page.goto('/admin/telegram-bot');
    await page.getByRole('tab', { name: 'Access Control' }).click();

    // The mirrored blocklist row's Unblock opens a confirm row underneath;
    // the action inside arms first, then needs the final confirm.
    const blockedRow = page.getByRole('row').filter({ hasText: '103' }).filter({ hasText: 'spam' });
    await blockedRow.getByRole('button', { name: 'Unblock' }).click();
    const unblockRow = page
      .getByRole('row')
      .filter({ hasText: 'Removes this person from the global blocklist' });
    await unblockRow.getByRole('button', { name: 'Unblock' }).click();
    await page.getByRole('button', { name: 'Confirm Unblock' }).click();
    await completeBotCommands(request, 'BLOCKLIST_REMOVE');

    // Adding a new blocked user needs an id, a reason and a duration.
    await page.locator('#block-user-id').fill('555');
    await page.locator('#block-reason').fill('e2e block');
    await page.getByRole('button', { name: 'Block this user' }).click();
    await page.getByRole('button', { name: 'Confirm Block' }).click();
    await completeBotCommands(request, 'BLOCKLIST_ADD');

    // Whitelist add goes through the same confirm flow.
    await page.locator('#whitelist-add').fill('trusted.com');
    await page.getByRole('button', { name: 'Add entry' }).click();
    await page.getByRole('button', { name: 'Confirm Add' }).click();
    await completeBotCommands(request, 'WHITELIST_UPDATE');

    await page.getByRole('tab', { name: 'System' }).click();
    await page.getByRole('button', { name: 'Turn reduced mode on' }).click();
    await page.getByRole('button', { name: 'Confirm Change' }).click();
    await completeBotCommands(request, 'SYSTEM_SET_REDUCED');
    await page.getByRole('button', { name: 'Clear caches' }).click();
    await page.getByRole('button', { name: 'Confirm Clear' }).click();
    await completeBotCommands(request, 'SYSTEM_CLEAR_CACHES');

    const items = await expectCommandsDone(request, [
      'BLOCKLIST_REMOVE',
      'BLOCKLIST_ADD',
      'WHITELIST_UPDATE',
      'SYSTEM_SET_REDUCED',
      'SYSTEM_CLEAR_CACHES',
    ]);
    const blocked = items.find(
      (item: any) => item.type === 'BLOCKLIST_ADD' && item.status === 'DONE',
    );
    expect(blocked?.params?.userId).toBe(555);
    expect(blocked?.params?.reason).toBe('e2e block');
    const whitelist = items.find(
      (item: any) => item.type === 'WHITELIST_UPDATE' && item.status === 'DONE',
    );
    expect(whitelist?.params?.entries).toEqual(['example.com', 'trusted.com']);
  });

  test('editing a synced announcement loads it through the bridge and saves', async ({
    page,
    request,
  }) => {
    test.setTimeout(120_000);
    await seedDirectory(request);
    await page.goto('/admin/telegram-bot');
    await completeBotCommands(request, 'ANNOUNCEMENT_OPTIONS_GET');

    const row = page.getByRole('row').filter({ hasText: 'Seeded hello' });
    await row.getByRole('button', { name: 'Edit' }).click();
    await completeBotCommands(request, 'ANNOUNCEMENT_GET');
    await expect(
      page.getByRole('heading', { name: 'Edit announcement #77' }),
    ).toBeVisible({ timeout: 15000 });
    await expect(page.locator('#ann-text')).toHaveValue('Seeded hello');

    await page.locator('#ann-text').fill('Edited text');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await completeBotCommands(request);
    await expect(page.getByRole('heading', { name: 'New announcement' })).toBeVisible({
      timeout: 15000,
    });

    await expectCommandsDone(request, [
      'ANNOUNCEMENT_UPDATE_CONTENT',
      'ANNOUNCEMENT_SET_AUDIENCE',
      'ANNOUNCEMENT_SET_MENTION',
    ]);
  });

  test('the platform refuses channel announcements and a malformed pick', async ({ request }) => {
    const headers = { Authorization: `Bearer ${adminToken}` };
    const channel = await request.post(`${API}/admin/telegram-bot/commands`, {
      headers,
      data: {
        type: 'ANNOUNCEMENT_CREATE',
        params: { text: 'x', bots: [202], groups: [], channels: [-2002] },
        requestKey: `e2e-channel-${Date.now()}`,
      },
    });
    expect(channel.status()).toBe(400);
    expect(await channel.text()).toContain('channels are never announced to');
    const badPick = await request.post(`${API}/admin/telegram-bot/commands`, {
      headers,
      data: {
        type: 'ANNOUNCEMENT_CREATE',
        params: { text: 'x', bots: [], groups: [], users: ['not-a-pick'] },
        requestKey: `e2e-pick-${Date.now()}`,
      },
    });
    expect(badPick.status()).toBe(400);
  });
});
