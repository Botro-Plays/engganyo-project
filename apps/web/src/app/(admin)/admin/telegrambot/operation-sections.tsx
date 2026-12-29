'use client';

import { useEffect, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Ban, Loader2, Send, Settings2, ShieldCheck, Trash2, Users } from 'lucide-react';
import { apiClient, getApiErrorMessage } from '@/lib/api';
import { MutationControl, OperationCard, TextNumberInput, positiveInt, useCommand } from './operations';
import { DataTable, RowAction, type DataRow } from './data-table';

function fmtUnix(value: unknown): string {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? new Date(n * 1000).toLocaleString() : 'Never';
}

function fmtDate(value: string | null | undefined): string {
  return value ? new Date(value).toLocaleString() : 'Not yet';
}

function SyncStamp({ value }: { value: string | null | undefined }) {
  return (
    <p className="text-xs text-sc-dim">
      Last bot sync: {value ? fmtDate(value) : 'waiting for first sync'}.
    </p>
  );
}

function RemoveBlockEntry({ userId, onDone }: { userId: string; onDone: () => void }) {
  return (
    <MutationControl
      type="BLOCKLIST_REMOVE"
      params={{ userId: Number(userId) }}
      label="Unblock"
      confirmLabel="Confirm Unblock"
      description="Removes this person from the global blocklist on the bot."
      onDone={onDone}
    />
  );
}

function AddBlockEntry({ userId, onDone }: { userId: string; onDone: () => void }) {
  return (
    <MutationControl
      type="BLOCKLIST_ADD"
      params={{ userId: Number(userId) }}
      label="Block"
      confirmLabel="Confirm Block"
      description="Blocks this person from every bot until you unblock them."
      dangerous
      onDone={onDone}
    />
  );
}

function PeopleCard({ blockedIds, reload }: { blockedIds: Set<string>; reload: () => void }) {
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [acting, setActing] = useState<string | null>(null);
  const limit = 25;

  useEffect(() => {
    const t = setTimeout(() => setQ(search.trim()), 250);
    return () => clearTimeout(t);
  }, [search]);
  useEffect(() => setPage(1), [q]);

  const people = useQuery({
    queryKey: ['admin', 'telegram-bot', 'directory', 'users', { q, page, limit }],
    queryFn: async () =>
      (
        await apiClient.get('admin/telegram-bot/directory/users', {
          params: { q: q || undefined, page, limit },
        })
      ).data.data as {
        total: number;
        rows: Array<{
          key: string;
          botLabel: string;
          isMain: boolean;
          userId: string;
          firstName: string | null;
          lastName: string | null;
          username: string | null;
          started: boolean;
          seenAt: string;
        }>;
      },
    refetchInterval: 5000,
    placeholderData: keepPreviousData,
  });

  const total = people.data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / limit));

  return (
    <OperationCard
      icon={Users}
      title="People"
      description="Search a person, then Block or Unblock from their row."
    >
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <input
          aria-label="Search people"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search name, @username, or user ID"
          className="min-h-10 w-full max-w-sm rounded-lg border border-surface-border bg-surface-hover px-3 py-2 text-sm text-sc-text focus:outline-none focus:ring-2 focus:ring-brand-500"
        />
        <span className="text-xs text-sc-dim">
          {total} {total === 1 ? 'person' : 'people'}
        </span>
      </div>
      {people.isLoading ? (
        <div className="flex items-center gap-2 text-sm text-sc-muted">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading people.
        </div>
      ) : people.error ? (
        <p role="alert" className="text-sm text-red-300">
          {getApiErrorMessage(people.error)}
        </p>
      ) : (
        <DataTable
          minTableWidth="min-w-[520px]"
          headers={[
            'User',
            { label: 'User ID', className: 'hidden md:table-cell' },
            { label: 'Bot', className: 'hidden lg:table-cell' },
            'Status',
            'Action',
          ]}
          empty="No people match. The bot lists everyone it has seen within a few seconds."
          rows={(people.data?.rows ?? []).map((r): DataRow => {
            const blocked = blockedIds.has(r.userId);
            const open = acting === r.key;
            return {
              cells: [
                <span key="n" className="text-sc-text">
                  {[r.firstName, r.lastName].filter(Boolean).join(' ') || '(no name)'}
                  {r.username ? (
                    <span className="ml-1 text-xs text-sc-dim">@{r.username}</span>
                  ) : null}
                </span>,
                <code key="id">{r.userId}</code>,
                <span key="b">
                  {r.botLabel}{' '}
                  <span
                    className={`ml-1 rounded px-1.5 py-0.5 text-[10px] ${r.isMain ? 'bg-brand-500/20 text-brand-200' : 'bg-surface-hover text-sc-dim'}`}
                  >
                    {r.isMain ? 'Main' : 'Clone'}
                  </span>
                </span>,
                blocked ? (
                  <span key="s" className="rounded bg-red-500/15 px-1.5 py-0.5 text-[10px] font-medium text-red-200">
                    Blocked
                  </span>
                ) : r.started ? (
                  'Active'
                ) : (
                  <span key="s" className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-200">
                    Unavailable: blocked or deleted the bot
                  </span>
                ),
                blocked ? (
                  <RowAction
                    key="a"
                    label="Unblock"
                    icon={<Ban className="h-3.5 w-3.5" aria-hidden="true" />}
                    active={open}
                    onClick={() => setActing(open ? null : r.key)}
                  />
                ) : (
                  <RowAction
                    key="a"
                    label="Block"
                    icon={<Ban className="h-3.5 w-3.5" aria-hidden="true" />}
                    danger
                    active={open}
                    onClick={() => setActing(open ? null : r.key)}
                  />
                ),
              ],
              detail: open
                ? blocked
                  ? <RemoveBlockEntry userId={r.userId} onDone={() => { setActing(null); reload(); }} />
                  : <AddBlockEntry userId={r.userId} onDone={() => { setActing(null); reload(); }} />
                : undefined,
            };
          })}
        />
      )}
      {pages > 1 && (
        <div className="mt-3 flex items-center gap-3 text-xs text-sc-muted">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => setPage((p) => p - 1)}
            className="rounded-lg border border-surface-border px-2 py-1 disabled:opacity-40"
          >
            Previous
          </button>
          <span>
            Page {page} of {pages}
          </span>
          <button
            type="button"
            disabled={page >= pages}
            onClick={() => setPage((p) => p + 1)}
            className="rounded-lg border border-surface-border px-2 py-1 disabled:opacity-40"
          >
            Next
          </button>
        </div>
      )}
    </OperationCard>
  );
}

export function AccessControlSection() {
  const blocklist = useQuery({
    queryKey: ['admin', 'telegram-bot', 'blocklist'],
    queryFn: async () =>
      (
        await apiClient.get('admin/telegram-bot/blocklist')
      ).data.data as {
        entries: Array<{
          userId: string;
          reason: string | null;
          until: number;
          createdAt: string;
          firstName: string | null;
          username: string | null;
        }>;
        total: number;
        syncedAt: string | null;
      },
    refetchInterval: 5000,
  });
  const state = useQuery({
    queryKey: ['admin', 'telegram-bot', 'state'],
    queryFn: async () =>
      (
        await apiClient.get('admin/telegram-bot/state')
      ).data.data as { reduced: boolean; whitelist: string[]; syncedAt: string | null },
    refetchInterval: 5000,
  });

  const [userIdText, setUserIdText] = useState('');
  const [reason, setReason] = useState('');
  const [days, setDays] = useState('0');
  const [importText, setImportText] = useState('');
  const [newWhitelist, setNewWhitelist] = useState('');
  const [removing, setRemoving] = useState<string | null>(null);
  const [removingEntry, setRemovingEntry] = useState<string | null>(null);

  const addUserId = positiveInt(userIdText);
  const importIds = importText
    .split(/[\s,]+/)
    .map((v) => v.trim())
    .filter(Boolean)
    .map(Number)
    .filter((v) => Number.isSafeInteger(v) && v > 0);
  const whitelist = state.data?.whitelist ?? [];
  const whitelistNext = [...whitelist, newWhitelist.trim()].filter(Boolean);

  const blockedIds = new Set((blocklist.data?.entries ?? []).map((e) => e.userId));

  const reload = () => {
    void blocklist.refetch();
    void state.refetch();
  };

  return (
    <div className="space-y-6">
      <OperationCard
        icon={Ban}
        title="Global blocklist"
        description="People blocked from every bot."
      >
        <SyncStamp value={blocklist.data?.syncedAt} />
        <div className="mt-3">
          {blocklist.isLoading ? (
            <div className="flex items-center gap-2 text-sm text-sc-muted">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading the blocklist.
            </div>
          ) : blocklist.error ? (
            <p role="alert" className="text-sm text-red-300">
              {getApiErrorMessage(blocklist.error)}
            </p>
          ) : (
            <DataTable
              minTableWidth="min-w-[600px]"
              headers={[
                'User',
                'Name',
                'Reason',
                { label: 'Blocked on', className: 'hidden lg:table-cell' },
                { label: 'Expires', className: 'hidden md:table-cell' },
                'Action',
              ]}
              empty="Nobody is blocked right now."
              rows={(blocklist.data?.entries ?? []).map((entry): DataRow => {
                const open = removing === entry.userId;
                return {
                  cells: [
                    <code key="id">{entry.userId}</code>,
                    entry.firstName || entry.username
                      ? `${entry.firstName ?? ''} ${entry.username ? `@${entry.username}` : ''}`.trim()
                      : '-',
                    entry.reason ?? '-',
                    fmtDate(entry.createdAt),
                    fmtUnix(entry.until),
                    <RowAction
                      key="btn"
                      label="Unblock"
                      icon={<Trash2 className="h-3.5 w-3.5" aria-hidden="true" />}
                      danger
                      active={open}
                      onClick={() => setRemoving(open ? null : entry.userId)}
                    />,
                  ],
                  detail: open ? (
                    <RemoveBlockEntry
                      userId={entry.userId}
                      onDone={() => {
                        setRemoving(null);
                        reload();
                      }}
                    />
                  ) : undefined,
                };
              })}
            />
          )}
        </div>
        <div className="mt-4 grid gap-3 rounded-lg border border-surface-border p-3 md:grid-cols-4">
          <TextNumberInput
            id="block-user-id"
            label="Telegram user ID"
            value={userIdText}
            onChange={setUserIdText}
            placeholder="123456789"
          />
          <div>
            <label htmlFor="block-reason" className="block text-xs font-medium text-sc-dim">
              Reason
            </label>
            <input
              id="block-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value.slice(0, 300))}
              placeholder="Spam, abuse, ..."
              className="mt-1 min-h-10 w-full rounded-lg border border-surface-border bg-surface-hover px-3 py-2 text-sm text-sc-text focus:outline-none focus:ring-2 focus:ring-brand-500"
            />
          </div>
          <TextNumberInput
            id="block-days"
            label="Days (0 = forever)"
            value={days}
            onChange={setDays}
            placeholder="0"
          />
          <div className="flex items-end">
            {addUserId !== null ? (
              <MutationControl
                type="BLOCKLIST_ADD"
                params={{
                  userId: addUserId,
                  reason: reason.trim() || undefined,
                  durationSeconds: positiveInt(days) ? positiveInt(days)! * 86400 : 0,
                }}
                label="Block this user"
                confirmLabel="Confirm Block"
                description="Blocks this person from every bot."
                dangerous
                onDone={reload}
              />
            ) : (
              <p className="pb-2 text-xs text-sc-dim">Enter a Telegram user ID to block.</p>
            )}
          </div>
        </div>
        <details className="mt-3 rounded-lg border border-surface-border p-3">
          <summary className="cursor-pointer text-sm text-sc-muted">
            Import many user IDs at once
          </summary>
          <div className="mt-3 space-y-3">
            <textarea
              aria-label="User IDs to import"
              value={importText}
              onChange={(e) => setImportText(e.target.value.slice(0, 20000))}
              rows={3}
              placeholder="One ID per line, or separated by spaces or commas"
              className="w-full rounded-lg border border-surface-border bg-surface-hover px-3 py-2 font-mono text-sm text-sc-text focus:outline-none focus:ring-2 focus:ring-brand-500"
            />
            {importIds.length > 0 && (
              <MutationControl
                type="BLOCKLIST_IMPORT"
                params={{ userIds: importIds }}
                label={`Import ${importIds.length} ${importIds.length === 1 ? 'person' : 'people'}`}
                confirmLabel="Confirm Import"
                description="Blocks every listed user ID."
                dangerous
                onDone={reload}
              />
            )}
          </div>
        </details>
      </OperationCard>

      <PeopleCard blockedIds={blockedIds} reload={reload} />

      <OperationCard
        icon={ShieldCheck}
        title="Global whitelist"
        description="Entries that skip the blocklist check."
      >
        <SyncStamp value={state.data?.syncedAt} />
        <div className="mt-3">
          <DataTable
            headers={['Entry', 'Action']}
            empty="The whitelist is empty."
            rows={whitelist.map((entry): DataRow => {
              const open = removingEntry === entry;
              return {
                cells: [
                  <code key="e">{entry}</code>,
                  <RowAction
                    key="w"
                    label="Remove"
                    icon={<Trash2 className="h-3.5 w-3.5" aria-hidden="true" />}
                    danger
                    active={open}
                    onClick={() => setRemovingEntry(open ? null : entry)}
                  />,
                ],
                detail: open ? (
                  <MutationControl
                    type="WHITELIST_UPDATE"
                    params={{ entries: whitelist.filter((v) => v !== entry) }}
                    label={`Remove "${entry}"`}
                    confirmLabel="Confirm Remove"
                    description="Removes this entry from the whitelist on the bot."
                    onDone={() => {
                      setRemovingEntry(null);
                      reload();
                    }}
                  />
                ) : undefined,
              };
            })}
          />
        </div>
        <div className="mt-4 flex flex-wrap items-end gap-3">
          <div className="min-w-40 flex-1">
            <label htmlFor="whitelist-add" className="block text-xs font-medium text-sc-dim">
              Add an entry
            </label>
            <input
              id="whitelist-add"
              value={newWhitelist}
              onChange={(e) => setNewWhitelist(e.target.value.slice(0, 200))}
              placeholder="user id or handle"
              className="mt-1 min-h-10 w-full rounded-lg border border-surface-border bg-surface-hover px-3 py-2 text-sm text-sc-text focus:outline-none focus:ring-2 focus:ring-brand-500"
            />
          </div>
          {newWhitelist.trim() && (
            <MutationControl
              type="WHITELIST_UPDATE"
              params={{ entries: whitelistNext }}
              label="Add entry"
              confirmLabel="Confirm Add"
              description="Saves the whitelist with this entry added."
              onDone={() => {
                setNewWhitelist('');
                reload();
              }}
            />
          )}
          {whitelist.length > 0 && (
            <MutationControl
              type="WHITELIST_CLEAR"
              label="Clear whitelist"
              confirmLabel="Confirm Clear"
              description="Removes every whitelist entry from the bot."
              dangerous
              onDone={reload}
            />
          )}
        </div>
      </OperationCard>
    </div>
  );
}


function SocialPostSendCard() {
  const cmd = useCommand();
  const [chatId, setChatId] = useState('');
  const [text, setText] = useState('');
  const [mediaUrl, setMediaUrl] = useState('');
  const ready = chatId.trim().length > 0 && text.trim().length > 0;
  const done = cmd.command?.status === 'DONE';
  const result = cmd.command?.result as { messageId?: number } | undefined;

  return (
    <OperationCard
      icon={Send}
      title="Channel Post Test"
      description="Send a Social Studio style post to a channel or group the bot administers. The same command the scheduler uses."
    >
      <div className="grid gap-3 md:grid-cols-2">
        <div>
          <label htmlFor="social-chat-id" className="block text-xs font-medium text-sc-dim">
            Chat or channel id
          </label>
          <input
            id="social-chat-id"
            value={chatId}
            onChange={(e) => setChatId(e.target.value)}
            placeholder="-1001234567890 or @handle"
            className="mt-1 w-full rounded-lg border border-surface-border bg-surface-hover px-3 py-2 text-sm text-sc-text focus:outline-none focus:ring-2 focus:ring-brand-500"
          />
        </div>
        <div>
          <label htmlFor="social-media-url" className="block text-xs font-medium text-sc-dim">
            Image URL (optional)
          </label>
          <input
            id="social-media-url"
            value={mediaUrl}
            onChange={(e) => setMediaUrl(e.target.value)}
            placeholder="https://..."
            className="mt-1 w-full rounded-lg border border-surface-border bg-surface-hover px-3 py-2 text-sm text-sc-text focus:outline-none focus:ring-2 focus:ring-brand-500"
          />
        </div>
      </div>
      <div>
        <label htmlFor="social-post-text" className="block text-xs font-medium text-sc-dim">
          Post text
        </label>
        <textarea
          id="social-post-text"
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={3}
          maxLength={4096}
          placeholder="What should the bot post?"
          className="mt-1 w-full rounded-lg border border-surface-border bg-surface-hover px-3 py-2 text-sm text-sc-text focus:outline-none focus:ring-2 focus:ring-brand-500"
        />
      </div>
      <div className="flex items-center gap-3">
        <button
          type="button"
          disabled={!ready || cmd.pending}
          onClick={() =>
            cmd.run('SOCIAL_POST_SEND', {
              chatId: chatId.trim(),
              text: text.trim(),
              mediaUrls: mediaUrl.trim().startsWith('https://') ? [mediaUrl.trim()] : [],
            })
          }
          className="inline-flex items-center gap-2 rounded-lg bg-brand-600 px-3 py-2 text-sm font-medium text-white hover:bg-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-400 disabled:opacity-50"
        >
          {cmd.pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
          Send Test Post
        </button>
        {done && (
          <p className="text-xs text-green-300">
            Delivered{result?.messageId != null ? ` (message ${result.messageId})` : ''}.
          </p>
        )}
        {cmd.error && <p role="alert" className="text-xs text-red-300">{cmd.error}</p>}
      </div>
    </OperationCard>
  );
}

function SocialAdminChatsCard() {
  const cmd = useCommand();
  const [userId, setUserId] = useState('');
  const ready = /^\d+$/.test(userId.trim());
  const done = cmd.command?.status === 'DONE';
  const result = cmd.command?.result as
    | { chats?: Array<{ chatId: string; title: string; type: string; memberCount: number }> }
    | undefined;

  return (
    <OperationCard
      icon={Send}
      title="Admin Chat Lookup"
      description="List the groups and channels where a Telegram user id is an admin and the bot is active. The same command Social Studio uses after a user logs in with Telegram."
    >
      <div>
        <label htmlFor="social-tg-user-id" className="block text-xs font-medium text-sc-dim">
          Telegram user id
        </label>
        <input
          id="social-tg-user-id"
          value={userId}
          onChange={(e) => setUserId(e.target.value)}
          placeholder="1003886243881"
          className="mt-1 w-full rounded-lg border border-surface-border bg-surface-hover px-3 py-2 text-sm text-sc-text focus:outline-none focus:ring-2 focus:ring-brand-500"
        />
      </div>
      <div className="flex items-center gap-3">
        <button
          type="button"
          disabled={!ready || cmd.pending}
          onClick={() => cmd.run('SOCIAL_TG_CHATS', { telegramUserId: Number(userId.trim()) })}
          className="inline-flex items-center gap-2 rounded-lg bg-brand-600 px-3 py-2 text-sm font-medium text-white hover:bg-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-400 disabled:opacity-50"
        >
          {cmd.pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
          List Admin Chats
        </button>
        {done && (
          <p className="text-xs text-green-300">
            {result?.chats?.length ?? 0} chat{(result?.chats?.length ?? 0) === 1 ? '' : 's'} found.
          </p>
        )}
        {cmd.error && <p role="alert" className="text-xs text-red-300">{cmd.error}</p>}
      </div>
    </OperationCard>
  );
}

export function SystemSection() {
  const state = useQuery({
    queryKey: ['admin', 'telegram-bot', 'state'],
    queryFn: async () =>
      (
        await apiClient.get('admin/telegram-bot/state')
      ).data.data as { reduced: boolean; whitelist: string[]; syncedAt: string | null },
    refetchInterval: 5000,
  });
  const reduced = state.data?.reduced ?? false;

  return (
    <>
    <OperationCard
      icon={Settings2}
      title="System"
      description="Bot runtime controls."
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SyncStamp value={state.data?.syncedAt} />
        <span
          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold ${
            reduced
              ? 'border-amber-500/30 bg-amber-500/10 text-amber-200'
              : 'border-green-500/30 bg-green-500/10 text-green-200'
          }`}
        >
          <ShieldCheck className="h-3.5 w-3.5" />
          {reduced ? 'Reduced mode ON' : 'Normal mode'}
        </span>
      </div>
      <DataTable
        headers={['Setting', 'Value']}
        empty="No state synced yet."
        rows={[
          ['Reduced mode', reduced ? 'On (limited features)' : 'Off'],
          ['Whitelist entries', String(state.data?.whitelist.length ?? 0)],
        ]}
      />
      <div className="mt-4 grid gap-3 md:grid-cols-3">
        <MutationControl
          type="SYSTEM_SET_REDUCED"
          params={{ enabled: !reduced }}
          label={reduced ? 'Turn reduced mode off' : 'Turn reduced mode on'}
          confirmLabel="Confirm Change"
          description="Reduced mode trims non-essential bot work when the server is under load."
          onDone={() => void state.refetch()}
        />
        <MutationControl
          type="SYSTEM_CLEAR_CACHES"
          label="Clear caches"
          confirmLabel="Confirm Clear"
          description="Drops cached data in the bot so it rebuilds from scratch."
        />
        <MutationControl
          type="SYSTEM_DB_BACKUP_TO_OWNERS"
          label="Backup database to owners"
          confirmLabel="Confirm Backup"
          description="Sends a copy of the bot database to the configured owner private chats."
          dangerous
        />
      </div>
    </OperationCard>
    <SocialPostSendCard />
    <SocialAdminChatsCard />
    </>
  );
}
