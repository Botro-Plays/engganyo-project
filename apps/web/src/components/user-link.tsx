'use client';

import Link from 'next/link';
import { getInitials } from '@/lib/utils';
import { resolveCosmeticStyles, type EquippedCosmetic } from '@/lib/cosmetics';

interface UserLinkProps {
  user: {
    id?: string;
    username: string;
    displayName?: string | null;
    avatarUrl?: string | null;
  };
  /** Equipped cosmetics (e.g. avatar_frame) resolved from useCosmeticsMap */
  cosmetics?: EquippedCosmetic[];
  showAvatar?: boolean;
  size?: 'sm' | 'md';
  className?: string;
}

export function UserLink({ user, cosmetics, showAvatar = true, size = 'sm', className }: UserLinkProps) {
  const name = user.displayName ?? user.username;
  const avatarSize = size === 'md' ? 'w-8 h-8 text-xs' : 'w-6 h-6 text-[10px]';
  const { frameClass, frameStyle } = resolveCosmeticStyles(cosmetics);

  return (
    <Link
      href={`/users/${user.username}`}
      className={`inline-flex items-center gap-2 hover:opacity-80 transition-opacity ${className ?? ''}`}
    >
      {showAvatar && (
        <div
          className={`${avatarSize} rounded-full bg-gradient-brand flex items-center justify-center text-sc-text font-bold shrink-0 overflow-hidden ${frameClass}`}
          style={frameStyle}
        >
          {user.avatarUrl ? (
            <img src={user.avatarUrl} alt={name} className="w-full h-full object-cover" />
          ) : (
            getInitials(name)
          )}
        </div>
      )}
      <span className="text-sm font-medium text-sc-text truncate">{name}</span>
      {user.displayName && (
        <span className="text-xs text-sc-dim hidden sm:inline truncate">@{user.username}</span>
      )}
    </Link>
  );
}
