'use client';

import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Loader2, Plus, Search, Trash2 } from 'lucide-react';

import { getApiErrorMessage } from '@/lib/api';
import {
  PLATFORMS,
  PLATFORM_COLOR,
  PLATFORM_CONNECT_HINT,
  PLATFORM_LABEL,
  socialApi,
  type OAuthPlatformCapability,
  type SocialAccount,
  type SocialPlatform,
  type SocialWorkspace,
} from './social-api';
import { PlatformIcon } from '@/components/platform-icon';


const STATUS_TEXT: Record<SocialAccount['status'], { label: string; cls: string }> = {
  ACTIVE: { label: 'Active', cls: 'text-green-400' },
  NEEDS_SETUP: { label: 'Needs setup', cls: 'text-amber-400' },
  NEEDS_REAUTH: { label: 'Reauthorization needed', cls: 'text-amber-400' },
  ERROR: { label: 'Locked', cls: 'text-red-400' },
};

// Where each platform hands out free developer app keys, with the exact
// steps to get from a blank app to a Client id + secret.
const BYO_GUIDE: Partial<Record<SocialPlatform, { portal: string; url: string; steps: string[] }>> = {
  TWITTER: {
    portal: 'X Developer Portal',
    url: 'https://developer.x.com/en/portal/dashboard',
    steps: [
      'Create a project and app, then open User authentication settings.',
      'Enable OAuth 2.0, set Type to Web App, and paste the callback URL below.',
      'Copy the Client ID and Client Secret below. Free tier: about 500 posts/month.',
    ],
  },
  FACEBOOK: {
    portal: 'Meta for Developers',
    url: 'https://developers.facebook.com/apps',
    steps: [
      'Create an app (Business type), then add the Facebook Login product.',
      'In Facebook Login > Settings, paste the callback URL into Valid OAuth Redirect URIs.',
      'Copy the App ID (client id) and App Secret from Settings > Basic.',
    ],
  },
  INSTAGRAM: {
    portal: 'Meta for Developers',
    url: 'https://developers.facebook.com/apps',
    steps: [
      'Create an app (Business type) and add the Instagram product.',
      'Set up Instagram API access and paste the callback URL as a redirect URI.',
      'Copy the App ID (client id) and App Secret from Settings > Basic.',
    ],
  },
  YOUTUBE: {
    portal: 'Google Cloud Console',
    url: 'https://console.cloud.google.com/apis/credentials',
    steps: [
      'Create a project, enable the YouTube Data API v3, and configure the OAuth consent screen.',
      'Create an OAuth client (Web application) and paste the callback URL as an authorized redirect URI.',
      'Copy the Client ID and Client Secret.',
    ],
  },
  GOOGLE: {
    portal: 'Google Cloud Console',
    url: 'https://console.cloud.google.com/apis/credentials',
    steps: [
      'Create a project, enable the Business Profile APIs, and configure the OAuth consent screen.',
      'Create an OAuth client (Web application) and paste the callback URL as an authorized redirect URI.',
      'Copy the Client ID and Client Secret.',
    ],
  },
  TIKTOK: {
    portal: 'TikTok for Developers',
    url: 'https://developers.tiktok.com/',
    steps: [
      'Create an app and add the Content Posting API and Login Kit products.',
      'Paste the callback URL into the redirect URI field of your app.',
      'Copy the Client key (client id) and Client secret.',
    ],
  },
  TWITCH: {
    portal: 'Twitch Developer Console',
    url: 'https://dev.twitch.tv/console/apps',
    steps: [
      'Register Your Application with any name and the Chatbot or Other category.',
      'Paste the callback URL into OAuth Redirect URLs.',
      'Copy the Client ID and generate a Client Secret.',
    ],
  },
  SPOTIFY: {
    portal: 'Spotify Developer Dashboard',
    url: 'https://developer.spotify.com/dashboard',
    steps: [
      'Create an app with any name and description.',
      'Paste the callback URL into Redirect URIs in the app settings.',
      'Copy the Client ID and Client secret.',
    ],
  },
};

function ConnectDialog({
  workspace,
  platform,
  capability,
  redirectUri,
  onClose,
}: {
  workspace: SocialWorkspace;
  platform: SocialPlatform;
  capability?: OAuthPlatformCapability;
  redirectUri?: string;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const hint = PLATFORM_CONNECT_HINT[platform];
  const types = capability?.types?.length ? capability.types : [{ id: 'profile', label: 'Account' }];
  const manual = capability?.manual ?? null;
  const [type, setType] = useState<string | null>(types.length === 1 ? types[0]!.id : null);
  const [externalId, setExternalId] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [username, setUsername] = useState('');
  const [cred, setCred] = useState('');
  const [byoOpen, setByoOpen] = useState(false);
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [uriCopied, setUriCopied] = useState(false);

  const connect = useMutation({
    mutationFn: () => {
      const credentials: Record<string, unknown> = {};
      if (manual && cred.trim()) credentials[manual.credKey] = cred.trim();
      else if (platform === 'DISCORD' && cred.trim()) credentials.webhookUrl = cred.trim();
      else if (platform === 'TELEGRAM' && cred.trim()) credentials.chatId = cred.trim();
      return socialApi.connectAccount(workspace.id, {
        platform,
        accountType: type ?? 'profile',
        externalId: externalId.trim(),
        displayName: displayName.trim() || externalId.trim(),
        username: username.trim() || undefined,
        credentials: Object.keys(credentials).length ? credentials : undefined,
      });
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['social', 'accounts', workspace.id] });
      void qc.invalidateQueries({ queryKey: ['social', 'workspaces'] });
      onClose();
    },
  });

  const [pendingChat, setPendingChat] = useState<{ chatId: string; title: string; type: string; memberCount: number } | null>(null);
  const [tgLink, setTgLink] = useState<{ code: string; deepLink: string } | null>(null);
  const [tgCommandId, setTgCommandId] = useState<string | null>(null);
  const tgSession = useQuery({
    queryKey: ['social', 'telegram-session', workspace.id],
    queryFn: () => socialApi.telegramSession(workspace.id),
    enabled: platform === 'TELEGRAM',
    refetchInterval: (q) => (tgLink && !q.state.data?.linked ? 3000 : false),
  });
  const botName = tgSession.data?.bot ?? 'EngganyoBot';
  const tgSessionStart = useMutation({
    mutationFn: () => socialApi.telegramSessionStart(workspace.id),
    onSuccess: (res) => {
      if (res.linked) {
        void tgSession.refetch();
        return;
      }
      if (res.code && res.deepLink) {
        setTgLink({ code: res.code, deepLink: res.deepLink });
        window.open(res.deepLink, '_blank');
      }
    },
  });
  const tgChatsStart = useMutation({
    mutationFn: () => socialApi.telegramChats(workspace.id),
    onSuccess: (res) => {
      if (res.linked && res.commandId) setTgCommandId(res.commandId);
    },
  });
  const tgChats = useQuery({
    queryKey: ['social', 'telegram-chats', workspace.id, tgCommandId],
    queryFn: () => socialApi.telegramChatsResult(workspace.id, tgCommandId!),
    enabled: Boolean(tgCommandId),
    refetchInterval: (q) =>
      q.state.data?.status === 'DONE' || q.state.data?.status === 'DEAD' || q.state.data?.status === 'FAILED'
        ? false
        : 2000,
  });
  useEffect(() => {
    if (platform === 'TELEGRAM' && tgSession.data?.linked && !tgCommandId && !tgChatsStart.isPending) {
      tgChatsStart.mutate();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [platform, tgSession.data?.linked, tgCommandId]);
  const connectTelegram = useMutation({
    mutationFn: (chat: { chatId: string; title: string }) =>
      socialApi.connectAccount(workspace.id, {
        platform: 'TELEGRAM',
        accountType: type ?? 'profile',
        externalId: chat.chatId,
        displayName: chat.title,
        credentials: { chatId: chat.chatId },
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['social', 'accounts', workspace.id] });
      void qc.invalidateQueries({ queryKey: ['social', 'workspaces'] });
      onClose();
    },
  });

  const oauthStart = useMutation({
    mutationFn: () => socialApi.oauthStart(workspace.id, platform, type ?? 'profile'),
    onSuccess: (res) => {
      if (res.configured && res.authUrl) {
        window.location.href = res.authUrl;
      }
    },
  });

  const saveApp = useMutation({
    mutationFn: async () => {
      await socialApi.saveAppKey(workspace.id, platform, clientId.trim(), clientSecret.trim());
      return socialApi.oauthStart(workspace.id, platform, type ?? 'profile');
    },
    onSuccess: (res) => {
      if (res.configured && res.authUrl) window.location.href = res.authUrl;
    },
  });

  const byoBlock = (
    <>
      <button
        type="button"
        onClick={() => setByoOpen((v) => !v)}
        className="mt-3 text-xs font-medium text-brand-400 hover:underline"
      >
        {byoOpen ? 'Hide' : 'Use your own developer app'} (advanced)
      </button>
      {byoOpen && (
        <div className="mt-2 space-y-3 rounded-lg border border-surface-border bg-surface-hover/30 p-3">
          <p className="text-[11px] leading-snug text-sc-dim">
            Register a free developer app with {PLATFORM_LABEL[platform]}, set the
            callback URL below, and paste the keys here. Your app, your quota.
          </p>
          {BYO_GUIDE[platform] && (
            <ol className="space-y-1.5 text-[11px] leading-snug text-sc-dim">
              <li>
                <span className="font-medium text-sc-text">1.</span>{' '}
                <a
                  href={BYO_GUIDE[platform]!.url}
                  target="_blank"
                  rel="noreferrer"
                  className="font-medium text-brand-400 hover:underline"
                >
                  Open the {BYO_GUIDE[platform]!.portal} →
                </a>
              </li>
              {BYO_GUIDE[platform]!.steps.map((s, i) => (
                <li key={i}>
                  <span className="font-medium text-sc-text">{i + 2}.</span> {s}
                </li>
              ))}
            </ol>
          )}
          {redirectUri && (
            <div>
              <p className="mb-1 text-[11px] font-medium text-sc-dim">Callback / redirect URL to paste</p>
              <div className="flex items-center gap-1.5">
                <code className="min-w-0 flex-1 truncate rounded-md border border-surface-border bg-surface-hover px-2 py-1.5 text-[11px] text-sc-text">
                  {redirectUri}
                </code>
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard?.writeText(redirectUri);
                    setUriCopied(true);
                    setTimeout(() => setUriCopied(false), 2000);
                  }}
                  className="shrink-0 rounded-md border border-surface-border px-2 py-1.5 text-[11px] font-medium text-sc-muted hover:bg-surface-hover"
                >
                  {uriCopied ? 'Copied' : 'Copy'}
                </button>
              </div>
            </div>
          )}
          <input
            value={clientId}
            onChange={(e) => setClientId(e.target.value)}
            placeholder="Client id"
            className="w-full rounded-lg border border-surface-border bg-surface-hover px-3 py-2 text-sm text-sc-text focus:outline-none focus:ring-2 focus:ring-brand-500"
          />
          <input
            value={clientSecret}
            onChange={(e) => setClientSecret(e.target.value)}
            placeholder="Client secret"
            type="password"
            className="w-full rounded-lg border border-surface-border bg-surface-hover px-3 py-2 text-sm text-sc-text focus:outline-none focus:ring-2 focus:ring-brand-500"
          />
          <button
            type="button"
            disabled={!clientId.trim() || !clientSecret.trim() || saveApp.isPending}
            onClick={() => saveApp.mutate()}
            className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-brand-600 px-3 py-2 text-sm font-medium text-white hover:bg-brand-500 disabled:opacity-50"
          >
            {saveApp.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
            Save App and Continue
          </button>
          {saveApp.error && (
            <p role="alert" className="text-xs text-red-300">
              {getApiErrorMessage(saveApp.error)}
            </p>
          )}
        </div>
      )}
    </>
  );

  useEffect(() => {
    if (capability && !capability.oauthConfigured && capability.types?.length) setByoOpen(true);
  }, [capability]);

  const credLabel = manual?.credLabel ?? hint.credLabel;
  const credPlaceholder = manual?.credPlaceholder ?? hint.credPlaceholder;
  const note = manual?.note ?? hint.note;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onClick={onClose}>
      <div
        className="card-glass w-full max-w-md rounded-xl border border-surface-border p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3">
          {type === null && types.length > 1 ? null : (
            <button
              type="button"
              onClick={() => setType(null)}
              aria-label="Back"
              className={`rounded-lg p-1 text-sc-dim hover:bg-surface-hover hover:text-sc-text ${types.length > 1 ? '' : 'invisible'}`}
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
          )}
          <PlatformIcon platform={platform} className="h-8 w-8" />
          <h2 className="text-lg font-semibold text-sc-text">
            Connect {PLATFORM_LABEL[platform]}
          </h2>
        </div>

        {/* Step 1: pick the account subtype, like Publer's Profile/Page/Group picker */}
        {type === null && (
          <ul className="mt-5 space-y-2">
            {types.map((t) => (
              <li key={t.id}>
                <button
                  type="button"
                  onClick={() => setType(t.id)}
                  className="flex w-full items-center justify-between rounded-lg border border-surface-border bg-surface-hover/40 px-4 py-3 text-left transition hover:border-brand-500/50 hover:bg-surface-hover hover:pl-5"
                >
                  <span>
                    <span className="block text-sm font-medium text-sc-text">{t.label}</span>
                    {t.hint && <span className="block text-xs text-sc-dim">{t.hint}</span>}
                  </span>
                  <span className="text-sc-dim">›</span>
                </button>
              </li>
            ))}
          </ul>
        )}

        {/* Step 2: Telegram chat picker, Discord webhook, or OAuth/BYO */}
        {type !== null && (
          <>
            {platform === 'TELEGRAM' ? (
              pendingChat ? (
                <div className="mt-5 space-y-4">
                  <div className="rounded-lg border border-surface-border bg-surface-hover/40 p-4">
                    <p className="text-sm font-medium text-sc-text">{pendingChat.title}</p>
                    <p className="mt-0.5 text-xs text-sc-dim">
                      {pendingChat.type === 'channel' ? 'Channel' : 'Group'}
                      {pendingChat.memberCount ? ` · ${pendingChat.memberCount} members` : ''}
                    </p>
                  </div>
                  <p className="text-xs text-sc-muted">
                    Posts will be published here through @{botName}. Keep
                    the bot as an admin with Post Messages permission or publishing will fail.
                  </p>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setPendingChat(null)}
                      className="rounded-lg border border-surface-border px-4 py-2 text-sm text-sc-muted hover:bg-surface-hover"
                    >
                      Back
                    </button>
                    <button
                      type="button"
                      disabled={connectTelegram.isPending}
                      onClick={() => connectTelegram.mutate(pendingChat)}
                      className="inline-flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-500 disabled:opacity-50"
                    >
                      {connectTelegram.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
                      Connect this {pendingChat.type === 'channel' ? 'channel' : 'group'}
                    </button>
                  </div>
                  {connectTelegram.error && (
                    <p role="alert" className="text-xs text-red-300">
                      {getApiErrorMessage(connectTelegram.error)}
                    </p>
                  )}
                </div>
              ) : (
              <div className="mt-5 space-y-4">
                {note && <p className="text-xs text-sc-muted">{note}</p>}
                {tgSession.isLoading ? (
                  <div className="flex items-center gap-2 text-xs text-sc-dim">
                    <Loader2 className="h-4 w-4 animate-spin" /> Checking your Telegram login...
                  </div>
                ) : !tgSession.data?.linked ? (
                  <div className="space-y-3 rounded-lg border border-surface-border bg-surface-hover/40 p-4">
                    <p className="text-sm font-medium text-sc-text">Login with Telegram</p>
                    <p className="text-xs leading-snug text-sc-dim">
                      We only list groups and channels where <b>you</b> are an admin. Tap below, press
                      Start in Telegram, then come back here.
                    </p>
                    {tgLink ? (
                      <>
                        <a
                          href={tgLink.deepLink}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-brand-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-brand-500"
                        >
                          Open Telegram
                        </a>
                        <p className="flex items-center gap-2 text-xs text-sc-dim">
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          Waiting for @{botName}... press Start in Telegram.
                        </p>
                        <p className="text-[11px] text-sc-dim">
                          Code: <code className="rounded bg-surface-hover px-1 py-0.5">{tgLink.code}</code>
                        </p>
                      </>
                    ) : (
                      <button
                        type="button"
                        disabled={tgSessionStart.isPending}
                        onClick={() => tgSessionStart.mutate()}
                        className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-brand-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-brand-500 disabled:opacity-50"
                      >
                        {tgSessionStart.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
                        Login with Telegram
                      </button>
                    )}
                    {tgSessionStart.error && (
                      <p role="alert" className="text-xs text-red-300">
                        {getApiErrorMessage(tgSessionStart.error)}
                      </p>
                    )}
                  </div>
                ) : (
                  <>
                    <div className="flex items-center justify-between">
                      <p className="text-xs text-sc-dim">
                        Linked as{' '}
                        <b className="text-sc-text">
                          {tgSession.data.telegramUsername
                            ? `@${tgSession.data.telegramUsername}`
                            : tgSession.data.telegramUserId}
                        </b>
                      </p>
                      <button
                        type="button"
                        onClick={() => tgSessionStart.mutate()}
                        className="text-xs font-medium text-brand-400 hover:underline"
                      >
                        Not you? Relink
                      </button>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <a
                        href={`https://t.me/${botName}?startchannel=botadmin&admin=post_messages+edit_messages+delete_messages+invite_users+change_info+post_stories+edit_stories+delete_stories+manage_video_chats+promote_members`}
                        target="_blank"
                        rel="noreferrer"
                        className="rounded-lg bg-brand-600 px-4 py-2.5 text-center text-sm font-medium text-white hover:bg-brand-500"
                      >
                        Add Bot to Channel
                      </a>
                      <a
                        href={`https://t.me/${botName}?startgroup=botadmin&admin=post_messages+edit_messages+delete_messages+invite_users+change_info+pin_messages+manage_topics+ban_users+post_stories+edit_stories+delete_stories+manage_video_chats+promote_members`}
                        target="_blank"
                        rel="noreferrer"
                        className="rounded-lg bg-brand-600 px-4 py-2.5 text-center text-sm font-medium text-white hover:bg-brand-500"
                      >
                        Add Bot to Group
                      </a>
                    </div>
                    <div>
                      <div className="flex items-center justify-between">
                        <p className="text-xs font-medium text-sc-dim">Chats you admin</p>
                        <button
                          type="button"
                          disabled={tgChatsStart.isPending}
                          onClick={() => tgChatsStart.mutate()}
                          className="text-xs font-medium text-brand-400 hover:underline disabled:opacity-50"
                        >
                          Refresh
                        </button>
                      </div>
                      <div className="mt-2 max-h-48 space-y-1.5 overflow-y-auto">
                        {tgChatsStart.isPending || tgChats.isLoading ||
                        (tgChats.data && tgChats.data.status !== 'DONE') ? (
                          <p className="flex items-center gap-2 text-xs text-sc-dim">
                            <Loader2 className="h-3.5 w-3.5 animate-spin" /> Checking your chats...
                          </p>
                        ) : tgChats.data?.status === 'DEAD' || tgChats.data?.status === 'FAILED' ? (
                          <p className="rounded-lg border border-surface-border bg-surface-hover/40 p-3 text-xs text-sc-dim">
                            The bot could not list your chats right now. Hit Refresh to try again.
                          </p>
                        ) : (tgChats.data?.chats.length ?? 0) === 0 ? (
                          <p className="rounded-lg border border-surface-border bg-surface-hover/40 p-3 text-xs text-sc-dim">
                            No chats found where you are an admin. Add the bot with a button above,
                            make it an admin, then hit Refresh.
                          </p>
                        ) : (
                          tgChats.data?.chats.map((c) => (
                            <div
                              key={c.chatId}
                              className="flex items-center justify-between gap-2 rounded-lg border border-surface-border bg-surface-hover/40 px-3 py-2"
                            >
                              <div className="min-w-0">
                                <p className="truncate text-sm font-medium text-sc-text">{c.title}</p>
                                <p className="text-xs text-sc-dim">
                                  {c.type === 'channel' ? 'Channel' : 'Group'}
                                  {c.memberCount ? ` · ${c.memberCount} members` : ''}
                                </p>
                              </div>
                              <button
                                type="button"
                                onClick={() => setPendingChat(c)}
                                className="shrink-0 rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-brand-500"
                              >
                                Connect
                              </button>
                            </div>
                          ))
                        )}
                      </div>
                    </div>
                  </>
                )}
                {connectTelegram.error && (
                  <p role="alert" className="text-xs text-red-300">
                    {getApiErrorMessage(connectTelegram.error)}
                  </p>
                )}
                <button
                  type="button"
                  onClick={onClose}
                  className="w-full rounded-lg border border-surface-border px-4 py-2 text-sm text-sc-muted hover:bg-surface-hover"
                >
                  Close
                </button>
              </div>
              )
            ) : platform === 'DISCORD' ? (
              <>
                {note && <p className="mt-4 text-xs text-sc-muted">{note}</p>}
                <div className="mt-4 space-y-3">
                  <div>
                    <label className="block text-xs font-medium text-sc-dim">{hint.idLabel}</label>
                    <input
                      autoFocus
                      value={externalId}
                      onChange={(e) => setExternalId(e.target.value)}
                      placeholder={hint.idPlaceholder}
                      className="mt-1 w-full rounded-lg border border-surface-border bg-surface-hover px-3 py-2 text-sm text-sc-text focus:outline-none focus:ring-2 focus:ring-brand-500"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-sc-dim">Display name</label>
                    <input
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      placeholder="My Channel"
                      className="mt-1 w-full rounded-lg border border-surface-border bg-surface-hover px-3 py-2 text-sm text-sc-text focus:outline-none focus:ring-2 focus:ring-brand-500"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-sc-dim">Username (optional)</label>
                    <input
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder="Bot name on messages"
                      className="mt-1 w-full rounded-lg border border-surface-border bg-surface-hover px-3 py-2 text-sm text-sc-text focus:outline-none focus:ring-2 focus:ring-brand-500"
                    />
                  </div>
                  {credLabel && (
                    <div>
                      <label className="block text-xs font-medium text-sc-dim">{credLabel}</label>
                      <input
                        value={cred}
                        onChange={(e) => setCred(e.target.value)}
                        placeholder={credPlaceholder}
                        className="mt-1 w-full rounded-lg border border-surface-border bg-surface-hover px-3 py-2 text-sm text-sc-text focus:outline-none focus:ring-2 focus:ring-brand-500"
                      />
                    </div>
                  )}
                </div>
                {connect.error && (
                  <p role="alert" className="mt-3 text-xs text-red-300">
                    {getApiErrorMessage(connect.error)}
                  </p>
                )}
                <div className="mt-5 flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={onClose}
                    className="rounded-lg border border-surface-border px-4 py-2 text-sm text-sc-muted hover:bg-surface-hover"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={!externalId.trim() || !cred.trim() || connect.isPending}
                    onClick={() => connect.mutate()}
                    className="inline-flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-500 disabled:opacity-50"
                  >
                    {connect.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
                    Connect
                  </button>
                </div>
              </>
            ) : (
              <div className="mt-5 space-y-4">
                {capability?.oauthConfigured ? (
                  <>
                    {capability?.customApp && (
                      <p className="text-[11px] font-medium text-accent-300">Using your developer app</p>
                    )}
                    <p className="text-sm text-sc-muted">
                      You will be redirected to {PLATFORM_LABEL[platform]} to authorize the{' '}
                      {types.find((t) => t.id === type)?.label ?? 'account'} connection.
                    </p>
                    <button
                      type="button"
                      disabled={oauthStart.isPending}
                      onClick={() => oauthStart.mutate()}
                      className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-brand-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-brand-500 disabled:opacity-50"
                    >
                      {oauthStart.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
                      Continue with {PLATFORM_LABEL[platform]}
                    </button>
                    {oauthStart.error && (
                      <p role="alert" className="text-xs text-red-300">
                        {getApiErrorMessage(oauthStart.error)}
                      </p>
                    )}
                  </>
                ) : (
                  <p className="rounded-lg border border-amber-400/30 bg-amber-500/10 p-3 text-xs text-amber-200">
                    No shared app is configured for {PLATFORM_LABEL[platform]} yet. Add your own free
                    developer app keys below to connect.
                  </p>
                )}
                {(capability?.types?.length ?? 0) > 0 && byoBlock}
                <button
                  type="button"
                  onClick={onClose}
                  className="w-full rounded-lg border border-surface-border px-4 py-2 text-sm text-sc-muted hover:bg-surface-hover"
                >
                  Cancel
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function AccountCard({
  account,
  onDisconnect,
  removing,
}: {
  account: SocialAccount;
  onDisconnect: () => void;
  removing: boolean;
}) {
  const status = STATUS_TEXT[account.status];
  return (
    <div className="card-glass group relative flex flex-col items-center rounded-xl border border-surface-border px-4 py-6 text-center transition hover:border-brand-500/40">
      <button
        type="button"
        aria-label={`Disconnect ${account.displayName}`}
        disabled={removing}
        onClick={onDisconnect}
        className="absolute right-2 top-2 rounded-lg p-1.5 text-sc-dim opacity-0 transition-opacity hover:bg-red-500/10 hover:text-red-300 group-hover:opacity-100"
      >
        <Trash2 className="h-4 w-4" />
      </button>
      <span className="relative">
        {account.avatarUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={account.avatarUrl} alt="" className="h-16 w-16 rounded-full object-cover" />
        ) : (
          <span
            className="flex h-16 w-16 items-center justify-center rounded-full text-xl font-bold text-white"
            style={{ backgroundColor: PLATFORM_COLOR[account.platform] }}
          >
            {account.displayName.slice(0, 1).toUpperCase()}
          </span>
        )}
        <span className="absolute -bottom-1 -right-1 flex h-6 w-6 items-center justify-center overflow-hidden rounded-full border-2 border-surface bg-surface">
          <PlatformIcon platform={account.platform} className="h-6 w-6 transition-transform duration-200 group-hover:rotate-6 group-hover:scale-110" />
        </span>
      </span>
      <p className="mt-3 max-w-full truncate text-sm font-semibold text-sc-text">
        {account.displayName}
      </p>
      {account.username && <p className="truncate text-xs text-sc-dim">{account.username}</p>}
      <p className={`mt-1.5 text-xs font-medium ${status.cls}`}>{status.label}</p>
      {account.statusDetail && (
        <p className="mt-0.5 line-clamp-2 text-[11px] text-sc-dim">{account.statusDetail}</p>
      )}
    </div>
  );
}

export function AccountsTab({ workspace }: { workspace: SocialWorkspace }) {
  const qc = useQueryClient();
  const [connecting, setConnecting] = useState<SocialPlatform | null>(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | SocialAccount['status']>('ALL');

  const accounts = useQuery({
    queryKey: ['social', 'accounts', workspace.id],
    queryFn: () => socialApi.accounts(workspace.id),
  });
  const capabilities = useQuery({
    queryKey: ['social', 'oauth-capabilities', workspace.id],
    queryFn: () => socialApi.oauthCapabilities(workspace.id),
    staleTime: 60_000,
  });
  const capByPlatform = useMemo(() => {
    const m = new Map<SocialPlatform, OAuthPlatformCapability>();
    for (const c of capabilities.data?.platforms ?? []) m.set(c.platform, c);
    return m;
  }, [capabilities.data]);

  const remove = useMutation({
    mutationFn: (id: string) => socialApi.removeAccount(id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['social', 'accounts', workspace.id] });
      void qc.invalidateQueries({ queryKey: ['social', 'workspaces'] });
    },
  });

  const filtered = (accounts.data ?? []).filter((a) => {
    if (statusFilter !== 'ALL' && a.status !== statusFilter) return false;
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return [a.displayName, a.username ?? '', PLATFORM_LABEL[a.platform]]
      .join(' ')
      .toLowerCase()
      .includes(q);
  });

  return (
    <div className="space-y-6">
      {/* Publer-style filter row */}
      <div className="flex flex-wrap items-center gap-2">
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}
          aria-label="Filter by status"
          className="rounded-lg border border-surface-border bg-surface-hover px-3 py-2 text-sm text-sc-text focus:outline-none focus:ring-2 focus:ring-brand-500"
        >
          <option value="ALL">Status</option>
          <option value="ACTIVE">Active</option>
          <option value="NEEDS_SETUP">Needs setup</option>
          <option value="NEEDS_REAUTH">Reauthorization needed</option>
          <option value="ERROR">Locked</option>
        </select>
        <div className="relative min-w-0 flex-1 sm:max-w-xs">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-sc-dim" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search accounts"
            className="w-full rounded-lg border border-surface-border bg-surface-hover py-2 pl-9 pr-3 text-sm text-sc-text placeholder:text-sc-dim focus:outline-none focus:ring-2 focus:ring-brand-500"
          />
        </div>
      </div>

      {accounts.isLoading && (
        <div className="flex justify-center py-12">
          <Loader2 className="h-6 w-6 animate-spin text-sc-dim" />
        </div>
      )}

      {/* Connected accounts: Publer-style centered avatar cards */}
      {filtered.length > 0 && (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {filtered.map((a) => (
            <AccountCard
              key={a.id}
              account={a}
              removing={remove.isPending}
              onDisconnect={() => {
                if (window.confirm(`Disconnect ${a.displayName}?`)) remove.mutate(a.id);
              }}
            />
          ))}
        </div>
      )}
      {!accounts.isLoading && filtered.length === 0 && (accounts.data?.length ?? 0) > 0 && (
        <p className="text-sm text-sc-dim">No accounts match the filters.</p>
      )}

      {/* Network cards with per-network Connect, Publer-style */}
      <div>
        <h3 className="mb-3 text-sm font-semibold uppercase tracking-wide text-sc-dim">
          Connect an account
        </h3>
        <div className="grid gap-3 grid-cols-1 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-4">
          {PLATFORMS.map((platform) => (
            <div
              key={platform}
              className="card-glass group flex items-center justify-between gap-2 rounded-xl border border-surface-border p-3 transition hover:border-brand-500/40 hover:shadow-[0_0_20px_-6px_var(--brand-glow,rgba(99,102,241,0.5))]"
            >
              <div className="flex min-w-0 items-center gap-2.5">
                <PlatformIcon
                  platform={platform}
                  className="h-8 w-8 shrink-0 transition-transform duration-200 group-hover:scale-110"
                />
                <p className="min-w-0 truncate text-sm font-semibold text-sc-text">{PLATFORM_LABEL[platform]}</p>
              </div>
              <button
                type="button"
                onClick={() => setConnecting(platform)}
                className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-surface-border px-2.5 py-1.5 text-xs font-medium text-sc-muted hover:bg-surface-hover hover:text-sc-text"
              >
                <Plus className="h-3.5 w-3.5" />
                Connect
              </button>
            </div>
          ))}
        </div>
      </div>

      {connecting && (
        <ConnectDialog
          workspace={workspace}
          platform={connecting}
          capability={capByPlatform.get(connecting)}
          redirectUri={capabilities.data?.redirectUri}
          onClose={() => setConnecting(null)}
        />
      )}
    </div>
  );
}
