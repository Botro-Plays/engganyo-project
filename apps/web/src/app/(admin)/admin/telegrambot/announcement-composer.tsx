'use client';

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Archive,
  ArrowDown,
  ArrowUp,
  Bold,
  Code2,
  Eye,
  FileUp,
  Italic,
  Link2,
  Loader2,
  Megaphone,
  Pencil,
  Plus,
  Quote,
  RotateCcw,
  Search,
  SendHorizonal,
  Strikethrough,
  Trash2,
  Underline,
  X,
} from 'lucide-react';
import { apiClient, getApiErrorMessage } from '@/lib/api';
import {
  parseTelegramHtml,
  telegramHtmlProblems,
  wrapSelection,
  type TgNode,
} from '@/lib/telegram-html';
import {
  AudienceDirectory,
  selectionPayload,
  useAudienceSelection,
} from './audience-directory';
import { MutationControl, OperationCard, useCommand } from './operations';
import { DataTable, RowAction, type DataRow } from './data-table';

function useAnnouncementOptions() {
  const cmd = useCommand();
  return {
    ...cmd,
    load: () => cmd.run('ANNOUNCEMENT_OPTIONS_GET'),
  };
}

function rowsFromButtons(value: string): string[] {
  return value
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
}

function ButtonRowsEditor({
  id,
  value,
  onChange,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const [rows, setRows] = useState(() => rowsFromButtons(value));
  const lastEmitted = useRef(value);
  useEffect(() => {
    if (value === lastEmitted.current) return;
    lastEmitted.current = value;
    setRows(rowsFromButtons(value));
  }, [value]);
  const commit = (next: string[]) => {
    setRows(next);
    const serialized = next
      .map((line) => line.trim())
      .filter(Boolean)
      .join('\n')
      .slice(0, 8000);
    lastEmitted.current = serialized;
    onChange(serialized);
  };
  const move = (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= rows.length) return;
    const next = [...rows];
    [next[index], next[target]] = [next[target], next[index]];
    commit(next);
  };
  return (
    <div className="space-y-2">
      {rows.length ? (
        rows.map((row, index) => (
          <div key={index} className="flex items-center gap-2">
            <input
              id={`${id}-${index}`}
              aria-label={`Button row ${index + 1}`}
              value={row}
              onChange={(event) => {
                const next = [...rows];
                next[index] = event.target.value.slice(0, 500);
                commit(next);
              }}
              placeholder="Label - https://example.com"
              className="min-h-10 flex-1 rounded-lg border border-surface-border bg-surface-hover px-3 py-2 text-sm text-sc-text focus:outline-none focus:ring-2 focus:ring-brand-500"
            />
            <button
              type="button"
              onClick={() => move(index, -1)}
              disabled={index === 0}
              aria-label={`Move button row ${index + 1} up`}
              className="min-h-10 rounded-lg border border-surface-border p-2 text-sc-muted hover:bg-surface-hover hover:text-sc-text focus:outline-none focus:ring-2 focus:ring-brand-500 disabled:opacity-40"
            >
              <ArrowUp className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => move(index, 1)}
              disabled={index === rows.length - 1}
              aria-label={`Move button row ${index + 1} down`}
              className="min-h-10 rounded-lg border border-surface-border p-2 text-sc-muted hover:bg-surface-hover hover:text-sc-text focus:outline-none focus:ring-2 focus:ring-brand-500 disabled:opacity-40"
            >
              <ArrowDown className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => commit(rows.filter((_, rowIndex) => rowIndex !== index))}
              aria-label={`Delete button row ${index + 1}`}
              className="min-h-10 rounded-lg border border-red-500/20 p-2 text-red-300 hover:bg-red-500/10 focus:outline-none focus:ring-2 focus:ring-red-400"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          </div>
        ))
      ) : (
        <p className="rounded-lg border border-dashed border-surface-border p-3 text-xs text-sc-dim">
          No button rows yet.
        </p>
      )}
      <button
        type="button"
        onClick={() => commit([...rows, ''])}
        className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-surface-border px-3 py-2 text-xs text-sc-muted hover:bg-surface-hover hover:text-sc-text focus:outline-none focus:ring-2 focus:ring-brand-500 disabled:opacity-40"
      >
        <Plus className="h-4 w-4" /> Add button row
      </button>
      <p className="text-xs text-sc-dim">
        Use <code>Label - target</code>, where target can be a URL, @username, copy:text,
        share:text, or a bot command. Put several buttons on one row with <code>&amp;&amp;</code>.
        Rows can be edited, moved, or deleted before saving.
      </p>
    </div>
  );
}

const MEDIA_TYPES = ['photo', 'video', 'animation', 'document', 'audio'];
const EVERY_CHOICES = [1, 2, 3, 5, 10, 20];
const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;

type Attachment = { attachmentId: string; filename: string; mimeType: string; size: number };

function mediaTypeFor(mime: string): string {
  if (mime === 'image/gif') return 'animation';
  if (mime.startsWith('image/')) return 'photo';
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  return 'document';
}

function sizeText(bytes: number): string {
  return bytes >= 1024 * 1024
    ? `${(bytes / 1024 / 1024).toFixed(1)} MB`
    : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function renderNodes(nodes: TgNode[], prefix = 'n'): ReactNode[] {
  return nodes.map((node, index) => {
    const key = `${prefix}-${index}`;
    if (node.kind === 'text') return node.text;
    const kids = renderNodes(node.children, key);
    switch (node.tag) {
      case 'b':
        return <strong key={key}>{kids}</strong>;
      case 'i':
        return <em key={key}>{kids}</em>;
      case 'u':
        return <u key={key}>{kids}</u>;
      case 's':
        return <s key={key}>{kids}</s>;
      case 'code':
        return (
          <code key={key} className="rounded bg-surface-hover px-1 text-brand-200">
            {kids}
          </code>
        );
      case 'pre':
        return (
          <pre key={key} className="my-1 overflow-auto rounded bg-surface-hover p-2 text-xs">
            {kids}
          </pre>
        );
      case 'blockquote':
        return (
          <blockquote key={key} className="my-1 border-l-2 border-brand-500/60 pl-2 text-sc-muted">
            {kids}
          </blockquote>
        );
      case 'spoiler':
        return (
          <span
            key={key}
            title="Spoiler: hidden until tapped in Telegram"
            className="rounded bg-sc-dim/60 px-0.5 text-transparent hover:text-sc-text"
          >
            {kids}
          </span>
        );
      case 'a':
        return node.href ? (
          <a
            key={key}
            href={node.href}
            target="_blank"
            rel="noopener noreferrer"
            className="text-brand-300 underline"
          >
            {kids}
          </a>
        ) : (
          <span key={key}>{kids}</span>
        );
      default:
        return <span key={key}>{kids}</span>;
    }
  });
}

function TelegramPreview({
  text,
  buttons,
  media,
}: {
  text: string;
  buttons: string;
  media: { type: string; label: string } | null;
}) {
  const nodes = useMemo(() => parseTelegramHtml(text), [text]);
  return (
    <div
      aria-label="Message preview"
      className="max-w-md rounded-2xl rounded-tl-sm border border-surface-border bg-surface-hover/40 p-3"
    >
      {media && (
        <div className="mb-2 flex items-center gap-2 rounded-lg border border-surface-border bg-surface-hover/60 px-3 py-2 text-xs text-sc-muted">
          <FileUp className="h-4 w-4" aria-hidden="true" />
          <span className="uppercase">{media.type}</span>
          <span className="truncate">{media.label}</span>
        </div>
      )}
      <div className="whitespace-pre-wrap break-words text-sm text-sc-text">
        {text.trim() ? renderNodes(nodes) : <span className="text-sc-dim">No text yet</span>}
      </div>
      {buttons
        .split('\n')
        .filter(Boolean)
        .map((line, rowIndex) => (
          <div key={`${rowIndex}-${line}`} className="mt-2 flex gap-2">
            {line.split('&&').map((cell, cellIndex) => (
              <span
                key={cellIndex}
                className="flex-1 rounded-lg border border-brand-500/30 bg-brand-500/10 px-2 py-1.5 text-center text-xs text-brand-200"
              >
                {cell
                  .split(' - ')[0]
                  .replace(/^#[grp]\s+/, '')
                  .trim()}
              </span>
            ))}
          </div>
        ))}
    </div>
  );
}

function FormattedTextEditor({
  id,
  value,
  onChange,
  rows = 7,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  rows?: number;
}) {
  const ref = useRef<HTMLTextAreaElement | null>(null);
  const problems = useMemo(() => telegramHtmlProblems(value), [value]);
  const apply = (tag: string, attrs = '', placeholder?: string) => {
    const el = ref.current;
    if (!el) return;
    const result = wrapSelection(
      value,
      el.selectionStart,
      el.selectionEnd,
      tag,
      attrs,
      placeholder,
    );
    onChange(result.value.slice(0, 10000));
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(result.start, result.end);
    });
  };
  const link = () => {
    const url = window.prompt('Link address (https://...)', 'https://');
    if (!url) return;
    if (!/^(https?:\/\/|tg:\/\/)[^\s"'<>]+$/i.test(url.trim())) {
      window.alert('The link must start with https:// or tg://');
      return;
    }
    apply('a', `href="${url.trim()}"`, 'link text');
  };
  const tools: Array<[string, ReactNode, () => void]> = [
    ['Bold', <Bold key="b" className="h-4 w-4" />, () => apply('b')],
    ['Italic', <Italic key="i" className="h-4 w-4" />, () => apply('i')],
    ['Underline', <Underline key="u" className="h-4 w-4" />, () => apply('u')],
    ['Strikethrough', <Strikethrough key="s" className="h-4 w-4" />, () => apply('s')],
    ['Spoiler', <Eye key="sp" className="h-4 w-4" />, () => apply('tg-spoiler')],
    ['Code', <Code2 key="c" className="h-4 w-4" />, () => apply('code')],
    ['Quote', <Quote key="q" className="h-4 w-4" />, () => apply('blockquote')],
    ['Link', <Link2 key="l" className="h-4 w-4" />, link],
  ];
  return (
    <div>
      <div role="toolbar" aria-label="Text formatting" className="flex flex-wrap gap-1">
        {tools.map(([label, icon, run]) => (
          <button
            key={label}
            type="button"
            onClick={run}
            aria-label={label}
            title={label}
            className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-lg border border-surface-border text-sc-muted hover:bg-surface-hover hover:text-sc-text focus:outline-none focus:ring-2 focus:ring-brand-500"
          >
            {icon}
          </button>
        ))}
        <button
          type="button"
          onClick={() => apply('pre')}
          aria-label="Code block"
          title="Code block"
          className="inline-flex min-h-10 items-center justify-center rounded-lg border border-surface-border px-2 text-xs text-sc-muted hover:bg-surface-hover hover:text-sc-text focus:outline-none focus:ring-2 focus:ring-brand-500"
        >
          Block
        </button>
      </div>
      <textarea
        id={id}
        ref={ref}
        value={value}
        onChange={(e) => onChange(e.target.value.slice(0, 10000))}
        rows={rows}
        className="mt-2 w-full rounded-lg border border-surface-border bg-surface-hover px-3 py-2 text-sm text-sc-text focus:outline-none focus:ring-2 focus:ring-brand-500"
        placeholder="Write the announcement. Select text, then use the formatting buttons. Emoji and line breaks work like a normal Telegram message."
        aria-invalid={problems.length > 0}
      />
      <div className="mt-1 flex justify-between text-xs text-sc-dim">
        <span>{value.length}/10000</span>
        <span>Variables such as %name% work like in the bot</span>
      </div>
      {problems.length > 0 && (
        <ul role="alert" className="mt-1 space-y-0.5 text-xs text-amber-200">
          {problems.map((problem) => (
            <li key={problem}>{problem}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

function AttachmentPicker({
  mediaType,
  setMediaType,
  mediaUrl,
  setMediaUrl,
  attachment,
  setAttachment,
  idPrefix,
}: {
  mediaType: string;
  setMediaType: (value: string) => void;
  mediaUrl: string;
  setMediaUrl: (value: string) => void;
  attachment: Attachment | null;
  setAttachment: (value: Attachment | null) => void;
  idPrefix: string;
}) {
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const urlValid = !mediaUrl.trim() || mediaUrl.trim().startsWith('https://');
  const upload = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    if (file.size > MAX_UPLOAD_BYTES) {
      setError('That file is larger than 20 MB.');
      return;
    }
    setUploading(true);
    try {
      const form = new FormData();
      form.append('file', file);
      const res = await apiClient.post('admin/telegram-bot/attachments', form, {
        skipRetry: true,
        timeout: 120000,
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      const data = res.data.data as Attachment;
      setAttachment(data);
      setMediaType(mediaTypeFor(data.mimeType));
      setMediaUrl('');
    } catch (e) {
      setError(getApiErrorMessage(e));
    } finally {
      setUploading(false);
    }
  };
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
        <div>
          <label
            htmlFor={`${idPrefix}-media-type`}
            className="block text-xs font-medium text-sc-dim"
          >
            Attachment type
          </label>
          <select
            id={`${idPrefix}-media-type`}
            value={mediaType}
            onChange={(e) => setMediaType(e.target.value)}
            className="mt-1 min-h-10 w-full rounded-lg border border-surface-border bg-surface-hover px-3 py-2 text-sm text-sc-text"
          >
            {MEDIA_TYPES.map((type) => (
              <option key={type} value={type}>
                {type}
              </option>
            ))}
          </select>
        </div>
        <div className="col-span-2">
          <label
            htmlFor={`${idPrefix}-media-url`}
            className="block text-xs font-medium text-sc-dim"
          >
            Or a public HTTPS link
          </label>
          <input
            id={`${idPrefix}-media-url`}
            value={mediaUrl}
            disabled={!!attachment}
            onChange={(e) => setMediaUrl(e.target.value.slice(0, 1500))}
            className="mt-1 min-h-10 w-full rounded-lg border border-surface-border bg-surface-hover px-3 py-2 text-sm text-sc-text focus:outline-none focus:ring-2 focus:ring-brand-500 disabled:opacity-50"
            placeholder="https://example.com/file.pdf"
            aria-invalid={!urlValid}
          />
        </div>
      </div>
      {!urlValid && <p className="text-xs text-amber-200">The link must start with https://.</p>}
      {attachment ? (
        <div className="flex items-center justify-between gap-2 rounded-lg border border-green-500/30 bg-green-500/10 px-3 py-2 text-xs text-green-200">
          <span className="truncate">
            Attached: {attachment.filename} ({sizeText(attachment.size)})
          </span>
          <button
            type="button"
            onClick={() => setAttachment(null)}
            aria-label="Remove attachment"
            className="rounded p-1 hover:bg-green-500/20 focus:outline-none focus:ring-2 focus:ring-green-400"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      ) : (
        <label
          htmlFor={`${idPrefix}-file`}
          className="inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-lg border border-dashed border-surface-border px-3 py-2 text-xs text-sc-muted hover:bg-surface-hover hover:text-sc-text focus-within:ring-2 focus-within:ring-brand-500"
        >
          {uploading ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <FileUp className="h-4 w-4" aria-hidden="true" />
          )}
          {uploading ? 'Uploading…' : 'Attach a file (photo, video, audio, document, up to 20 MB)'}
          <input
            id={`${idPrefix}-file`}
            type="file"
            className="sr-only"
            disabled={uploading}
            onChange={(e) => {
              void upload(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
        </label>
      )}
      {error && (
        <p role="alert" className="text-xs text-red-300">
          {error}
        </p>
      )}
    </div>
  );
}

function AudienceSummary() {
  const { selection } = useAudienceSelection();
  const parts = [
    selection.allBots
      ? 'everyone on every bot'
      : selection.botIds.length
        ? `everyone on ${selection.botIds.length} bot(s)`
        : null,
    selection.userKeys.length ? `${selection.userKeys.length} picked people` : null,
    selection.allGroups
      ? 'every group via /mentionall'
      : selection.groupIds.length
        ? `${selection.groupIds.length} group(s) via /mentionall`
        : null,
  ].filter(Boolean);
  return (
    <div className="rounded-lg border border-surface-border p-3 text-sm" aria-live="polite">
      <p className="text-xs font-medium text-sc-dim">
        Audience (chosen in the Audience directory above)
      </p>
      <p className="mt-1 text-sc-text">
        {parts.length
          ? parts.join(' · ')
          : 'Nobody selected yet. Pick people, bots, or groups above.'}
      </p>
      <p className="mt-1 text-xs text-sc-dim">
        People receive it in private chat from their own bot. Groups only show it after an admin
        uses /mentionall. Channels are never announced to.
      </p>
    </div>
  );
}

function DeliveryProgress({ announcementId }: { announcementId: number }) {
  const cmd = useCommand();
  const [stopped, setStopped] = useState(false);
  const status = cmd.command?.status;
  const delivery = cmd.command?.result?.delivery;
  const job = delivery?.jobs?.[0];
  const finished = job && (job.status === 'done' || job.status === 'failed');
  useEffect(() => {
    if (stopped || cmd.pending) return;
    if (status === 'DONE' && finished) {
      setStopped(true);
      return;
    }
    const t = setTimeout(
      () => cmd.run('ANNOUNCEMENT_DELIVERY_GET', { announcementId }),
      status ? 2500 : 0,
    );
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, cmd.pending, stopped, finished, announcementId]);
  return (
    <div className="rounded-lg border border-surface-border p-3 text-sm" aria-live="polite">
      <p className="font-medium text-sc-text">
        Delivery progress {finished ? '(finished)' : '(updating live)'}
      </p>
      {job ? (
        <p className="mt-1 text-sc-muted">
          Job {job.status}: {job.targetsOk} delivered, {job.targetsBad} failed
          {job.resumed ? ', resumed after a restart' : ''}
        </p>
      ) : (
        <p className="mt-1 text-sc-dim">Waiting for the bot to start the job…</p>
      )}
      {cmd.error && (
        <p role="alert" className="mt-1 text-xs text-red-300">
          {cmd.error}
        </p>
      )}
    </div>
  );
}

function SendMeTest({ payload, mainBotId }: { payload: Record<string, unknown>; mainBotId: number | null }) {
  const create = useCommand();
  const send = useCommand();
  const sendFired = useRef(false);
  const link = useQuery({
    queryKey: ['telegram', 'link-status'],
    queryFn: async () => (await apiClient.get('telegram/linking/status')).data.data,
    staleTime: 60_000,
  });
  const telegramUserId = link.data?.linked?.telegramUserId ?? null;
  const createdId = create.command?.result?.announcementId ?? null;

  useEffect(() => {
    if (sendFired.current || !createdId) return;
    sendFired.current = true;
    send.run('ANNOUNCEMENT_SEND_NOW', { announcementId: createdId });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [createdId]);

  if (link.isLoading) return null;
  if (!telegramUserId) {
    return (
      <p className="text-xs text-sc-dim">
        To receive a test message in Telegram, link your Telegram account first in Settings &gt;
        Connected Accounts, then start the bot once so it can message you.
      </p>
    );
  }
  const busy = create.pending || send.pending;
  return (
    <div className="space-y-2">
      <button
        type="button"
        disabled={busy || mainBotId === null}
        onClick={() => {
          sendFired.current = false;
          create.reset();
          send.reset();
          create.run('ANNOUNCEMENT_CREATE', {
            ...payload,
            bots: [],
            groups: [],
            users: [`${mainBotId}:${telegramUserId}`],
            mentionEnabled: false,
          });
        }}
        className="inline-flex items-center gap-2 rounded-lg border border-surface-border px-4 py-2 text-sm text-sc-muted hover:bg-surface-hover hover:text-sc-text focus:outline-none focus:ring-2 focus:ring-brand-500 disabled:opacity-50"
      >
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <SendHorizonal className="h-4 w-4" />}
        Send me a test
      </button>
      <p className="text-xs text-sc-dim">
        Sends this message to your linked Telegram ({telegramUserId}) from the main bot only. The
        test announcement stays in the delivery inventory.
      </p>
      {(create.error || send.error) && (
        <p role="alert" className="text-xs text-red-300">
          {create.error || send.error}
        </p>
      )}
      {send.command?.status === 'DONE' && (
        <p className="text-xs text-green-300">Test sent - check your Telegram messages.</p>
      )}
    </div>
  );
}

/** Social platforms a campaign can target, for the "create a campaign" nudge. */
const CAMPAIGN_PLATFORMS: Array<{ label: string; task: string }> = [
  { label: 'YouTube', task: 'YOUTUBE_SUBSCRIBE' },
  { label: 'TikTok', task: 'TIKTOK_FOLLOW' },
  { label: 'Instagram', task: 'INSTAGRAM_FOLLOW' },
  { label: 'Twitter / X', task: 'TWITTER_FOLLOW' },
  { label: 'Facebook', task: 'FACEBOOK_PAGE_LIKE' },
  { label: 'Telegram', task: 'TELEGRAM_JOIN_CHANNEL' },
  { label: 'Discord', task: 'DISCORD_JOIN_SERVER' },
  { label: 'Twitch', task: 'TWITCH_FOLLOW' },
  { label: 'Spotify', task: 'SPOTIFY_FOLLOW' },
  { label: 'Website', task: 'WEBSITE_VISIT' },
];

/**
 * Interactive "create a campaign" reminder: pick a platform, paste the link the
 * users should promote, and it writes the reminder text plus a button that
 * deep-links to the site's prefilled create-campaign form.
 */
function CampaignNudge({
  onApply,
}: {
  onApply: (text: string, buttonRow: string) => void;
}) {
  const [platform, setPlatform] = useState(CAMPAIGN_PLATFORMS[0].label);
  const [link, setLink] = useState('');
  const [touched, setTouched] = useState(false);
  const linkValid = /^https?:\/\/\S+$/i.test(link.trim());
  const apply = () => {
    setTouched(true);
    if (!linkValid) return;
    const task = CAMPAIGN_PLATFORMS.find((p) => p.label === platform)?.task ?? 'WEBSITE_VISIT';
    const url = `https://engganyo.com/campaigns?new=1&task=${task}&url=${encodeURIComponent(link.trim())}`;
    const text =
      `Want more people on your <b>${platform}</b>?` +
      `\n\nOpen Engganyo and turn this link into a campaign in seconds:` +
      `\n<a href="${link.trim()}">${link.trim()}</a>` +
      `\n\nTap below - the form is already filled in for you.`;
    onApply(text, `Create your campaign - ${url}`);
  };
  return (
    <div className="rounded-lg border border-brand-500/30 bg-brand-500/5 p-3 space-y-3">
      <p className="text-xs font-medium text-brand-200">
        Campaign nudge: reminds people they can promote their own link on Engganyo.
      </p>
      <div className="grid gap-2 sm:grid-cols-2">
        <div>
          <label htmlFor="nudge-platform" className="block text-xs text-sc-dim">
            Social platform
          </label>
          <select
            id="nudge-platform"
            value={platform}
            onChange={(e) => setPlatform(e.target.value)}
            className="mt-1 min-h-10 w-full rounded-lg border border-surface-border bg-surface-hover px-3 py-2 text-sm text-sc-text"
          >
            {CAMPAIGN_PLATFORMS.map((p) => (
              <option key={p.label} value={p.label}>
                {p.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="nudge-link" className="block text-xs text-sc-dim">
            Example link to promote
          </label>
          <input
            id="nudge-link"
            value={link}
            onChange={(e) => setLink(e.target.value.slice(0, 500))}
            placeholder="https://youtube.com/@yourchannel"
            aria-invalid={touched && !linkValid}
            className="mt-1 min-h-10 w-full rounded-lg border border-surface-border bg-surface-hover px-3 py-2 text-sm text-sc-text focus:outline-none focus:ring-2 focus:ring-brand-500"
          />
        </div>
      </div>
      {touched && !linkValid && (
        <p role="alert" className="text-xs text-amber-200">
          Paste a full link starting with https://
        </p>
      )}
      <button
        type="button"
        onClick={apply}
        className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-brand-500/40 bg-brand-500/10 px-4 py-2 text-sm text-brand-200 hover:bg-brand-500/20 focus:outline-none focus:ring-2 focus:ring-brand-500"
      >
        <Megaphone className="h-4 w-4" aria-hidden="true" /> Fill in the nudge
      </button>
    </div>
  );
}

type AudienceMode = 'everyone' | 'owners' | 'custom';

function audienceText(audience: any): string {
  if (!audience || typeof audience !== 'object') return '-';
  const parts: string[] = [];
  if (audience.bots === 'all') parts.push('everyone on every bot');
  else if (Number(audience.bots) > 0) parts.push(`everyone on ${audience.bots} bot(s)`);
  if (Number(audience.users) > 0) parts.push(`${audience.users} picked people`);
  if (audience.groups === 'all') parts.push('every group via /mentionall');
  else if (Number(audience.groups) > 0) parts.push(`${audience.groups} group(s) via /mentionall`);
  return parts.length ? parts.join(' + ') : 'nobody';
}

export function AnnouncementComposer({
  editing,
  onEditDone,
}: {
  editing: { id: number; announcement: any } | null;
  onEditDone: () => void;
}) {
  const options = useAnnouncementOptions();
  const { selection, setSelection } = useAudienceSelection();
  const [mode, setMode] = useState<AudienceMode>('everyone');
  const [text, setText] = useState('');
  const [buttons, setButtons] = useState('');
  const [mediaType, setMediaType] = useState('photo');
  const [mediaUrl, setMediaUrl] = useState('');
  const [attachment, setAttachment] = useState<Attachment | null>(null);
  const [mentionEnabled, setMentionEnabled] = useState(false);
  const [every, setEvery] = useState(1);
  const [createdId, setCreatedId] = useState<number | null>(null);
  const [sentId, setSentId] = useState<number | null>(null);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const loadOptions = options.load;
  useEffect(() => {
    loadOptions();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const summary = useQuery({
    queryKey: ['admin', 'telegram-bot', 'directory-summary'],
    queryFn: async () =>
      (
        await apiClient.get('admin/telegram-bot/directory/summary')
      ).data.data as {
        bots: Array<{
          botId: string;
          label: string;
          isMain: boolean;
          active: boolean;
          ownerId: string | null;
          ownerLabel: string | null;
        }>;
      },
    refetchInterval: 10000,
  });
  const owners = (summary.data?.bots ?? []).filter((b) => !b.isMain && b.ownerId);

  useEffect(() => {
    if (!editing) return;
    const ann = editing.announcement ?? {};
    const msg = ann.message ?? {};
    setMode('custom');
    setText(msg.text ?? '');
    setButtons(msg.buttons ?? '');
    setAttachment(null);
    setMediaUrl('');
    setMentionEnabled(!!ann.groupsMode);
    setEvery([1, 2, 3, 5, 10, 20].includes(Number(ann.mentionEvery)) ? Number(ann.mentionEvery) : 1);
    const bots = Array.isArray(ann.bots) ? ann.bots : [];
    const groups = Array.isArray(ann.selectedGroups) ? ann.selectedGroups : [];
    const users = Array.isArray(ann.selectedUsers) ? ann.selectedUsers : [];
    setSelection({
      allBots: bots.includes('all'),
      botIds: bots.filter((b: unknown) => b !== 'all').map(Number).filter(Number.isSafeInteger),
      allGroups: groups.includes('all'),
      groupIds: groups
        .filter((g: unknown) => g !== 'all')
        .map(Number)
        .filter((g: number) => Number.isSafeInteger(g) && g !== 0),
      userKeys: users.filter((u: unknown) => typeof u === 'string'),
    });
    setCreatedId(null);
    setSentId(null);
  }, [editing, setSelection]);

  const problems = useMemo(() => telegramHtmlProblems(text), [text]);
  const mediaUrlValid = !mediaUrl.trim() || mediaUrl.trim().startsWith('https://');
  const hasMedia = !!attachment || mediaUrl.trim().length > 0;

  const audiencePayload = useMemo(() => {
    if (mode === 'everyone') return { bots: ['all'], groups: [], users: [] };
    if (mode === 'owners')
      return { bots: [], groups: [], users: owners.map((b) => `${b.botId}:${b.ownerId}`) };
    return selectionPayload(selection);
  }, [mode, owners, selection]);

  const payload = useMemo(
    () => ({
      text,
      buttons,
      mentionEnabled,
      every,
      ...(attachment
        ? { attachmentId: attachment.attachmentId, mediaType }
        : { mediaUrl: mediaUrl.trim(), mediaType }),
      ...audiencePayload,
    }),
    [text, buttons, mediaUrl, mediaType, attachment, mentionEnabled, every, audiencePayload],
  );

  const audience =
    (audiencePayload.bots as unknown[]).length > 0 ||
    (audiencePayload.groups as unknown[]).length > 0 ||
    (audiencePayload.users as unknown[]).length > 0;
  const hasExplicitGroups = selection.allGroups || selection.groupIds.length > 0;
  const canCreate =
    (text.trim().length > 0 || hasMedia) &&
    audience &&
    mediaUrlValid &&
    problems.length === 0 &&
    (!mentionEnabled || hasExplicitGroups);
  const everyChoices: number[] = options.command?.result?.everyChoices ?? EVERY_CHOICES;
  const botsList: Array<{ botId: number; label: string }> = options.command?.result?.bots ?? [];
  const mainBotId =
    botsList.find((b) => /\(main\)\s*$/.test(b.label))?.botId ?? botsList[0]?.botId ?? null;
  const editingId = editing?.id ?? null;

  return (
    <OperationCard
      icon={Megaphone}
      title={editingId !== null ? `Edit announcement #${editingId}` : 'New announcement'}
      description="Write a message, choose who gets it, and send. People get it in private chat from their own bot; groups see it through /mentionall; channels are never messaged."
    >
      <div>
        <span className="block text-xs font-medium text-sc-dim">Who gets it?</span>
        <div className="mt-2 grid gap-2 sm:grid-cols-3" role="radiogroup" aria-label="Audience">
          {(
            [
              ['everyone', 'Everyone', 'All people who wrote to any bot'],
              ['owners', 'Bot owners only', 'People who created a clone bot'],
              ['custom', 'Choose specific', 'Pick people, bots, or groups'],
            ] as Array<[AudienceMode, string, string]>
          ).map(([key, label, hint]) => (
            <button
              key={key}
              type="button"
              role="radio"
              aria-checked={mode === key}
              onClick={() => setMode(key)}
              className={`rounded-lg border p-3 text-left focus:outline-none focus:ring-2 focus:ring-brand-500 ${
                mode === key
                  ? 'border-brand-500/50 bg-brand-500/10'
                  : 'border-surface-border hover:bg-surface-hover'
              }`}
            >
              <p className="text-sm font-medium text-sc-text">{label}</p>
              <p className="mt-0.5 text-xs text-sc-dim">{hint}</p>
            </button>
          ))}
        </div>
        {mode === 'owners' && (
          <div className="mt-2 overflow-x-auto rounded-lg border border-surface-border">
            <table className="w-full min-w-[480px] divide-y divide-surface-border text-sm">
              <thead className="bg-surface-hover/50">
                <tr>
                  <th className="px-3 py-2 text-left text-xs font-semibold uppercase tracking-wide text-sc-dim">
                    Bot
                  </th>
                  <th className="px-3 py-2 text-left text-xs font-semibold uppercase tracking-wide text-sc-dim">
                    Owner
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-border">
                {owners.length ? (
                  owners.map((b) => (
                    <tr key={b.botId}>
                      <td className="px-3 py-2 text-sc-muted">{b.label}</td>
                      <td className="px-3 py-2 text-sc-muted">
                        <span className="inline-flex items-center rounded-full border border-brand-500/30 bg-brand-500/10 px-2 py-0.5 text-xs font-medium text-brand-200">
                          {b.ownerLabel ?? `ID ${b.ownerId}`}
                        </span>
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={2} className="px-3 py-4 text-center text-sm text-sc-dim">
                      {summary.isLoading
                        ? 'Loading bots.'
                        : 'No clone bots have an owner yet.'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
        {mode === 'custom' && (
          <div className="mt-2 space-y-2">
            <AudienceDirectory />
            <AudienceSummary />
          </div>
        )}
      </div>

      <CampaignNudge
        onApply={(t, row) => {
          setText(t);
          setButtons((prev) => (prev.trim() ? `${prev.trimEnd()}\n${row}` : row));
        }}
      />

      <div className="grid gap-4 lg:grid-cols-2">
        <div>
          <label htmlFor="ann-text" className="block text-xs font-medium text-sc-dim">
            Message
          </label>
          <FormattedTextEditor id="ann-text" value={text} onChange={setText} />
        </div>
        <div className="space-y-3">
          <div>
            <p className="mb-1 text-xs font-medium text-sc-dim">Preview</p>
            <TelegramPreview
              text={text}
              buttons={buttons}
              media={
                hasMedia
                  ? { type: mediaType, label: attachment ? attachment.filename : mediaUrl.trim() }
                  : null
              }
            />
          </div>
          <AttachmentPicker
            idPrefix="ann"
            mediaType={mediaType}
            setMediaType={setMediaType}
            mediaUrl={mediaUrl}
            setMediaUrl={setMediaUrl}
            attachment={attachment}
            setAttachment={setAttachment}
          />
        </div>
      </div>

      <details
        className="rounded-lg border border-surface-border p-3"
        open={showAdvanced}
        onToggle={(e) => setShowAdvanced((e.target as HTMLDetailsElement).open)}
      >
        <summary className="cursor-pointer text-sm text-sc-muted">
          More options (buttons under the message)
        </summary>
        <div className="mt-3 space-y-4">
          <div>
            <span id="ann-buttons-label" className="block text-xs font-medium text-sc-dim">
              Button rows
            </span>
            <div aria-labelledby="ann-buttons-label" className="mt-1">
              <ButtonRowsEditor id="ann-buttons" value={buttons} onChange={setButtons} />
            </div>
          </div>
        </div>
      </details>

      <div className="rounded-lg border border-surface-border p-3">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <label className="flex items-center gap-2 text-sm text-sc-muted">
            <input
              type="checkbox"
              checked={mentionEnabled}
              onChange={(e) => setMentionEnabled(e.target.checked)}
              className="h-4 w-4 rounded border-surface-border"
            />
            Also show in groups via /mentionall
          </label>
          {mentionEnabled && (
            <label className="flex items-center gap-2 text-sm text-sc-muted">
              Repeat every
              <select
                value={every}
                onChange={(e) => setEvery(Number(e.target.value))}
                className="rounded-lg border border-surface-border bg-surface-hover px-2 py-1 text-sm text-sc-text"
              >
                {everyChoices.map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
              uses
            </label>
          )}
        </div>
        <p className="mt-1.5 text-xs text-sc-dim">
          {mentionEnabled
            ? 'Plays on the next /mentionall run in each picked group, then repeats on the cadence above. Max one per hour per group.'
            : 'Off: private chats only. On: also queues for /mentionall in the picked groups.'}
        </p>
      </div>

      {editingId !== null ? (
        <div className="flex flex-wrap items-start gap-4">
          <SaveEdits
            announcementId={editingId}
            payload={payload}
            disabled={!canCreate}
            onDone={onEditDone}
          />
          <button
            type="button"
            onClick={onEditDone}
            className="min-h-10 rounded-lg border border-surface-border px-4 py-2 text-sm text-sc-muted hover:bg-surface-hover hover:text-sc-text focus:outline-none focus:ring-2 focus:ring-brand-500"
          >
            Cancel edit
          </button>
        </div>
      ) : (
        <div className="flex flex-wrap items-start gap-4">
          {canCreate ? (
            <MutationControl
              type="ANNOUNCEMENT_CREATE"
              params={payload}
              label="Create Announcement"
              confirmLabel="Confirm Create"
              description="Saves on the bot. The command ID stops duplicates if a send is retried."
              onDone={(result) => {
                if (result?.announcementId) setCreatedId(Number(result.announcementId));
              }}
            />
          ) : (
            <p className="text-xs text-sc-dim">
              {mentionEnabled && !hasExplicitGroups
                ? 'The /mentionall queue needs groups: switch "Who gets it" to "Choose specific" and tick "every group" or pick group names.'
                : 'Write a message or attach a file, and pick who gets it. Groups need "Choose specific" picks.'}
            </p>
          )}
          {(text.trim().length > 0 || hasMedia) && mediaUrlValid && problems.length === 0 && (
            <SendMeTest payload={payload} mainBotId={mainBotId} />
          )}
        </div>
      )}
      {createdId !== null && editingId === null && (
        <div className="space-y-3 rounded-lg border border-green-500/30 bg-green-500/5 p-3">
          <p className="text-sm text-green-200">
            Announcement <code>#{createdId}</code> is saved. Send it now, or find it later in the
            table below.
          </p>
          <MutationControl
            key={createdId}
            type="ANNOUNCEMENT_SEND_NOW"
            params={{ announcementId: createdId }}
            label="Send Now to private chats"
            confirmLabel="Confirm Send"
            description="Delivers to the picked people and bots right away, each from its own bot (main or clone). Groups and channels are not messaged."
            dangerous
            onDone={() => setSentId(createdId)}
          />
          {sentId === createdId && <DeliveryProgress announcementId={createdId} />}
        </div>
      )}
    </OperationCard>
  );
}

function SaveEdits({
  announcementId,
  payload,
  disabled,
  onDone,
}: {
  announcementId: number;
  payload: Record<string, unknown>;
  disabled: boolean;
  onDone: () => void;
}) {
  const content = useCommand();
  const audience = useCommand();
  const mention = useCommand();
  const step = useRef(0);

  useEffect(() => {
    if (step.current === 1 && content.command?.status === 'DONE') {
      step.current = 2;
      audience.run('ANNOUNCEMENT_SET_AUDIENCE', {
        announcementId,
        bots: payload.bots,
        groups: payload.groups,
        users: payload.users,
      });
    }
  }, [content.command?.status, audience, announcementId, payload]);
  useEffect(() => {
    if (step.current === 2 && audience.command?.status === 'DONE') {
      step.current = 3;
      mention.run('ANNOUNCEMENT_SET_MENTION', {
        announcementId,
        enabled: payload.mentionEnabled === true,
        every: payload.every,
      });
    }
  }, [audience.command?.status, mention, announcementId, payload]);
  useEffect(() => {
    if (step.current === 3 && mention.command?.status === 'DONE') onDone();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mention.command?.status]);

  const busy = content.pending || audience.pending || mention.pending;
  const err = content.error || audience.error || mention.error;
  return (
    <div className="space-y-2">
      <button
        type="button"
        disabled={disabled || busy}
        onClick={() => {
          step.current = 1;
          content.run('ANNOUNCEMENT_UPDATE_CONTENT', {
            announcementId,
            text: payload.text,
            buttons: payload.buttons,
            ...(payload.attachmentId
              ? { attachmentId: payload.attachmentId, mediaType: payload.mediaType }
              : { mediaUrl: payload.mediaUrl, mediaType: payload.mediaType }),
          });
        }}
        className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-400 disabled:opacity-50"
      >
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
        Save changes
      </button>
      {err && (
        <p role="alert" className="text-xs text-red-300">
          {err}
        </p>
      )}
    </div>
  );
}

const ANNOUNCEMENT_PAGE = 25;

export function AnnouncementInventory({
  onEdit,
}: {
  onEdit: (id: number, announcement: any) => void;
}) {
  const list = useQuery({
    queryKey: ['admin', 'telegram-bot', 'announcements'],
    queryFn: async () =>
      (
        await apiClient.get('admin/telegram-bot/announcements')
      ).data.data as {
        announcements: Array<{
          id: number;
          snippet: string;
          hasMedia: boolean;
          hasButtons: boolean;
          audience: any;
          sent: number;
          failed: number;
          active: boolean;
          createdAt: string;
          lastAt: string | null;
        }>;
        syncedAt: string | null;
      },
    refetchInterval: 5000,
  });
  const getCmd = useCommand();
  useEffect(() => {
    const ann = getCmd.command?.result?.announcement;
    if (getCmd.command?.status === 'DONE' && ann) onEdit(ann.id, ann);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [getCmd.command?.status]);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [sendId, setSendId] = useState<number | null>(null);
  const [deleteId, setDeleteId] = useState<number | null>(null);
  const all = list.data?.announcements ?? [];
  const needle = search.trim().toLowerCase();
  const filtered = needle
    ? all.filter(
        (ann) =>
          String(ann.id).includes(needle) ||
          (ann.snippet ?? '').toLowerCase().includes(needle) ||
          audienceText(ann.audience).toLowerCase().includes(needle),
      )
    : all;
  const pages = Math.max(1, Math.ceil(filtered.length / ANNOUNCEMENT_PAGE));
  const visible = filtered.slice((page - 1) * ANNOUNCEMENT_PAGE, page * ANNOUNCEMENT_PAGE);

  useEffect(() => setPage(1), [needle]);

  const rows: DataRow[] = visible.map((ann) => {
    const flags = [
      ann.hasMedia ? 'media' : null,
      ann.hasButtons ? 'buttons' : null,
      !ann.active ? 'inactive' : null,
    ].filter(Boolean);
    const detail = sendId === ann.id ? (
      <MutationControl
        type="ANNOUNCEMENT_SEND_NOW"
        params={{ announcementId: ann.id }}
        label={`Send announcement #${ann.id} again`}
        confirmLabel="Confirm Send"
        description={
          ann.audience?.mention
            ? `Resends to the private audience only. Groups already get this on the /mentionall rounds (every ${ann.audience?.every ?? 1}).`
            : `Delivers to ${audienceText(ann.audience)} again, each person from their own bot.`
        }
        dangerous
        onDone={() => {
          setSendId(null);
          void list.refetch();
        }}
      />
    ) : deleteId === ann.id ? (
      <MutationControl
        type="ANNOUNCEMENT_DELETE"
        params={{ announcementId: ann.id }}
        label={`Delete announcement #${ann.id}`}
        confirmLabel="Confirm Delete"
        description="Deactivates this announcement on the bot. It stays here marked inactive."
        dangerous
        onDone={() => {
          setDeleteId(null);
          void list.refetch();
        }}
      />
    ) : undefined;
    return {
      cells: [
        <code key="i">#{ann.id}</code>,
        <span key="m" className="block max-w-xs">
          <span className="line-clamp-2">{ann.snippet || '(media only)'}</span>
          {flags.length ? (
            <span className="mt-0.5 block text-xs text-sc-dim">{flags.join(' · ')}</span>
          ) : null}
        </span>,
        audienceText(ann.audience),
        <span key="d">
          <span className="text-green-300">{ann.sent} sent</span>
          {' · '}
          <span className={ann.failed > 0 ? 'text-red-300' : 'text-sc-dim'}>
            {ann.failed} failed
          </span>
        </span>,
        new Date(ann.createdAt).toLocaleString(),
        <div key="a" className="flex flex-wrap items-center gap-1.5">
          <RowAction
            label="Send again"
            icon={<RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />}
            active={sendId === ann.id}
            onClick={() => {
              setDeleteId(null);
              setSendId(sendId === ann.id ? null : ann.id);
            }}
          />
          <RowAction
            label="Edit"
            icon={<Pencil className="h-3.5 w-3.5" aria-hidden="true" />}
            disabled={getCmd.pending}
            onClick={() => getCmd.run('ANNOUNCEMENT_GET', { announcementId: ann.id })}
          />
          <RowAction
            label="Delete"
            icon={<Trash2 className="h-3.5 w-3.5" aria-hidden="true" />}
            danger
            active={deleteId === ann.id}
            onClick={() => {
              setSendId(null);
              setDeleteId(deleteId === ann.id ? null : ann.id);
            }}
          />
        </div>,
      ],
      detail,
      className: !ann.active ? 'opacity-70' : undefined,
    };
  });

  return (
    <OperationCard
      icon={Archive}
      title="Saved announcements"
      description="Saved on the bot, newest first. Search by text or audience. Send again and Delete ask for confirmation first."
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative min-w-0 flex-1 sm:max-w-xs">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-sc-dim"
            aria-hidden="true"
          />
          <input
            aria-label="Search announcements"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search message, audience, or #id"
            className="min-h-10 w-full rounded-lg border border-surface-border bg-surface-hover py-2 pl-9 pr-3 text-sm text-sc-text focus:outline-none focus:ring-2 focus:ring-brand-500"
          />
        </div>
        <p className="text-xs text-sc-dim" aria-live="polite">
          {filtered.length} {filtered.length === 1 ? 'announcement' : 'announcements'}
          {needle ? ` matching "${search.trim()}"` : ''}
          {' · synced '}
          {list.data?.syncedAt ? new Date(list.data.syncedAt).toLocaleString() : 'pending'}
        </p>
      </div>
      {list.isLoading ? (
        <div className="mt-3 flex items-center gap-2 text-sm text-sc-muted">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading announcements.
        </div>
      ) : list.error ? (
        <p role="alert" className="mt-3 text-sm text-red-300">
          {getApiErrorMessage(list.error)}
        </p>
      ) : (
        <div className="mt-3">
          <DataTable
            minTableWidth="min-w-[600px]"
            headers={[
              { label: '#', className: 'w-10' },
              'Message',
              'Audience',
              'Delivery',
              { label: 'Created', className: 'hidden md:table-cell' },
              'Actions',
            ]}
            rows={rows}
            empty={
              needle
                ? 'No announcements match that search.'
                : 'No announcements yet. Create one above.'
            }
          />
          {pages > 1 && (
            <div className="mt-3 flex items-center justify-between text-xs text-sc-muted">
              <span aria-live="polite">
                Page {Math.min(page, pages)} of {pages}
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setPage(Math.max(1, page - 1))}
                  disabled={page <= 1}
                  className="min-h-10 rounded-lg border border-surface-border px-3 py-2 hover:bg-surface-hover hover:text-sc-text focus:outline-none focus:ring-2 focus:ring-brand-500 disabled:opacity-40"
                >
                  Previous
                </button>
                <button
                  type="button"
                  onClick={() => setPage(Math.min(pages, page + 1))}
                  disabled={page >= pages}
                  className="min-h-10 rounded-lg border border-surface-border px-3 py-2 hover:bg-surface-hover hover:text-sc-text focus:outline-none focus:ring-2 focus:ring-brand-500 disabled:opacity-40"
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </OperationCard>
  );
}
