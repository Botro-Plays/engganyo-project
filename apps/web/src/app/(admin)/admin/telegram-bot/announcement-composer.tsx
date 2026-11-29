'use client';

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowDown,
  ArrowUp,
  Bold,
  Code2,
  Eye,
  FileUp,
  Italic,
  Link2,
  Loader2,
  Play,
  Plus,
  Quote,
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
import { hasAudience, selectionPayload, useAudienceSelection } from './audience-directory';
import {
  MutationControl,
  OperationCard,
  TextNumberInput,
  positiveInt,
  useCommand,
} from './operations';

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
      <div className="grid grid-cols-3 gap-2">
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

export function AnnouncementComposer() {
  const options = useAnnouncementOptions();
  const { selection } = useAudienceSelection();
  const [text, setText] = useState('');
  const [buttons, setButtons] = useState('');
  const [mediaType, setMediaType] = useState('photo');
  const [mediaUrl, setMediaUrl] = useState('');
  const [attachment, setAttachment] = useState<Attachment | null>(null);
  const [mentionEnabled, setMentionEnabled] = useState(false);
  const [every, setEvery] = useState(1);
  const [createdId, setCreatedId] = useState<number | null>(null);
  const [sentId, setSentId] = useState<number | null>(null);
  const loadOptions = options.load;
  useEffect(() => {
    loadOptions();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const problems = useMemo(() => telegramHtmlProblems(text), [text]);
  const payload = useMemo(
    () => ({
      text,
      buttons,
      mentionEnabled,
      every,
      ...(attachment
        ? { attachmentId: attachment.attachmentId, mediaType }
        : { mediaUrl: mediaUrl.trim(), mediaType }),
      ...selectionPayload(selection),
    }),
    [text, buttons, mediaUrl, mediaType, attachment, mentionEnabled, every, selection],
  );
  const audience = hasAudience(selection);
  const hasExplicitGroups = selection.groupIds.length > 0;
  const mediaUrlValid = !mediaUrl.trim() || mediaUrl.trim().startsWith('https://');
  const hasMedia = !!attachment || mediaUrl.trim().length > 0;
  const canCreate =
    (text.trim().length > 0 || hasMedia) &&
    audience &&
    mediaUrlValid &&
    problems.length === 0 &&
    (!mentionEnabled || hasExplicitGroups);
  const everyChoices: number[] = options.command?.result?.everyChoices ?? EVERY_CHOICES;
  const botsList: Array<{ botId: number; label: string }> = options.command?.result?.bots ?? [];
  const mainBotId = botsList.find((b) => /\(main\)\s*$/.test(b.label))?.botId ?? botsList[0]?.botId ?? null;

  return (
    <OperationCard
      title="Announcement composer"
      description="Write it like a real Telegram message: bold, italic, underline, strikethrough, spoiler, code, quotes, links, emoji, line breaks, buttons, and an attached photo, video, audio, or document."
    >
      <div className="grid gap-4 lg:grid-cols-2">
        <div>
          <label htmlFor="ann-text" className="block text-xs font-medium text-sc-dim">
            Message
          </label>
          <FormattedTextEditor id="ann-text" value={text} onChange={setText} />
        </div>
        <div className="space-y-3">
          <div>
            <span id="ann-buttons-label" className="block text-xs font-medium text-sc-dim">
              Button rows
            </span>
            <div aria-labelledby="ann-buttons-label" className="mt-1">
              <ButtonRowsEditor id="ann-buttons" value={buttons} onChange={setButtons} />
            </div>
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
      <AudienceSummary />
      <div className="flex flex-wrap items-center gap-4 rounded-lg border border-surface-border p-3">
        <label className="flex items-center gap-2 text-sm text-sc-muted">
          <input
            type="checkbox"
            checked={mentionEnabled}
            onChange={(e) => setMentionEnabled(e.target.checked)}
            className="h-4 w-4 rounded border-surface-border"
          />
          Show in groups with /mentionall
        </label>
        <span className="text-xs text-sc-dim">
          Needs explicitly picked groups. It only appears after an admin runs /mentionall in that
          group.
        </span>
        <label className="flex items-center gap-2 text-sm text-sc-muted">
          Every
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
      </div>
      <div className="flex flex-wrap items-start gap-4">
        {canCreate ? (
          <MutationControl
            type="ANNOUNCEMENT_CREATE"
            params={payload}
            label="Create Announcement"
            confirmLabel="Confirm Create"
            description="Saves the announcement in the bot database. The command ID prevents duplicate creation if the network or worker retries."
            onDone={(result) => {
              if (result?.announcementId) setCreatedId(Number(result.announcementId));
            }}
          />
        ) : (
          <p className="text-xs text-sc-dim">
            Write a message or attach a file, fix any formatting warnings, and pick at least one
            audience. Groups through /mentionall need explicitly picked groups.
          </p>
        )}
        {(text.trim().length > 0 || hasMedia) && mediaUrlValid && problems.length === 0 && (
          <SendMeTest payload={payload} mainBotId={mainBotId} />
        )}
      </div>
      {createdId !== null && (
        <div className="space-y-3 rounded-lg border border-green-500/30 bg-green-500/5 p-3">
          <p className="text-sm text-green-200">
            Announcement <code>#{createdId}</code> is saved. People and bots you picked receive it
            when you send it now; picked groups show it through /mentionall.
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

export function AnnouncementAdvancedControls() {
  const [idText, setIdText] = useState('');
  const [text, setText] = useState('');
  const [buttons, setButtons] = useState('');
  const [mediaType, setMediaType] = useState('photo');
  const [mediaUrl, setMediaUrl] = useState('');
  const [removeMedia, setRemoveMedia] = useState(false);
  const [clearButtons, setClearButtons] = useState(false);
  const [mentionEnabled, setMentionEnabled] = useState(false);
  const [every, setEvery] = useState(1);
  const [attachment, setAttachment] = useState<Attachment | null>(null);
  const { selection, setSelection } = useAudienceSelection();
  const delivery = useCommand();
  const existing = useCommand();
  const audienceRead = useCommand();
  const [loadedFor, setLoadedFor] = useState<number | null>(null);
  const announcementId = positiveInt(idText);

  useEffect(() => {
    if (existing.command?.status !== 'DONE' || !announcementId) return;
    const row = existing.command.result?.announcement;
    if (!row || row.id !== announcementId) return;
    setText(row.message?.text ?? '');
    setButtons(row.message?.buttons ?? '');
    setMentionEnabled(Boolean(row.groupsMode));
    setEvery(row.mentionEvery || 1);
    setMediaUrl('');
    setRemoveMedia(false);
    setClearButtons(false);
    setLoadedFor(announcementId);
  }, [existing.command, announcementId]);

  useEffect(() => {
    if (audienceRead.command?.status !== 'DONE' || !announcementId) return;
    const audience = audienceRead.command.result?.audience;
    if (!audience || audience.announcementId !== announcementId) return;
    const bots = Array.isArray(audience.botsSelected) ? audience.botsSelected : [];
    const groups = Array.isArray(audience.groupsSelected) ? audience.groupsSelected : [];
    const users = Array.isArray(audience.usersSelected) ? audience.usersSelected : [];
    setSelection({
      allBots: bots.includes('all'),
      botIds: bots.filter((x: unknown) => Number.isSafeInteger(Number(x))).map(Number),
      allGroups: groups.includes('all'),
      groupIds: groups.filter((x: unknown) => Number.isSafeInteger(Number(x))).map(Number),
      userKeys: users.map(String),
    });
    setMentionEnabled(Boolean(audience.groupsMode));
    setEvery(audience.mentionEvery || 1);
  }, [audienceRead.command, announcementId, setSelection]);

  useEffect(() => {
    if (loadedFor !== null && announcementId !== loadedFor) setLoadedFor(null);
  }, [announcementId, loadedFor]);

  const canEditExisting = announcementId !== null && loadedFor === announcementId;
  const editMediaUrlValid = !mediaUrl.trim() || mediaUrl.trim().startsWith('https://');
  const canReplaceContent =
    canEditExisting && editMediaUrlValid && telegramHtmlProblems(text).length === 0;
  return (
    <OperationCard
      title="Advanced announcement controls"
      description="Edit content, configure mention mode, inspect delivery, send now, or delete an existing announcement by ID."
    >
      <TextNumberInput
        id="advanced-announcement-id"
        label="Announcement ID"
        value={idText}
        onChange={setIdText}
      />
      {announcementId ? (
        <>
          <div className="rounded-lg border border-surface-border p-3">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="text-sm font-medium text-sc-text">Current announcement</p>
                <p className="text-xs text-sc-muted">
                  {canEditExisting
                    ? 'Loaded. Existing media is preserved unless replacement or removal is selected.'
                    : 'Load the existing content before replacing it, so nothing is overwritten blindly.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => existing.run('ANNOUNCEMENT_GET', { announcementId })}
                disabled={existing.pending}
                className="inline-flex items-center gap-2 rounded-lg border border-surface-border px-3 py-2 text-xs text-sc-muted hover:bg-surface-hover hover:text-sc-text focus:outline-none focus:ring-2 focus:ring-brand-500 disabled:opacity-50"
              >
                {existing.pending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Play className="h-3.5 w-3.5" />
                )}
                Load current
              </button>
            </div>
            {existing.error && (
              <p role="alert" className="mt-2 text-xs text-red-300">
                {existing.error}
              </p>
            )}
          </div>
          <div className="grid gap-3 lg:grid-cols-2">
            <div>
              <label htmlFor="edit-ann-text" className="block text-xs font-medium text-sc-dim">
                Replacement text
              </label>
              <FormattedTextEditor id="edit-ann-text" value={text} onChange={setText} rows={5} />
            </div>
            <div>
              <span id="edit-ann-buttons-label" className="block text-xs font-medium text-sc-dim">
                Replacement button rows
              </span>
              <div aria-labelledby="edit-ann-buttons-label" className="mt-1">
                <ButtonRowsEditor id="edit-ann-buttons" value={buttons} onChange={setButtons} />
              </div>
            </div>
          </div>
          <AttachmentPicker
            idPrefix="edit-ann"
            mediaType={mediaType}
            setMediaType={setMediaType}
            mediaUrl={mediaUrl}
            setMediaUrl={setMediaUrl}
            attachment={attachment}
            setAttachment={setAttachment}
          />
          <div className="flex flex-wrap gap-4 rounded-lg border border-surface-border p-3 text-sm text-sc-muted">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={removeMedia}
                onChange={(e) => setRemoveMedia(e.target.checked)}
                className="h-4 w-4 rounded border-surface-border"
              />
              Remove existing media
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={clearButtons}
                onChange={(e) => setClearButtons(e.target.checked)}
                className="h-4 w-4 rounded border-surface-border"
              />
              Clear existing buttons
            </label>
          </div>
          {canReplaceContent ? (
            <MutationControl
              type="ANNOUNCEMENT_UPDATE_CONTENT"
              params={{
                announcementId,
                text,
                buttons,
                clearButtons,
                mediaType,
                ...(attachment
                  ? { attachmentId: attachment.attachmentId }
                  : { mediaUrl: mediaUrl.trim() }),
                removeMedia,
              }}
              label="Replace Content"
              confirmLabel="Confirm Replace"
              description="Replaces text and button rows. Existing media and buttons are preserved unless replacement or explicit removal is selected; the backend rejects an empty result."
              dangerous
            />
          ) : (
            <p className="rounded-lg border border-amber-500/20 bg-amber-500/10 p-3 text-xs text-amber-100">
              {canEditExisting
                ? 'Use a public HTTPS media URL or clear the media field before replacing content.'
                : 'Load the current announcement before replacing its content.'}
            </p>
          )}
          <div className="rounded-lg border border-surface-border p-3">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="text-sm font-medium text-sc-text">Audience editor</p>
                <p className="text-xs text-sc-muted">
                  Load this announcement&apos;s saved audience into the Audience directory above,
                  adjust the selection there, then save it back.
                </p>
              </div>
              <button
                type="button"
                onClick={() => audienceRead.run('ANNOUNCEMENT_AUDIENCE_GET', { announcementId })}
                disabled={audienceRead.pending}
                className="inline-flex items-center gap-2 rounded-lg border border-surface-border px-3 py-2 text-xs text-sc-muted hover:bg-surface-hover hover:text-sc-text focus:outline-none focus:ring-2 focus:ring-brand-500 disabled:opacity-50"
              >
                {audienceRead.pending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Play className="h-3.5 w-3.5" />
                )}
                Load saved audience
              </button>
            </div>
            {audienceRead.error && (
              <p role="alert" className="mt-2 text-xs text-red-300">
                {audienceRead.error}
              </p>
            )}
            <div className="mt-3 space-y-3">
              <AudienceSummary />
              {hasAudience(selection) ? (
                <MutationControl
                  type="ANNOUNCEMENT_SET_AUDIENCE"
                  params={{ announcementId, ...selectionPayload(selection) }}
                  label="Save Audience"
                  confirmLabel="Confirm Audience"
                  description="Replaces the bot private-audience, picked people, and group targeting for this announcement. Channels are never announced to."
                  dangerous
                />
              ) : (
                <p className="text-xs text-sc-dim">
                  Select at least one bot, person, or group in the directory.
                </p>
              )}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-4 rounded-lg border border-surface-border p-3">
            <label className="flex items-center gap-2 text-sm text-sc-muted">
              <input
                type="checkbox"
                checked={mentionEnabled}
                onChange={(e) => setMentionEnabled(e.target.checked)}
                className="h-4 w-4 rounded border-surface-border"
              />
              Mention mode enabled
            </label>
            <select
              value={every}
              onChange={(e) => setEvery(Number(e.target.value))}
              className="rounded-lg border border-surface-border bg-surface-hover px-2 py-1 text-sm text-sc-text"
              aria-label="Mention frequency"
            >
              {[1, 2, 3, 5, 10, 20].map((n) => (
                <option key={n} value={n}>
                  Every {n}
                </option>
              ))}
            </select>
          </div>
          <MutationControl
            type="ANNOUNCEMENT_SET_MENTION"
            params={{ announcementId, enabled: mentionEnabled, every }}
            label="Save Mention Mode"
            confirmLabel="Confirm Mention"
            description="Sets mention mode and frequency to explicit values. Enabling requires explicit groups so an empty group selection cannot silently mean every group."
          />
          <div className="rounded-lg border border-surface-border p-3">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-sm font-medium text-sc-text">Delivery status</p>
                <p className="text-xs text-sc-muted">
                  Read counters and the latest web-initiated send state.
                </p>
              </div>
              <button
                type="button"
                onClick={() => delivery.run('ANNOUNCEMENT_DELIVERY_GET', { announcementId })}
                disabled={delivery.pending}
                className="inline-flex items-center gap-2 rounded-lg border border-surface-border px-3 py-2 text-xs text-sc-muted hover:bg-surface-hover hover:text-sc-text focus:outline-none focus:ring-2 focus:ring-brand-500 disabled:opacity-50"
              >
                {delivery.pending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <SendHorizonal className="h-3.5 w-3.5" />
                )}
                Load status
              </button>
            </div>
            {delivery.command?.status === 'DONE' &&
              (() => {
                const row = delivery.command.result?.delivery;
                if (!row) return <p className="mt-3 text-xs text-sc-dim">No delivery data.</p>;
                const items: Array<[string, unknown]> = [
                  ['Exists', row.exists ? 'Yes' : 'No'],
                  ['Sent', row.sent ?? 0],
                  ['Failed', row.failed ?? 0],
                  ['Shown by mention mode', row.shown ?? 0],
                  [
                    'Last delivery',
                    row.lastAt ? new Date(Number(row.lastAt) * 1000).toLocaleString() : 'Never',
                  ],
                  ['Web send state', row.webRun?.status ?? 'Not started'],
                ];
                return (
                  <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                    {items.map(([label, value]) => (
                      <div
                        key={label}
                        className="rounded-lg border border-surface-border bg-surface-hover/30 p-3"
                      >
                        <p className="text-xs text-sc-dim">{label}</p>
                        <p className="mt-1 text-sm font-medium text-sc-text">{String(value)}</p>
                      </div>
                    ))}
                  </div>
                );
              })()}
            {delivery.error && (
              <p role="alert" className="mt-2 text-xs text-red-300">
                {delivery.error}
              </p>
            )}
          </div>
          <MutationControl
            type="ANNOUNCEMENT_SEND_NOW"
            params={{ announcementId }}
            label="Send Now to private chats"
            confirmLabel="Confirm Send"
            description="Starts immediate delivery in private chat to the picked people and bots, each from its own bot (main or clone). Groups are reached through /mentionall and channels are never messaged. The command is deduplicated across retries."
            dangerous
          />
          <MutationControl
            type="ANNOUNCEMENT_DELETE"
            params={{ announcementId }}
            label="Delete Announcement"
            confirmLabel="Confirm Delete"
            description="Permanently deletes the announcement configuration and prevents future mention-mode posts."
            dangerous
          />
        </>
      ) : (
        <p className="text-xs text-sc-dim">
          Enter a positive announcement ID to enable advanced controls.
        </p>
      )}
    </OperationCard>
  );
}
