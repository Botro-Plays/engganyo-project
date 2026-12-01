'use client';

import React from 'react';

// ─── Official platform brand icons (inline SVG) ────────────
// Paths follow the official brand marks (Simple Icons). Each
// icon renders in its brand colors so it is recognizable at
// small sizes. `fill="currentColor"` is intentionally not used.

type P = { className?: string };

const IG_GRADIENT = 'ig-brand-gradient';

const ICONS: Record<string, React.FC<P>> = {
  YOUTUBE: ({ className }) => (
    <svg viewBox="0 0 24 24" className={className} role="img" aria-label="YouTube">
      <path fill="#FF0000" d="M23.5 6.19a3.02 3.02 0 0 0-2.12-2.14C19.5 3.5 12 3.5 12 3.5s-7.5 0-9.38.55A3.02 3.02 0 0 0 .5 6.19 31.5 31.5 0 0 0 0 12a31.5 31.5 0 0 0 .5 5.81 3.02 3.02 0 0 0 2.12 2.14c1.88.55 9.38.55 9.38.55s7.5 0 9.38-.55a3.02 3.02 0 0 0 2.12-2.14A31.5 31.5 0 0 0 24 12a31.5 31.5 0 0 0-.5-5.81z" />
      <path fill="#FFFFFF" d="M9.55 15.5V8.5l6.27 3.5-6.27 3.5z" />
    </svg>
  ),
  TIKTOK: ({ className }) => {
    const note = 'M19.59 6.69a4.83 4.83 0 0 1-3.77-4.25V2h-3.45v13.67a2.89 2.89 0 0 1-2.88 2.5 2.89 2.89 0 0 1-2.89-2.89 2.89 2.89 0 0 1 2.89-2.89c.26 0 .5.04.74.1v-3.5a6.37 6.37 0 0 0-.74-.04A6.34 6.34 0 0 0 3.64 15.6a6.34 6.34 0 0 0 6.35 6.34 6.34 6.34 0 0 0 6.34-6.34V8.83a7.86 7.86 0 0 0 4.6 1.48V6.9a4.82 4.82 0 0 1-1.34-.21z';
    return (
      <svg viewBox="0 0 24 24" className={className} role="img" aria-label="TikTok">
        <path fill="#25F4EE" transform="translate(-0.6 0.6)" d={note} />
        <path fill="#FE2C55" transform="translate(0.6 -0.6)" d={note} />
        <path fill="#FFFFFF" d={note} />
      </svg>
    );
  },
  INSTAGRAM: ({ className }) => (
    <svg viewBox="0 0 24 24" className={className} role="img" aria-label="Instagram">
      <defs>
        <radialGradient id={IG_GRADIENT} cx="30%" cy="105%" r="120%">
          <stop offset="0%" stopColor="#FFD976" />
          <stop offset="25%" stopColor="#F5A93B" />
          <stop offset="45%" stopColor="#E3396C" />
          <stop offset="70%" stopColor="#B62AA0" />
          <stop offset="100%" stopColor="#4F5BD5" />
        </radialGradient>
      </defs>
      <path fill={`url(#${IG_GRADIENT})`} d="M12 2.16c3.2 0 3.58.01 4.85.07 3.25.15 4.77 1.69 4.92 4.92.06 1.27.07 1.65.07 4.85s-.01 3.58-.07 4.85c-.15 3.23-1.66 4.77-4.92 4.92-1.27.06-1.65.07-4.85.07s-3.58-.01-4.85-.07c-3.25-.15-4.77-1.69-4.92-4.92-.06-1.27-.07-1.65-.07-4.85s.01-3.58.07-4.85C2.38 3.92 3.9 2.38 7.15 2.23 8.42 2.18 8.8 2.16 12 2.16M12 0C8.74 0 8.33.01 7.05.07 2.7.23.23 2.7.07 7.05.01 8.33 0 8.74 0 12s.01 3.67.07 4.95c.16 4.34 2.63 6.82 6.98 6.97C8.33 23.99 8.74 24 12 24s3.67-.01 4.95-.07c4.35-.15 6.82-2.63 6.98-6.97.06-1.28.07-1.69.07-4.95s-.01-3.67-.07-4.95C23.82 2.7 21.35.23 17 .07 15.72.01 15.31 0 12 0zm0 5.84a6.16 6.16 0 1 0 0 12.32 6.16 6.16 0 0 0 0-12.32zM12 16a4 4 0 1 1 0-8 4 4 0 0 1 0 8zm7.85-10.4a1.44 1.44 0 1 1-2.88 0 1.44 1.44 0 0 1 2.88 0z" />
    </svg>
  ),
  TWITTER: ({ className }) => (
    <svg viewBox="0 0 24 24" className={className} role="img" aria-label="X">
      <path fill="#FFFFFF" d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
    </svg>
  ),
  FACEBOOK: ({ className }) => (
    <svg viewBox="0 0 24 24" className={className} role="img" aria-label="Facebook">
      <circle cx="12" cy="12" r="12" fill="#1877F2" />
      <path fill="#FFFFFF" d="M16.5 15.5l.6-3.9h-3.8V9.1c0-1.1.3-2.1 2.1-2.1h1.9V3.6s-1.7-.3-3.3-.3c-3.4 0-5.6 2-5.6 5.7v2.6H4.5v3.9h3.9V24c1.6.3 3.2.3 4.8 0v-8.5h3.3z" />
    </svg>
  ),
  TWITCH: ({ className }) => (
    <svg viewBox="0 0 24 24" className={className} role="img" aria-label="Twitch">
      <path fill="#9146FF" d="M11.57 2h4.73L22 8.1V20h-6.38l-2.2-2.2h-1.7V20H5.5V5.8L6.38 2h5.2z" />
      <path fill="#FFFFFF" d="M10.87 9.5h1.5V13h-1.5V9.5zm4 0h1.5V13h-1.5V9.5z" opacity=".95" />
    </svg>
  ),
  SPOTIFY: ({ className }) => (
    <svg viewBox="0 0 24 24" className={className} role="img" aria-label="Spotify">
      <path fill="#1DB954" d="M12 0C5.4 0 0 5.4 0 12s5.4 12 12 12 12-5.4 12-12S18.66 0 12 0z" />
      <path fill="#000000" d="M17.52 17.32a.74.74 0 0 1-1.02.26 9.3 9.3 0 0 0-9.64-1.06c-.26.1-.54-.04-.64-.3-.1-.26.04-.54.3-.64a10.8 10.8 0 0 1 11.14 1.24c.26.16.34.5.18.76zm1.48-3.28c-.2-.32-.62-.44-.94-.24-2.74 1.68-6.24 2.06-10.3 1.14-.36-.08-.72.14-.8.5-.08.36.14.72.5.8 4.42 1.02 8.26.56 11.34-1.34.32-.2.44-.62.2-.86zm.12-3.42c-3.24 1.92-8.62 2.1-11.72 1.16-.42-.12-.86.12-.98.54-.12.42.12.86.54.98 3.56 1.04 9.48.84 13.14-1.34.38-.22.52-.7.3-1.08-.22-.38-.7-.52-1.08-.3z" />
    </svg>
  ),
  TELEGRAM: ({ className }) => (
    <svg viewBox="0 0 24 24" className={className} role="img" aria-label="Telegram">
      <circle cx="12" cy="12" r="12" fill="#26A5E4" />
      <path fill="#FFFFFF" d="M16.96 7.22l-3.4 8.63c-.16.42-.61.54-.96.32l-2.65-1.95-1.28 1.24c-.14.14-.32.27-.53.27l.19-2.68 4.94-4.46c.21-.19-.04-.3-.33-.11l-6.1 3.84-2.63-.82c-.57-.18-.58-.57.12-.84l10.3-3.97c.86-.31 1.61.2 1.33 1.33z" />
    </svg>
  ),
  DISCORD: ({ className }) => (
    <svg viewBox="0 0 24 24" className={className} role="img" aria-label="Discord">
      <path fill="#5865F2" d="M20.32 4.37a19.8 19.8 0 0 0-4.94-1.53.07.07 0 0 0-.08.04 14.1 14.1 0 0 0-.62 1.27 18.3 18.3 0 0 0-5.5 0A14.6 14.6 0 0 0 8.56 3.9a.07.07 0 0 0-.08-.03 19.7 19.7 0 0 0-4.95 1.53.07.07 0 0 0-.03.03A20.2 20.2 0 0 0 .1 18.14a.08.08 0 0 0 .03.05 19.9 19.9 0 0 0 6 3.03.07.07 0 0 0 .08-.02c.46-.62.87-1.28 1.22-1.97a.07.07 0 0 0-.04-.1 13 13 0 0 1-1.84-.87.07.07 0 0 1-.02-.11l.4-.32a.07.07 0 0 1 .07-.01 14.2 14.2 0 0 0 12.08 0 .07.07 0 0 1 .07.01l.4.32a.07.07 0 0 1-.02.1 13 13 0 0 1-1.84.88.07.07 0 0 0-.04.1c.36.7.77 1.36 1.23 1.98a.07.07 0 0 0 .07.03 19.8 19.8 0 0 0 6.03-3.03.08.08 0 0 0 .04-.05 20 20 0 0 0-3.4-13.73.07.07 0 0 0-.04-.03zM8.03 15.5c-1.18 0-2.16-1.08-2.16-2.42 0-1.34.96-2.42 2.16-2.42 1.2 0 2.18 1.1 2.16 2.42 0 1.34-.96 2.42-2.16 2.42zm7.95 0c-1.18 0-2.16-1.08-2.16-2.42 0-1.34.96-2.42 2.16-2.42 1.2 0 2.18 1.1 2.16 2.42 0 1.34-.96 2.42-2.16 2.42z" />
    </svg>
  ),
  TRUSTPILOT: ({ className }) => (
    <svg viewBox="0 0 24 24" className={className} role="img" aria-label="Trustpilot">
      <path fill="#00B67A" d="M12 17.3l6.2 4.5-2.4-7.3 6.2-4.5h-7.6L12 2.7 9.6 9.7H2l6.2 4.5-2.4 7.3z" />
    </svg>
  ),
  GOOGLE: ({ className }) => (
    <svg viewBox="0 0 24 24" className={className} role="img" aria-label="Google">
      <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.1z" />
      <path fill="#34A853" d="M12 23c3.24 0 5.95-1.08 7.93-2.91l-3.57-2.77c-1.08.72-2.46 1.16-4.36 1.16-3.35 0-6.19-2.26-7.2-5.3H1.23v2.84C3.2 21.3 7.24 23 12 23z" />
      <path fill="#FBBC05" d="M4.8 13.18a7.5 7.5 0 0 1 0-4.74V5.6H1.23A11.96 11.96 0 0 0 0 12c0 1.93.46 3.75 1.23 5.4l3.57-2.78z" />
      <path fill="#EA4335" d="M12 4.75c1.89 0 3.58.65 4.91 1.93l3.68-3.68C18.95 1.19 15.68 0 12 0 7.24 0 3.2 1.7 1.23 4.95l3.57 2.78c1.01-3.04 3.85-5.3 7.2-5.3z" />
    </svg>
  ),
  WEBSITE: ({ className }) => (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>
      <circle cx="12" cy="12" r="10" />
      <path d="M2 12h20" />
      <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" />
    </svg>
  ),
};

export function PlatformIcon({ platform, className = 'w-4 h-4' }: { platform: string; className?: string }) {
  const Icon = ICONS[platform.toUpperCase()];
  if (!Icon) return null;
  return <Icon className={className} />;
}
