'use client';

import { useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AudienceSelectionProvider } from './audience-directory';
import {
  AlertCircle,
  Bot,
  ListOrdered,
  Loader2,
  Megaphone,
  RefreshCw,
  Settings2,
  ShieldCheck,
} from 'lucide-react';
import { apiClient, getApiErrorMessage } from '@/lib/api';
import { useAuthStore } from '@/store/auth.store';
import { AccessControlSection, SystemSection } from './operation-sections';
import { AnnouncementComposer, AnnouncementInventory } from './announcement-composer';

type CommandStatus = 'PENDING' | 'CLAIMED' | 'DONE' | 'FAILED' | 'DEAD';

interface BotCommand {
  id: string;
  requestKey: string;
  type: string;
  status: CommandStatus;
  params: Record<string, unknown>;
  result: any;
  error: string | null;
  attempts: number;
  workerId: string | null;
  createdAt: string;
  updatedAt: string;
  claimedAt: string | null;
  completedAt: string | null;
}

interface CommandListResponse {
  items: BotCommand[];
  total: number;
  limit: number;
  offset: number;
}

type SectionKey = 'announcements' | 'access' | 'system' | 'commands';

const sections: Array<{ key: SectionKey; label: string; icon: typeof Bot }> = [
  { key: 'announcements', label: 'Announcements', icon: Megaphone },
  { key: 'access', label: 'Access Control', icon: ShieldCheck },
  { key: 'system', label: 'System', icon: Settings2 },
  { key: 'commands', label: 'Command Log', icon: ListOrdered },
];

function fmtDate(value: string | null | undefined): string {
  return value ? new Date(value).toLocaleString() : 'Not yet';
}

function statusClass(status: CommandStatus): string {
  if (status === 'DONE') return 'bg-green-500/10 text-green-300 border-green-500/20';
  if (status === 'FAILED' || status === 'DEAD')
    return 'bg-red-500/10 text-red-300 border-red-500/20';
  if (status === 'CLAIMED') return 'bg-amber-500/10 text-amber-300 border-amber-500/20';
  return 'bg-blue-500/10 text-blue-300 border-blue-500/20';
}

function StatusBadge({ status }: { status: CommandStatus }) {
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold ${statusClass(status)}`}
    >
      {status}
    </span>
  );
}

type TableColumn = string | { label: string; className?: string };

const columnLabel = (col: TableColumn) => (typeof col === 'string' ? col : col.label);
const columnClass = (col: TableColumn) => (typeof col === 'string' ? '' : (col.className ?? ''));

function SimpleTable({
  headers,
  rows,
  empty,
}: {
  headers: TableColumn[];
  rows: ReactNode[][];
  empty: string;
}) {
  return (
    <div className="overflow-x-auto rounded-lg border border-surface-border">
      <table className="w-full divide-y divide-surface-border text-sm">
        <thead className="bg-surface-hover/50">
          <tr>
            {headers.map((h) => (
              <th
                key={columnLabel(h)}
                className={`px-3 py-2 text-left text-xs font-semibold uppercase tracking-wide text-sc-dim ${columnClass(h)}`}
              >
                {columnLabel(h)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-surface-border">
          {rows.length ? (
            rows.map((row, index) => (
              <tr key={index}>
                {row.map((cell, cellIndex) => (
                  <td
                    key={cellIndex}
                    className={`break-words px-3 py-2 align-top text-sc-muted ${columnClass(headers[cellIndex] ?? '')}`}
                  >
                    {cell}
                  </td>
                ))}
              </tr>
            ))
          ) : (
            <tr>
              <td colSpan={headers.length} className="px-3 py-6 text-center text-sm text-sc-dim">
                {empty}
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

function AnnouncementsSection() {
  const [editing, setEditing] = useState<{ id: number; announcement: any } | null>(null);
  return (
    <AudienceSelectionProvider>
      <div className="space-y-5">
        <AnnouncementComposer editing={editing} onEditDone={() => setEditing(null)} />
        <AnnouncementInventory
          onEdit={(id, announcement) => setEditing({ id, announcement })}
        />
      </div>
    </AudienceSelectionProvider>
  );
}

function CommandLogSection() {
  const list = useQuery({
    queryKey: ['admin', 'telegram-bot', 'commands'],
    queryFn: async () => {
      const res = await apiClient.get('admin/telegram-bot/commands?limit=50');
      return res.data.data as CommandListResponse;
    },
    refetchInterval: 10000,
  });
  return (
    <section className="card-glass rounded-xl border border-surface-border p-5">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-sc-text">Command log</h2>
          <p className="mt-1 text-sm text-sc-muted">
            Every request this panel sends to the bot, audited in the platform database. The table
            refreshes every 10 seconds.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void list.refetch()}
          className="rounded-lg border border-surface-border p-2 text-sc-muted hover:bg-surface-hover hover:text-sc-text focus:outline-none focus:ring-2 focus:ring-brand-500"
          aria-label="Refresh command log"
        >
          <RefreshCw
            className={`h-4 w-4 ${list.isFetching ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
        </button>
      </div>
      <div className="mt-5" aria-live="polite">
        {list.isLoading ? (
          <div className="flex items-center gap-2 text-sm text-sc-muted">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading command log.
          </div>
        ) : list.error ? (
          <div
            role="alert"
            className="rounded-lg border border-red-500/20 bg-red-500/10 p-3 text-sm text-red-200"
          >
            {getApiErrorMessage(list.error)}
          </div>
        ) : (
          <SimpleTable
            headers={[
              'Type',
              'Status',
              'Attempts',
              'Created',
              { label: 'Completed', className: 'hidden md:table-cell' },
              { label: 'Error', className: 'hidden lg:table-cell' },
            ]}
            empty="No Telegram bot commands have been created yet."
            rows={(list.data?.items ?? []).map((item) => [
              <code key="t">{item.type}</code>,
              <StatusBadge key="s" status={item.status} />,
              item.attempts,
              fmtDate(item.createdAt),
              fmtDate(item.completedAt),
              item.error ?? '-',
            ])}
          />
        )}
      </div>
    </section>
  );
}

export default function TelegramBotAdminPage() {
  const { user } = useAuthStore();
  const [section, setSection] = useState<SectionKey>('announcements');
  const isSuperAdmin = user?.role === 'SUPER_ADMIN';

  if (!isSuperAdmin) {
    return (
      <div className="flex flex-col items-center justify-center py-24 text-center">
        <AlertCircle className="mb-3 h-10 w-10 text-red-500/60" aria-hidden="true" />
        <p className="text-sm text-sc-muted">
          Telegram bot administration is restricted to Super Admins only.
        </p>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-7xl">
      <div className="mb-6">
        <h1 className="flex items-center gap-2 text-xl font-bold text-sc-text">
          <Bot className="h-5 w-5 text-brand-400" aria-hidden="true" />
          Telegram Bot Admin
        </h1>
        <p className="mt-1 max-w-3xl text-sm text-sc-muted">
          Send announcements, manage the blocklist, and control the bot runtime. All bot info is
          mirrored in the platform database, so this page loads fast and the bot does less work.
        </p>
      </div>

      <div
        className="mb-6 flex flex-wrap gap-2 pb-1"
        role="tablist"
        aria-label="Telegram bot admin sections"
      >
        {sections.map((item) => {
          const active = section === item.key;
          return (
            <button
              key={item.key}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setSection(item.key)}
              className={`inline-flex shrink-0 items-center gap-2 rounded-lg border px-3 py-2 text-sm transition-colors focus:outline-none focus:ring-2 focus:ring-brand-500 ${
                active
                  ? 'border-brand-500/30 bg-brand-500/15 text-brand-200'
                  : 'border-surface-border text-sc-muted hover:bg-surface-hover hover:text-sc-text'
              }`}
            >
              <item.icon className="h-4 w-4" aria-hidden="true" />
              {item.label}
            </button>
          );
        })}
      </div>

      {section === 'announcements' && <AnnouncementsSection />}
      {section === 'access' && <AccessControlSection />}
      {section === 'system' && <SystemSection />}
      {section === 'commands' && <CommandLogSection />}
    </div>
  );
}
