'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  LayoutDashboard, Users, Megaphone, Flag,
  ScrollText, Zap, LogOut, ShieldAlert, BarChart2, Settings2, MessageSquare, Trophy, DollarSign, Banknote,
  Menu, X, Bell, Loader2, Mail, ListOrdered, Webhook, ShoppingBag, Globe, Swords, FileText, Bot,
} from 'lucide-react';
import { useAuthStore, type AuthUser } from '@/store/auth.store';
import { AuthGuard } from '@/components/auth-guard';
import { AdminPinModal } from '@/components/admin-pin-modal';
import { AuthenticatedProviders } from '@/app/providers';
import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useQueryClient, useQuery } from '@tanstack/react-query';
import { apiClient } from '@/lib/api';
import { useSocketEvent } from '@/hooks/use-socket';
import { useToast } from '@/components/toast-provider';
import { BrandLogo } from '@/components/brand-logo';

const navItems = [
  { href: '/admin', icon: LayoutDashboard, label: 'Overview', exact: true },
  { href: '/admin/analytics', icon: BarChart2, label: 'Analytics' },
  { href: '/admin/traffic', icon: Globe, label: 'Visitor analytics' },
  { href: '/admin/revenue', icon: DollarSign, label: 'Revenue' },
  { href: '/admin/finances', icon: Banknote, label: 'Finances' },
  { href: '/admin/users', icon: Users, label: 'Users' },
  { href: '/admin/campaigns', icon: Megaphone, label: 'Campaigns' },
  { href: '/admin/aisupport', icon: MessageSquare, label: 'AI Support' },
  { href: '/admin/chatmoderation', icon: MessageSquare, label: 'Chat Moderation' },
  { href: '/admin/rooms', icon: Swords, label: 'P2P Rooms' },
  { href: '/admin/forum', icon: MessageSquare, label: 'Forum' },
  { href: '/admin/gamification', icon: Trophy, label: 'Gamification' },
  { href: '/admin/abuse', icon: ShieldAlert, label: 'Abuse' },
  { href: '/admin/reports', icon: Flag, label: 'Reports' },
  { href: '/admin/notifications', icon: Bell, label: 'Notifications' },
  { href: '/admin/auditlog', icon: ScrollText, label: 'Audit Log' },
  { href: '/admin/communications', icon: Mail, label: 'Communications' },
  { href: '/admin/store', icon: ShoppingBag, label: 'Store' },
  { href: '/admin/blog', icon: FileText, label: 'Blog' },
  { href: '/admin/queues', icon: ListOrdered, label: 'Queues' },
];

function canAccessAdmin(user: AuthUser | null): boolean {
  if (!user) return false;
  if (!['ADMIN', 'MODERATOR', 'SUPER_ADMIN'].includes(user.role)) return false;
  return user.twoFactorEnabled;
}

export function AdminShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { user, logout, adminPin } = useAuthStore();
  const [mobileOpen, setMobileOpen] = useState(false);

  // Check whether this admin user has a PIN configured on the backend
  const { data: pinStatus } = useQuery({
    queryKey: ['admin-pin-status'],
    queryFn: async () => {
      const res = await apiClient.get<{ data: { hasPin: boolean } }>('auth/admin-pin/status');
      return res.data.data;
    },
    enabled: !!user && ['ADMIN', 'MODERATOR', 'SUPER_ADMIN'].includes(user.role),
    staleTime: Infinity,
  });

  useEffect(() => {
    if (mobileOpen) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = '';
    }
    return () => { document.body.style.overflow = ''; };
  }, [mobileOpen]);

  // Redirect admins without 2FA to security settings
  useEffect(() => {
    if (user && !canAccessAdmin(user)) {
      void router.replace('/settings/security?admin_2fa_required=true');
    }
  }, [user, router]);

  // Proactively prompt for PIN if user has one configured but none in store
  useEffect(() => {
    if (pinStatus === undefined) return;
    if (pinStatus.hasPin && !adminPin) {
      (window as unknown as { __adminPinRequired?: boolean }).__adminPinRequired = true;
      window.dispatchEvent(new CustomEvent('admin:pin-required'));
    }
  }, [pinStatus, adminPin]);

  // Invalidate admin queries when PIN is verified so current page refetches
  useEffect(() => {
    const handlePinVerified = () => {
      void queryClient.invalidateQueries({ queryKey: ['admin'] });
    };
    window.addEventListener('admin:pin-verified', handlePinVerified);
    return () => window.removeEventListener('admin:pin-verified', handlePinVerified);
  }, [queryClient]);

  // Real-time admin alert: crypto deposit failed auto-verification
  const { addToast } = useToast();
  useSocketEvent<{
    depositId: string;
    userId: string;
    method: string;
    amount: number;
    currency: string;
    reason: string;
    txHash: string;
  }>('admin:deposit-failed', (payload) => {
    addToast(
      `${payload.method} deposit ${payload.depositId.slice(0, 8)}… failed: ${payload.reason}. Check Finances.`,
      'error',
      10_000,
    );
    void queryClient.invalidateQueries({ queryKey: ['admin', 'finances'] });
  });

  // If user lacks 2FA, show nothing while redirecting
  if (user && !canAccessAdmin(user)) {
    return (
      <div className="min-h-screen bg-sc flex items-center justify-center">
        <Loader2 className="w-6 h-6 animate-spin text-sc-dim" />
      </div>
    );
  }

  return (
    <AuthGuard roles={['ADMIN', 'MODERATOR', 'SUPER_ADMIN']}>
      <AuthenticatedProviders>
        <div className="h-dvh bg-sc flex">
      {/* Sidebar */}
      <aside className="w-60 flex-shrink-0 border-r border-surface-border flex flex-col hidden md:flex">
        <div className="p-5 border-b border-surface-border">
          <Link href="/admin" className="flex items-center gap-2" aria-label="Engganyo admin">
            <BrandLogo className="h-7 w-7" wordmarkClassName="text-base" size={28} />
            <span className="px-1.5 py-0.5 bg-red-500/15 text-red-300 border border-red-500/30 text-[10px] font-bold uppercase tracking-wider">Admin</span>
          </Link>
        </div>

        <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto scrollbar-thin">
          {navItems.map((item) => {
            const isActive = item.exact ? pathname === item.href : pathname.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm transition-all ${
                  isActive
                    ? 'bg-red-500/15 text-red-300 border border-red-500/20'
                    : 'text-sc-muted hover:text-sc-text hover:bg-surface-hover'
                }`}
              >
                <item.icon className="w-4 h-4 shrink-0" />
                {item.label}
              </Link>
            );
          })}
        </nav>

        <div className="px-3 pb-4 border-t border-surface-border pt-4 space-y-1">
          {user?.role === 'SUPER_ADMIN' && (
            <>
              <Link
                href="/admin/serverconfig"
                className={`flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm transition-all ${
                  pathname.startsWith('/admin/serverconfig')
                    ? 'bg-amber-500/15 text-amber-300 border border-amber-500/20'
                    : 'text-sc-muted hover:text-sc-text hover:bg-surface-hover'
                }`}
              >
                <Settings2 className="w-4 h-4 shrink-0" />
                Server Config
              </Link>
              <Link
                href="/admin/telegrambot"
                className={`flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm transition-all ${
                  pathname.startsWith('/admin/telegrambot')
                    ? 'bg-amber-500/15 text-amber-300 border border-amber-500/20'
                    : 'text-sc-muted hover:text-sc-text hover:bg-surface-hover'
                }`}
              >
                <Bot className="w-4 h-4 shrink-0" />
                Telegram Bot
              </Link>
              <Link
                href="/admin/webhooks"
                className={`flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm transition-all ${
                  pathname.startsWith('/admin/webhooks')
                    ? 'bg-amber-500/15 text-amber-300 border border-amber-500/20'
                    : 'text-sc-muted hover:text-sc-text hover:bg-surface-hover'
                }`}
              >
                <Webhook className="w-4 h-4 shrink-0" />
                Webhooks
              </Link>
            </>
          )}
          <Link
            href="/dashboard"
            className="flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm text-sc-muted hover:text-sc-text hover:bg-surface-hover transition-all"
          >
            <Zap className="w-4 h-4" />
            Back to App
          </Link>
          <button
            onClick={logout}
            className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm text-sc-muted hover:text-red-400 hover:bg-red-500/10 transition-all"
          >
            <LogOut className="w-4 h-4" />
            Sign out
          </button>
        </div>
      </aside>

      {/* Content */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-14 border-b border-surface-border flex items-center justify-between px-4 sm:px-6 shrink-0">
          <div className="flex items-center gap-3 md:hidden">
            <button
              onClick={() => setMobileOpen(true)}
              className="p-2 rounded-lg hover:bg-surface-hover text-sc-muted hover:text-sc-text transition-colors"
              aria-label="Open menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <Link href="/admin" className="flex items-center" aria-label="Engganyo admin">
              <BrandLogo className="h-6 w-6" wordmarkClassName="text-sm" size={24} />
            </Link>
          </div>
          <div className="flex items-center gap-2 text-xs text-sc-dim min-w-0">
            <ShieldAlert className="w-3.5 h-3.5 text-red-400 shrink-0 hidden sm:block" />
            <span className="text-red-400 font-medium hidden sm:inline">Admin Panel</span>
            <span className="hidden sm:inline">·</span>
            <span className="truncate max-w-[7rem] sm:max-w-none">{user?.username}</span>
            <span className="px-1.5 py-0.5 bg-red-500/10 text-red-400 rounded text-xs shrink-0">{user?.role}</span>
          </div>
        </header>
        <main className="flex-1 overflow-auto scrollbar-thin p-6 pb-[calc(1.5rem_+_var(--consent-bar-h))] [scroll-padding-bottom:calc(1rem_+_var(--consent-bar-h))]">
          {pinStatus?.hasPin && !adminPin ? (
            <div className="h-full flex items-center justify-center text-sc-dim text-sm">
              Admin access requires PIN verification
            </div>
          ) : (
            children
          )}
        </main>
      </div>

      {/* Mobile drawer */}
      {mobileOpen && (
        <>
          <div
            className="fixed inset-0 bg-black/60 z-40 md:hidden"
            onClick={() => setMobileOpen(false)}
          />
          <div className="fixed inset-y-0 left-0 w-60 bg-sc-panel border-r border-sc-border z-[45] flex flex-col md:hidden">
            <div className="p-5 border-b border-surface-border flex items-center justify-between">
              <Link href="/admin" className="flex items-center gap-2" onClick={() => setMobileOpen(false)}>
                <div className="w-8 h-8 rounded-lg bg-red-600 flex items-center justify-center">
                  <ShieldAlert className="w-4 h-4 text-sc-text" />
                </div>
                <span className="font-bold text-base tracking-tight text-sc-text">Admin</span>
              </Link>
              <button
                onClick={() => setMobileOpen(false)}
                className="p-1 rounded-lg hover:bg-surface-hover text-sc-muted hover:text-sc-text transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto scrollbar-thin">
              {navItems.map((item) => {
                const isActive = item.exact ? pathname === item.href : pathname.startsWith(item.href);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => setMobileOpen(false)}
                    className={`flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm transition-all ${
                      isActive
                        ? 'bg-red-500/15 text-red-300 border border-red-500/20'
                        : 'text-sc-muted hover:text-sc-text hover:bg-surface-hover'
                    }`}
                  >
                    <item.icon className="w-4 h-4 shrink-0" />
                    {item.label}
                  </Link>
                );
              })}
            </nav>
            <div className="px-3 pb-4 border-t border-surface-border pt-4 space-y-1">
              {user?.role === 'SUPER_ADMIN' && (
                <>
                  <Link
                    href="/admin/serverconfig"
                    onClick={() => setMobileOpen(false)}
                    className={`flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm transition-all ${
                      pathname.startsWith('/admin/serverconfig')
                        ? 'bg-amber-500/15 text-amber-300 border border-amber-500/20'
                        : 'text-sc-muted hover:text-sc-text hover:bg-surface-hover'
                    }`}
                  >
                    <Settings2 className="w-4 h-4 shrink-0" />
                    Server Config
                  </Link>
                  <Link
                    href="/admin/telegrambot"
                    onClick={() => setMobileOpen(false)}
                    className={`flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm transition-all ${
                      pathname.startsWith('/admin/telegrambot')
                        ? 'bg-amber-500/15 text-amber-300 border border-amber-500/20'
                        : 'text-sc-muted hover:text-sc-text hover:bg-surface-hover'
                    }`}
                  >
                    <Bot className="w-4 h-4 shrink-0" />
                    Telegram Bot
                  </Link>
                  <Link
                    href="/admin/webhooks"
                    onClick={() => setMobileOpen(false)}
                    className={`flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm transition-all ${
                      pathname.startsWith('/admin/webhooks')
                        ? 'bg-amber-500/15 text-amber-300 border border-amber-500/20'
                        : 'text-sc-muted hover:text-sc-text hover:bg-surface-hover'
                    }`}
                  >
                    <Webhook className="w-4 h-4 shrink-0" />
                    Webhooks
                  </Link>
                </>
              )}
              <Link
                href="/dashboard"
                onClick={() => setMobileOpen(false)}
                className="flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm text-sc-muted hover:text-sc-text hover:bg-surface-hover transition-all"
              >
                <Zap className="w-4 h-4" />
                Back to App
              </Link>
              <button
                onClick={() => { setMobileOpen(false); logout(); }}
                className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm text-sc-muted hover:text-red-400 hover:bg-red-500/10 transition-all"
              >
                <LogOut className="w-4 h-4" />
                Sign out
              </button>
            </div>
          </div>
        </>
      )}

      {/* Admin PIN verification modal */}
      <AdminPinModal />
    </div>
      </AuthenticatedProviders>
    </AuthGuard>
  );
}
