'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { MessageSquare, Send, User, Clock, ChevronLeft, ChevronRight, Loader2, AlertTriangle, Trash2, X, RotateCcw, Search, Mail } from 'lucide-react';
import { apiClient, getApiErrorMessage } from '@/lib/api';
import { formatDate } from '@/lib/utils';
import { useAuthStore } from '@/store/auth.store';
import type { ApiResponse } from '@/types';

interface ChatMessage {
  id: string;
  role: string;
  content: string;
  isHuman: boolean;
  viaEmail: boolean;
  emailedAt: string | null;
  createdAt: string;
}

interface ChatConversation {
  id: string;
  userId: string | null;
  ipAddress: string | null;
  status: string;
  source: string;
  assignedTo: string | null;
  guestEmail: string | null;
  guestName: string | null;
  subject: string | null;
  createdAt: string;
  updatedAt: string;
  user: {
    id: string;
    username: string;
    email: string;
    displayName: string | null;
  } | null;
  messages: ChatMessage[];
  agent: {
    id: string;
    username: string;
    displayName: string | null;
  } | null;
}

const STATUS_COLORS: Record<string, string> = {
  AI_HANDLING: 'text-blue-400 bg-blue-500/10',
  PENDING_HUMAN: 'text-yellow-400 bg-yellow-500/10',
  HUMAN_HANDLING: 'text-green-400 bg-green-500/10',
  CLOSED: 'text-sc-muted bg-sc-soft/10',
};

export default function AdminAiSupportPage() {
  const { user: currentAdmin } = useAuthStore();
  const queryClient = useQueryClient();
  const [selectedChat, setSelectedChat] = useState<ChatConversation | null>(null);
  const [messageInput, setMessageInput] = useState('');
  const [mobileShowList, setMobileShowList] = useState(true);
  const sendGuardRef = useRef(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const [page, setPage] = useState(1);
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [sortOrder, setSortOrder] = useState<'newest' | 'oldest' | 'recent'>('recent');

  const { data: chatsData, isLoading: isLoadingChats } = useQuery({
    queryKey: ['admin', 'chats', page],
    queryFn: async () => {
      const res = await apiClient.get<ApiResponse<ChatConversation[]>>(
        'chat/admin/list',
      );
      return res.data.data;
    },
    refetchInterval: 15_000, // inbox-style: new email tickets and replies show up on their own
  });

  const transferMutation = useMutation({
    mutationFn: (chatId: string) =>
      apiClient.patch(`chat/admin/${chatId}/transfer`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'chats'] });
      if (selectedChat) {
        queryClient.invalidateQueries({ queryKey: ['admin', 'chat', selectedChat.id] });
      }
    },
  });

  const sendMessageMutation = useMutation({
    mutationFn: ({ chatId, message }: { chatId: string; message: string }) =>
      apiClient.post(`chat/admin/${chatId}/send`, { message }),
    onSuccess: () => {
      setMessageInput('');
      if (selectedChat) {
        queryClient.invalidateQueries({ queryKey: ['admin', 'chat', selectedChat.id] });
      }
    },
  });

  const closeMutation = useMutation({
    mutationFn: (chatId: string) =>
      apiClient.patch(`chat/admin/${chatId}/close`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'chats'] });
      if (selectedChat) {
        queryClient.invalidateQueries({ queryKey: ['admin', 'chat', selectedChat.id] });
      }
    },
  });

  const reopenMutation = useMutation({
    mutationFn: (chatId: string) =>
      apiClient.patch(`chat/admin/${chatId}/reopen`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'chats'] });
      if (selectedChat) {
        queryClient.invalidateQueries({ queryKey: ['admin', 'chat', selectedChat.id] });
      }
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (chatId: string) =>
      apiClient.delete(`chat/admin/${chatId}`),
    onSuccess: () => {
      setSelectedChat(null);
      setMobileShowList(true);
      queryClient.invalidateQueries({ queryKey: ['admin', 'chats'] });
    },
  });

  const deleteAllMutation = useMutation({
    mutationFn: () =>
      apiClient.delete('chat/admin/all'),
    onSuccess: () => {
      setSelectedChat(null);
      setMobileShowList(true);
      queryClient.invalidateQueries({ queryKey: ['admin', 'chats'] });
    },
  });

  const { data: selectedChatData, isLoading: isLoadingChat } = useQuery({
    queryKey: ['admin', 'chat', selectedChat?.id],
    queryFn: async () => {
      if (!selectedChat) return null;
      const res = await apiClient.get<ApiResponse<ChatConversation>>(
        `chat/admin/${selectedChat.id}`,
      );
      return res.data.data;
    },
    enabled: !!selectedChat,
    refetchInterval: 10_000,
  });

  const handleTransfer = (chatId: string) => {
    if (confirm('Take over this conversation?')) {
      transferMutation.mutate(chatId);
    }
  };

  const handleSendMessage = () => {
    if (!messageInput.trim() || !selectedChat || sendGuardRef.current) return;
    sendGuardRef.current = true;
    sendMessageMutation.mutate(
      {
        chatId: selectedChat.id,
        message: messageInput.trim(),
      },
      { onSettled: () => { sendGuardRef.current = false; } },
    );
  };

  const handleClose = (chatId: string) => {
    if (confirm('Close this conversation?')) {
      closeMutation.mutate(chatId);
    }
  };

  const handleReopen = (chatId: string) => {
    if (confirm('Reopen this conversation?')) {
      reopenMutation.mutate(chatId);
    }
  };

  const handleDelete = (chatId: string) => {
    if (confirm('Delete this conversation? This action cannot be undone.')) {
      deleteMutation.mutate(chatId);
    }
  };

  const handleDeleteAll = () => {
    if (confirm('Delete ALL conversations? This action cannot be undone.')) {
      deleteAllMutation.mutate();
    }
  };

  const currentChat = selectedChatData || selectedChat;

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [currentChat?.messages?.length, currentChat?.id]);

  const filteredChats = useMemo(() => {
    let list = chatsData ?? [];
    const term = searchTerm.trim().toLowerCase();
    if (term) {
      list = list.filter((c) =>
        c.user?.username?.toLowerCase().includes(term) ||
        c.user?.email?.toLowerCase().includes(term) ||
        c.user?.displayName?.toLowerCase().includes(term) ||
        c.guestEmail?.toLowerCase().includes(term) ||
        c.guestName?.toLowerCase().includes(term) ||
        c.subject?.toLowerCase().includes(term) ||
        c.messages?.some((m) => m.content.toLowerCase().includes(term)) ||
        c.id.toLowerCase().includes(term),
      );
    }
    if (statusFilter !== 'ALL') {
      list = list.filter((c) => c.status === statusFilter);
    }
    const sorted = [...list];
    if (sortOrder === 'newest') sorted.sort((a, b) => +new Date(b.createdAt) - +new Date(a.createdAt));
    else if (sortOrder === 'oldest') sorted.sort((a, b) => +new Date(a.createdAt) - +new Date(b.createdAt));
    else sorted.sort((a, b) => +new Date(b.updatedAt) - +new Date(a.updatedAt));
    return sorted;
  }, [chatsData, searchTerm, statusFilter, sortOrder]);

  // Full-viewport messenger layout: the negative margins cancel the admin
  // shell's main padding + scroll pad, so the page fills exactly viewport
  // minus topbar (and cookie bar when present). No page scroll - the list
  // and messages scroll inside their own panes, input stays glued to bottom.
  return (
    <div className="-m-6 -mb-[calc(9rem_+_var(--consent-bar-h,0px))] flex h-[calc(100dvh-3.5rem-var(--consent-bar-h,0px))] flex-col">
      <div className="shrink-0 flex items-center justify-between gap-3 px-4 sm:px-6 pt-4 pb-3">
        <div className="min-w-0">
          <h1 className="text-lg font-bold text-sc-text leading-tight">Support</h1>
          <p className="text-xs text-sc-muted hidden sm:block">Chat and email tickets in one inbox</p>
        </div>
        <button
          onClick={handleDeleteAll}
          disabled={deleteAllMutation.isPending}
          className="shrink-0 px-3 py-1.5 bg-red-500/10 hover:bg-red-500/20 text-red-400 hover:text-red-300 border border-red-500/30 rounded-lg text-xs font-medium transition-colors disabled:opacity-50"
        >
          {deleteAllMutation.isPending ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : (
            <>
              <Trash2 className="w-3.5 h-3.5 inline mr-1.5" />
              Delete All
            </>
          )}
        </button>
      </div>

      <div className="flex-1 min-h-0 flex mx-4 mb-4 sm:mx-6 sm:mb-6 bg-surface border border-surface-border rounded-xl overflow-hidden">
        {/* Chat List */}
        <div className={`${mobileShowList ? 'flex' : 'hidden'} lg:flex w-full lg:w-80 lg:shrink-0 flex-col lg:border-r border-surface-border`}>
          <div className="shrink-0 p-3 border-b border-surface-border space-y-2">
            <h2 className="font-semibold text-sc-text text-sm">Conversations</h2>
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-sc-dim pointer-events-none" />
              <input
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search user, message, or ID..."
                className="w-full pl-9 pr-3 py-2 bg-surface-hover border border-surface-border rounded-lg text-sm text-sc-text placeholder-sc-dim focus:outline-none focus:ring-2 focus:ring-brand-500"
              />
            </div>
            <div className="flex gap-2">
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="flex-1 px-2 py-1.5 bg-surface-hover border border-surface-border rounded-lg text-xs text-sc-text focus:outline-none focus:ring-2 focus:ring-brand-500"
                aria-label="Filter by status"
              >
                <option value="ALL">All statuses</option>
                <option value="AI_HANDLING">AI Handling</option>
                <option value="PENDING_HUMAN">Pending Human</option>
                <option value="HUMAN_HANDLING">Human Handling</option>
                <option value="CLOSED">Closed</option>
              </select>
              <select
                value={sortOrder}
                onChange={(e) => setSortOrder(e.target.value as 'newest' | 'oldest' | 'recent')}
                className="flex-1 px-2 py-1.5 bg-surface-hover border border-surface-border rounded-lg text-xs text-sc-text focus:outline-none focus:ring-2 focus:ring-brand-500"
                aria-label="Sort conversations"
              >
                <option value="newest">Newest first</option>
                <option value="oldest">Oldest first</option>
                <option value="recent">Recently active</option>
              </select>
            </div>
          </div>
          
          {isLoadingChats ? (
            <div className="flex items-center justify-center p-8">
              <Loader2 className="w-6 h-6 text-sc-dim animate-spin" />
            </div>
          ) : (
            <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-surface-border">
              {filteredChats.map((chat) => (
                <button
                  key={chat.id}
                  onClick={() => { setSelectedChat(chat); setMobileShowList(false); }}
                  className={`w-full p-3 text-left hover:bg-surface-hover transition-colors ${
                    selectedChat?.id === chat.id ? 'bg-surface-hover' : ''
                  }`}
                >
                  <div className="flex items-start justify-between gap-2 mb-1">
                    <div className="flex items-center gap-2 min-w-0">
                      {chat.source === 'EMAIL' ? (
                        <Mail className="w-4 h-4 text-amber-400 shrink-0" aria-label="Email ticket" />
                      ) : (
                        <MessageSquare className="w-4 h-4 text-sc-dim shrink-0" aria-label="Chat ticket" />
                      )}
                      <span className="text-sm font-medium text-sc-text truncate">
                        {chat.user?.username || chat.guestName || 'Anonymous'}
                      </span>
                    </div>
                    <span className={`text-xs px-2 py-0.5 rounded-full shrink-0 ${STATUS_COLORS[chat.status]}`}>
                      {chat.status.replace('_', ' ')}
                    </span>
                  </div>
                  {chat.messages?.length > 0 && (
                    <p className="text-xs text-sc-dim truncate mb-1">
                      {chat.source === 'EMAIL' && chat.subject ? `${chat.subject} · ` : ''}
                      {chat.messages[chat.messages.length - 1].content}
                    </p>
                  )}
                  <div className="text-xs text-sc-dim flex items-center gap-2">
                    <Clock className="w-3 h-3" />
                    {formatDate(chat.updatedAt || chat.createdAt)}
                    {chat.agent && (
                      <span className="truncate">
                        · {chat.agent.displayName || chat.agent.username}
                      </span>
                    )}
                  </div>
                </button>
              ))}
              
              {filteredChats.length === 0 && (
                <div className="p-8 text-center text-sc-dim">
                  <MessageSquare className="w-8 h-8 mx-auto mb-2 opacity-50" />
                  <p>{searchTerm || statusFilter !== 'ALL' ? 'No conversations match your filters' : 'No conversations yet'}</p>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Chat Detail */}
        <div className={`${mobileShowList ? 'hidden' : 'flex'} lg:flex flex-1 min-w-0 flex-col`}>
          {currentChat ? (
            <>
              {/* Header */}
              <div className="shrink-0 p-4 border-b border-surface-border flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <button
                    onClick={() => setMobileShowList(true)}
                    className="lg:hidden p-1.5 -ml-1.5 text-sc-muted hover:text-sc-text"
                    aria-label="Back to conversations"
                  >
                    <ChevronLeft className="w-5 h-5" />
                  </button>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <h3 className="font-semibold text-sc-text truncate">
                        {currentChat.user?.username || currentChat.guestName || 'Anonymous User'}
                      </h3>
                      <span className={`shrink-0 inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded-full font-medium ${
                        currentChat.source === 'EMAIL'
                          ? 'text-amber-400 bg-amber-500/10'
                          : 'text-blue-400 bg-blue-500/10'
                      }`}>
                        {currentChat.source === 'EMAIL' ? <Mail className="w-3 h-3" /> : <MessageSquare className="w-3 h-3" />}
                        {currentChat.source === 'EMAIL' ? 'Email' : 'Chat'}
                      </span>
                    </div>
                    <p className="text-xs text-sc-dim truncate">
                      {currentChat.user?.email || currentChat.guestEmail || currentChat.ipAddress || 'Unknown'}
                      {' · '}ENG-{currentChat.id.slice(0, 8)}
                      {currentChat.subject ? ` · ${currentChat.subject}` : ''}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-end gap-2">
                  {(currentChat.status === 'AI_HANDLING' || currentChat.status === 'PENDING_HUMAN') && (
                    <button
                      onClick={() => handleTransfer(currentChat.id)}
                      disabled={transferMutation.isPending}
                      className="px-3 py-1.5 bg-brand-500 hover:bg-brand-600 disabled:bg-surface-border text-sc-text text-sm rounded-lg transition-colors"
                    >
                      {transferMutation.isPending ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        'Take Over'
                      )}
                    </button>
                  )}
                  {currentChat.status === 'CLOSED' && (
                    <button
                      onClick={() => handleReopen(currentChat.id)}
                      disabled={reopenMutation.isPending}
                      className="px-3 py-1.5 bg-green-500/10 hover:bg-green-500/20 text-green-400 border border-green-500/30 text-sm rounded-lg transition-colors"
                    >
                      {reopenMutation.isPending ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <>
                          <RotateCcw className="w-4 h-4 inline mr-1" />
                          Reopen
                        </>
                      )}
                    </button>
                  )}
                  {currentChat.status !== 'CLOSED' && (
                    <button
                      onClick={() => handleClose(currentChat.id)}
                      disabled={closeMutation.isPending}
                      className="px-3 py-1.5 bg-sc-soft/10 hover:bg-sc-soft/20 text-sc-muted border border-sc-border/30 text-sm rounded-lg transition-colors"
                    >
                      {closeMutation.isPending ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <>
                          <X className="w-4 h-4 inline mr-1" />
                          Close
                        </>
                      )}
                    </button>
                  )}
                  <button
                    onClick={() => handleDelete(currentChat.id)}
                    disabled={deleteMutation.isPending}
                    className="px-3 py-1.5 bg-red-500/10 hover:bg-red-500/20 text-red-400 border border-red-500/30 text-sm rounded-lg transition-colors"
                  >
                    {deleteMutation.isPending ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <>
                        <Trash2 className="w-4 h-4 inline mr-1" />
                        Delete
                      </>
                    )}
                  </button>
                </div>
              </div>

              {/* Messages */}
              <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-4">
                {isLoadingChat ? (
                  <div className="flex items-center justify-center h-full">
                    <Loader2 className="w-6 h-6 text-sc-dim animate-spin" />
                  </div>
                ) : (
                  currentChat.messages.map((msg) => {
                    const isPerson = msg.role === 'USER';
                    return (
                      <div
                        key={msg.id}
                        className={`flex ${isPerson ? 'justify-start' : 'justify-end'}`}
                      >
                        <div
                          className={`max-w-[80%] px-4 py-2.5 text-sm ${
                            isPerson
                              ? 'rounded-2xl rounded-bl-md bg-surface-hover text-sc-text'
                              : msg.isHuman
                              ? 'rounded-2xl rounded-br-md bg-brand-500/20 text-brand-300 border border-brand-500/30'
                              : 'rounded-2xl rounded-br-md bg-surface-hover text-sc-text'
                          }`}
                        >
                          <p className={`text-xs mb-1 font-medium ${
                            isPerson
                              ? 'text-sc-dim'
                              : msg.isHuman
                              ? 'text-brand-400'
                              : 'text-sc-dim'
                          }`}>
                            {isPerson
                              ? (currentChat.user?.displayName || currentChat.user?.username || currentChat.guestName || 'Guest')
                              : msg.isHuman
                              ? 'You'
                              : 'AI'}
                            {msg.viaEmail && <span className="text-amber-400/80"> · via email</span>}
                          </p>
                          <p className="whitespace-pre-wrap break-words">{msg.content}</p>
                          <p className="text-xs text-sc-dim mt-1">
                            {formatDate(msg.createdAt)}
                            {!isPerson && msg.isHuman && msg.emailedAt && (
                              <span className="text-sc-dim"> · emailed</span>
                            )}
                          </p>
                        </div>
                      </div>
                    );
                  })
                )}
                <div ref={messagesEndRef} />
              </div>

              {/* Input - reply is open while a human owns or is about to own the ticket */}
              {(currentChat.status === 'HUMAN_HANDLING' || currentChat.status === 'PENDING_HUMAN') && (
                <div className="shrink-0 p-4 border-t border-surface-border">
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={messageInput}
                      onChange={(e) => setMessageInput(e.target.value)}
                      onKeyPress={(e) => e.key === 'Enter' && handleSendMessage()}
                      placeholder="Type your response..."
                      className="flex-1 bg-surface-hover border border-surface-border rounded-xl px-4 py-2.5 text-sm text-sc-text placeholder-sc-dim focus:outline-none focus:border-brand-500/50 transition-colors"
                      disabled={sendMessageMutation.isPending}
                    />
                    <button
                      onClick={handleSendMessage}
                      disabled={!messageInput.trim() || sendMessageMutation.isPending}
                      className="p-2.5 bg-brand-500 hover:bg-brand-600 disabled:bg-surface-border disabled:text-sc-dim text-sc-text rounded-xl transition-colors"
                    >
                      {sendMessageMutation.isPending ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Send className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                </div>
              )}
            </>
          ) : (
            <div className="flex items-center justify-center h-full text-sc-dim">
              <div className="text-center">
                <MessageSquare className="w-12 h-12 mx-auto mb-3 opacity-50" />
                <p>Select a conversation to view</p>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
