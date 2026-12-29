'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AtSign, Loader2, Trash2, UserPlus } from 'lucide-react';

import { getApiErrorMessage } from '@/lib/api';
import {
  socialApi,
  type SocialWorkspace,
  type WorkspaceRole,
} from './social-api';

const ROLES: WorkspaceRole[] = ['OWNER', 'EDITOR', 'VIEWER'];
const ROLE_DESC: Record<WorkspaceRole, string> = {
  OWNER: 'Full control, can delete the workspace',
  EDITOR: 'Can create, edit and publish posts',
  VIEWER: 'Read only',
};

export function MembersTab({ workspace }: { workspace: SocialWorkspace }) {
  const qc = useQueryClient();
  const [identifier, setIdentifier] = useState('');
  const [role, setRole] = useState<WorkspaceRole>('EDITOR');

  const members = useQuery({
    queryKey: ['social', 'members', workspace.id],
    queryFn: () => socialApi.members(workspace.id),
  });
  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ['social', 'members', workspace.id] });
    void qc.invalidateQueries({ queryKey: ['social', 'workspaces'] });
  };
  const add = useMutation({
    mutationFn: () => socialApi.addMember(workspace.id, identifier.trim(), role),
    onSuccess: () => {
      setIdentifier('');
      invalidate();
    },
  });
  const updateRole = useMutation({
    mutationFn: ({ memberId, role: r }: { memberId: string; role: WorkspaceRole }) =>
      socialApi.updateMember(workspace.id, memberId, r),
    onSuccess: invalidate,
  });
  const remove = useMutation({
    mutationFn: (memberId: string) => socialApi.removeMember(workspace.id, memberId),
    onSuccess: invalidate,
  });

  return (
    <div className="space-y-4">
      <form
        className="card-glass flex flex-wrap items-end gap-3 rounded-xl border border-surface-border p-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (identifier.trim()) add.mutate();
        }}
      >
        <div className="min-w-[16rem] flex-1">
          <label className="block text-xs font-medium text-sc-dim">Email or username</label>
          <div className="relative mt-1">
            <AtSign className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-sc-dim" />
            <input
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              placeholder="name@email.com or username"
              className="w-full rounded-lg border border-surface-border bg-surface-hover py-2 pl-9 pr-3 text-sm text-sc-text placeholder:text-sc-dim focus:outline-none focus:ring-2 focus:ring-brand-500"
            />
          </div>
        </div>
        <div>
          <label className="block text-xs font-medium text-sc-dim">Role</label>
          <select
            value={role}
            onChange={(e) => setRole(e.target.value as WorkspaceRole)}
            className="mt-1 rounded-lg border border-surface-border bg-surface-hover px-3 py-2 text-sm text-sc-text focus:outline-none focus:ring-2 focus:ring-brand-500"
          >
            {ROLES.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
        </div>
        <button
          type="submit"
          disabled={!identifier.trim() || add.isPending}
          className="inline-flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-500 disabled:opacity-50"
        >
          {add.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <UserPlus className="h-4 w-4" />}
          Add Member
        </button>
        {add.error && (
          <p role="alert" className="w-full text-xs text-red-300">
            {getApiErrorMessage(add.error)}
          </p>
        )}
      </form>

      <div className="card-glass rounded-xl border border-surface-border p-5">
        {members.isLoading && (
          <div className="flex justify-center py-8">
            <Loader2 className="h-5 w-5 animate-spin text-sc-dim" />
          </div>
        )}
        <ul className="divide-y divide-surface-border">
          {(members.data ?? []).map((m) => (
            <li key={m.id} className="flex items-center justify-between gap-3 py-3">
              <div className="flex items-center gap-3">
                <span className="flex h-9 w-9 items-center justify-center rounded-full bg-surface-hover text-sm font-semibold text-sc-text">
                  {(m.user.displayName ?? m.user.username).slice(0, 2).toUpperCase()}
                </span>
                <div>
                  <p className="text-sm font-medium text-sc-text">
                    {m.user.displayName ?? m.user.username}
                    <span className="ml-2 text-xs text-sc-dim">@{m.user.username}</span>
                  </p>
                  <p className="text-xs text-sc-dim">{ROLE_DESC[m.role]}</p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                {m.userId === workspace.ownerId ? (
                  <span className="rounded-lg border border-brand-500/40 bg-brand-500/10 px-2.5 py-1.5 text-xs font-semibold text-brand-300">
                    Owner
                  </span>
                ) : (
                  <>
                    <select
                      value={m.role}
                      disabled={updateRole.isPending}
                      onChange={(e) =>
                        updateRole.mutate({ memberId: m.id, role: e.target.value as WorkspaceRole })
                      }
                      className="rounded-lg border border-surface-border bg-surface-hover px-2.5 py-1.5 text-xs text-sc-text focus:outline-none focus:ring-2 focus:ring-brand-500"
                    >
                      {ROLES.map((r) => (
                        <option key={r} value={r}>
                          {r}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      aria-label="Remove member"
                      disabled={remove.isPending}
                      onClick={() => {
                        if (window.confirm(`Remove ${m.user.displayName ?? m.user.username}?`))
                          remove.mutate(m.id);
                      }}
                      className="rounded-lg p-1.5 text-sc-dim hover:bg-red-500/10 hover:text-red-300 disabled:opacity-40"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
