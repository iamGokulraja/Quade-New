import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  Bell,
  BellOff,
  Check,
  CheckCheck,
  FileText,
  MessageCircle,
  MessageSquarePlus,
  PanelRight,
  Paperclip,
  Phone,
  PhoneOff,
  Pin,
  RefreshCw,
  Search,
  Send,
  Smile,
  UserRound,
  Users,
  UsersRound,
  Video,
  X,
} from 'lucide-react';
import DashboardLayout from '../../layouts/DashboardLayout';
import CallModal, { CallState } from '../../components/CallModal';
import {
  authAPI,
  chatCallsAPI,
  IncomingCallInvite,
  teamChatAPI,
  TeamChatMessage,
  TeamChatSearchHit,
  TeamChatThread,
  TeamChatUser,
} from '../../lib/api';

const EMOJI_GRID = [
  '😀', '😁', '😂', '🤣', '😊', '😍', '😘', '😎',
  '🤔', '😅', '😳', '😭', '😡', '🥳', '🫡', '🙏',
  '👍', '👎', '👏', '🙌', '💪', '🤝', '👌', '✌️',
  '🔥', '✨', '🎉', '💯', '❤️', '💙', '✅', '❌',
  '⭐', '🚀', '📌', '📎', '📞', '📅', '⏰', '☕',
  '🍕', '🍾', '⚽', '🎯', '💡', '🛠️', '📐', '📏',
];

const TABS: Array<['groups' | 'direct' | 'files', string, React.ComponentType<{ className?: string }>]> = [
  ['groups', 'Groups', UsersRound],
  ['direct', 'Direct', UserRound],
  ['files', 'Files', FileText],
];

function fmtTime(iso?: string | null) {
  if (!iso) return '';
  const normalized = /[zZ]|[+-]\d{2}:\d{2}$/.test(iso) ? iso : `${iso}Z`;
  return new Date(normalized).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function fmtShortDate(iso?: string | null) {
  if (!iso) return '';
  const normalized = /[zZ]|[+-]\d{2}:\d{2}$/.test(iso) ? iso : `${iso}Z`;
  const d = new Date(normalized);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) {
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
}

function fmtDatePill(iso?: string | null) {
  if (!iso) return '';
  const normalized = /[zZ]|[+-]\d{2}:\d{2}$/.test(iso) ? iso : `${iso}Z`;
  const d = new Date(normalized);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return 'Today';
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

function fmtLastSeen(iso?: string | null, isOnline?: boolean) {
  if (isOnline) return 'Online';
  if (!iso) return 'Offline';
  const normalized = /[zZ]|[+-]\d{2}:\d{2}$/.test(iso) ? iso : `${iso}Z`;
  const d = new Date(normalized);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) {
    return `Last seen today at ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  }
  return `Last seen ${d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}`;
}

function fmtRoleLabel(role?: string | null) {
  if (!role) return 'Team Member';
  return role
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function getInitials(name?: string) {
  if (!name) return 'U';
  const cleaned = name.replace(/^#\s*/, '').trim();
  return cleaned
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0].toUpperCase())
    .join('');
}

function loadStringSet(key: string): Set<string> {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return new Set(Array.isArray(parsed) ? parsed : []);
  } catch {
    return new Set();
  }
}

function saveStringSet(key: string, s: Set<string>) {
  try {
    localStorage.setItem(key, JSON.stringify(Array.from(s)));
  } catch {
    // ignore storage errors
  }
}

function ChatAvatar({
  name,
  avatarUrl,
  isGroup,
  online,
  size = 38,
}: {
  name?: string;
  avatarUrl?: string | null;
  isGroup?: boolean;
  online?: boolean;
  size?: number;
}) {
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      {avatarUrl ? (
        <img
          src={avatarUrl}
          alt={name || 'Avatar'}
          style={{ width: size, height: size }}
          className="rounded-full object-cover border border-white/10"
        />
      ) : (
        <div
          style={{ width: size, height: size, fontSize: Math.max(12, Math.round(size * 0.36)) }}
          className={`rounded-full flex items-center justify-center font-bold text-white border border-[#a98ae8]/30 ${
            isGroup
              ? 'bg-gradient-to-br from-[#a98ae8]/80 to-violet-600/80'
              : 'bg-[#241f38]'
          }`}
        >
          {isGroup ? <UsersRound className="w-4 h-4" /> : getInitials(name)}
        </div>
      )}
      {!isGroup && (
        <span
          className={`absolute bottom-0 right-0 rounded-full border-2 border-[#141520] ${
            online ? 'bg-emerald-400' : 'bg-slate-500'
          }`}
          style={{ width: Math.max(10, Math.round(size * 0.28)), height: Math.max(10, Math.round(size * 0.28)) }}
        />
      )}
    </div>
  );
}

export default function TeamConnectPage() {
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const convId = params.get('c');

  const [tab, setTab] = useState<'groups' | 'direct' | 'files'>('direct');
  const [q, setQ] = useState('');
  const [messageHits, setMessageHits] = useState<TeamChatSearchHit[]>([]);
  const [showDetails, setShowDetails] = useState<boolean>(() => window.innerWidth >= 1280);
  const [modal, setModal] = useState<'new' | 'group' | null>(null);

  // Composer & interactive states
  const [draft, setDraft] = useState('');
  const [showEmoji, setShowEmoji] = useState(false);
  const [inChatSearchOpen, setInChatSearchOpen] = useState(false);
  const [inChatSearch, setInChatSearch] = useState('');
  const [mutedThreads, setMutedThreads] = useState<Set<string>>(() => loadStringSet('qc_chat_muted'));
  const [pinnedThreads, setPinnedThreads] = useState<Set<string>>(() => loadStringSet('qc_chat_pinned'));
  const [pinnedMsgIds, setPinnedMsgIds] = useState<Set<string>>(() => loadStringSet('qc_chat_pinned_msgs'));

  // Modal states
  const [modalSearch, setModalSearch] = useState('');
  const [groupName, setGroupName] = useState('');
  const [groupDesc, setGroupDesc] = useState('');
  const [groupMembers, setGroupMembers] = useState<Set<string>>(new Set());

  const bottomRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  // LiveKit Audio/Video Call state
  const [callOpen, setCallOpen] = useState(false);
  const [callState, setCallState] = useState<CallState>('Ended');
  const [callRoomName, setCallRoomName] = useState('');
  const [callTitle, setCallTitle] = useState('');
  const [callToken, setCallToken] = useState<string | null>(null);
  const [callServerUrl, setCallServerUrl] = useState<string | null>(null);
  const [activeCallId, setActiveCallId] = useState<string | null>(null);
  const [incomingInvite, setIncomingInvite] = useState<IncomingCallInvite | null>(null);
  const [callError, setCallError] = useState<string | null>(null);
  const dismissedCallIdsRef = useRef<Set<string>>(new Set());

  const { data: me } = useQuery({
    queryKey: ['auth', 'me'],
    queryFn: () => authAPI.me(),
    staleTime: 60_000,
  });

  const { data: threadsData, isLoading: loadingThreads, isFetching: fetchingThreads } = useQuery({
    queryKey: ['chat', 'threads'],
    queryFn: () => teamChatAPI.listThreads(),
    refetchInterval: 60000,
  });

  const { data: usersData } = useQuery({
    queryKey: ['chat', 'users'],
    queryFn: () => teamChatAPI.listUsers(),
    staleTime: 30_000,
  });

  const allThreads: TeamChatThread[] = threadsData?.items ?? [];
  const allUsers: TeamChatUser[] = usersData?.items ?? [];
  const usersById = useMemo(
    () => Object.fromEntries(allUsers.map((u) => [u.id, u])),
    [allUsers]
  );

  // Resolve active thread (either existing thread or freshly opened DM with a user)
  const activeThread: TeamChatThread | null = useMemo(() => {
    if (!convId) return null;
    const found = allThreads.find((t) => t.thread_id === convId);
    if (found) return found;
    if (convId.startsWith('dm:')) {
      const uid = convId.slice(3);
      const u = usersById[uid];
      if (u) {
        return {
          thread_id: convId,
          type: 'dm',
          peer_user_id: u.id,
          name: u.name,
          subtitle: u.role,
          designation: u.designation,
          avatar_url: u.avatar_url,
          last_seen: u.last_seen,
          is_online: u.is_online,
          last_message: null,
          last_message_at: null,
          message_count: 0,
        };
      }
    }
    return null;
  }, [convId, allThreads, usersById]);

  const { data: messagesData, isLoading: loadingMessages } = useQuery({
    queryKey: ['chat', 'messages', convId],
    queryFn: () => teamChatAPI.getMessages(convId!),
    enabled: Boolean(convId),
    refetchInterval: 60000,
  });

  const { data: incomingData } = useQuery({
    queryKey: ['chat', 'calls', 'incoming'],
    queryFn: () => chatCallsAPI.getIncoming(),
    enabled: Boolean(me?.id) && !callOpen,
    refetchInterval: 15000,
  });

  useEffect(() => {
    if (callOpen) return;
    const first = (incomingData?.items ?? []).find(
      (inv) => !dismissedCallIdsRef.current.has(inv.call_id)
    );
    if (first) {
      setIncomingInvite(first);
      setActiveCallId(first.call_id);
      setCallRoomName(first.room_name);
      setCallTitle(first.caller_name || first.thread_title);
      setCallToken(null);
      setCallServerUrl(null);
      setCallError(null);
      setCallState('Ringing');
      setCallOpen(true);
    }
  }, [incomingData, callOpen]);

  // Debounced message search in backend
  const s = q.trim().toLowerCase();
  useEffect(() => {
    if (s.length < 2) {
      setMessageHits([]);
      return undefined;
    }
    const timer = window.setTimeout(async () => {
      try {
        const res = await teamChatAPI.searchMessages(q.trim());
        setMessageHits(res.items ?? []);
      } catch {
        setMessageHits([]);
      }
    }, 300);
    return () => window.clearTimeout(timer);
  }, [s, q]);

  const openThread = (id: string) => {
    setParams({ c: id }, { replace: false });
    setQ('');
    setInChatSearchOpen(false);
    setInChatSearch('');
    setShowEmoji(false);
  };

  const closeThread = () => {
    setParams({}, { replace: true });
  };

  useEffect(() => {
    if (activeThread) {
      setTab(activeThread.type === 'group' ? 'groups' : 'direct');
    }
  }, [activeThread?.thread_id]);

  const sendMutation = useMutation({
    mutationFn: (overrideText?: string) =>
      teamChatAPI.sendMessage({
        thread_id: convId!,
        message: (overrideText ?? draft).trim(),
      }),
    onSuccess: () => {
      setDraft('');
      setShowEmoji(false);
      void queryClient.invalidateQueries({ queryKey: ['chat', 'messages', convId] });
      void queryClient.invalidateQueries({ queryKey: ['chat', 'threads'] });
    },
  });

  const createGroupMutation = useMutation({
    mutationFn: () =>
      teamChatAPI.createGroup({
        name: groupName.trim(),
        description: groupDesc.trim() || undefined,
        member_ids: Array.from(groupMembers),
      }),
    onSuccess: async (created) => {
      await queryClient.invalidateQueries({ queryKey: ['chat', 'threads'] });
      setGroupName('');
      setGroupDesc('');
      setGroupMembers(new Set());
      setModal(null);
      setTab('groups');
      openThread(created.thread_id);
    },
  });

  const messages: TeamChatMessage[] = messagesData?.items ?? [];

  const visibleMessages = useMemo(() => {
    const term = inChatSearch.trim().toLowerCase();
    if (!term) return messages;
    return messages.filter(
      (m) =>
        m.message.toLowerCase().includes(term) ||
        m.sender_name.toLowerCase().includes(term)
    );
  }, [messages, inChatSearch]);

  const sharedFilesInThread = useMemo(
    () => messages.filter((m) => m.message.startsWith('[FILE:') || /https?:\/\/\S+/i.test(m.message)),
    [messages]
  );

  const pinnedMessagesInThread = useMemo(
    () => messages.filter((m) => pinnedMsgIds.has(m.id)),
    [messages, pinnedMsgIds]
  );

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, convId]);

  const buildRoomNameForThread = (threadId: string) => {
    if (threadId.startsWith('dm:') && me?.id) {
      const otherId = threadId.slice(3);
      const pair = [me.id, otherId].sort().join('-');
      return `quade-dm-${pair.replace(/[^a-zA-Z0-9_-]/g, '')}`;
    }
    return `quade-${threadId.replace(/[^a-zA-Z0-9_-]/g, '-')}`;
  };

  const handleStartCall = async (mode: 'audio' | 'video') => {
    if (!activeThread || !convId) return;
    const roomName = buildRoomNameForThread(convId);
    setIncomingInvite(null);
    setCallRoomName(roomName);
    setCallTitle(`${activeThread.name}${mode === 'video' ? ' (Video)' : ''}`);
    setCallToken(null);
    setCallServerUrl(null);
    setCallError(null);
    setCallState('Ringing');
    setCallOpen(true);
    try {
      const res = await chatCallsAPI.getToken({
        room_name: roomName,
        participant_name: me?.name || me?.email || 'Team Member',
        thread_id: convId,
        thread_title: activeThread.name,
      });
      setCallToken(res.token);
      setCallServerUrl(res.url);
      setActiveCallId(res.call_id ?? null);
    } catch (err) {
      setCallError(err instanceof Error ? err.message : 'Failed to start LiveKit call.');
      setCallState('Ended');
    }
  };

  const handleAcceptIncoming = async () => {
    if (!incomingInvite) return;
    setCallError(null);
    try {
      const res = await chatCallsAPI.getToken({
        room_name: incomingInvite.room_name,
        participant_name: me?.name || me?.email || 'Team Member',
      });
      setCallToken(res.token);
      setCallServerUrl(res.url);
      setIncomingInvite(null);
      setCallState('In Call');
      await chatCallsAPI.updateStatus(incomingInvite.call_id, 'in_call').catch(() => undefined);
    } catch (err) {
      setCallError(err instanceof Error ? err.message : 'Failed to join incoming call.');
      setCallState('Ended');
    }
  };

  const handleEndCall = () => {
    if (activeCallId) {
      dismissedCallIdsRef.current.add(activeCallId);
      const nextStatus = incomingInvite && callState === 'Ringing' ? 'declined' : 'ended';
      void chatCallsAPI.updateStatus(activeCallId, nextStatus).catch(() => undefined);
    }
    setIncomingInvite(null);
    setCallToken(null);
    setCallState('Ended');
  };

  const handleCloseCallModal = () => {
    setCallOpen(false);
    setIncomingInvite(null);
    setCallToken(null);
    setCallServerUrl(null);
    setActiveCallId(null);
    setCallError(null);
  };

  const toggleMute = (tid: string) => {
    setMutedThreads((prev) => {
      const next = new Set(prev);
      if (next.has(tid)) next.delete(tid);
      else next.add(tid);
      saveStringSet('qc_chat_muted', next);
      return next;
    });
  };

  const togglePinThread = (tid: string) => {
    setPinnedThreads((prev) => {
      const next = new Set(prev);
      if (next.has(tid)) next.delete(tid);
      else next.add(tid);
      saveStringSet('qc_chat_pinned', next);
      return next;
    });
  };

  const togglePinMessage = (mid: string) => {
    setPinnedMsgIds((prev) => {
      const next = new Set(prev);
      if (next.has(mid)) next.delete(mid);
      else next.add(mid);
      saveStringSet('qc_chat_pinned_msgs', next);
      return next;
    });
  };

  const handleAttachFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f || !convId) return;
    const sizeKb = (f.size / 1024).toFixed(1);
    sendMutation.mutate(`[FILE:${f.name}] (${sizeKb} KB)`);
    e.target.value = '';
  };

  // Partition & sort threads (pinned first)
  const sortPinned = (list: TeamChatThread[]) =>
    [...list].sort((a, b) => {
      const ap = pinnedThreads.has(a.thread_id) ? 1 : 0;
      const bp = pinnedThreads.has(b.thread_id) ? 1 : 0;
      if (ap !== bp) return bp - ap;
      return (b.last_message_at || '').localeCompare(a.last_message_at || '');
    });

  const groups = useMemo(() => sortPinned(allThreads.filter((t) => t.type === 'group')), [allThreads, pinnedThreads]);
  const directs = useMemo(() => sortPinned(allThreads.filter((t) => t.type === 'dm')), [allThreads, pinnedThreads]);
  const activeList = tab === 'groups' ? groups : directs;

  const peopleHits = s
    ? allUsers
        .filter((p) => `${p.name} ${p.designation || ''} ${p.role}`.toLowerCase().includes(s))
        .slice(0, 8)
    : [];
  const groupHits = s
    ? groups.filter((c) => c.name.toLowerCase().includes(s)).slice(0, 6)
    : [];
  const byId = useMemo(
    () => Object.fromEntries(allThreads.map((t) => [t.thread_id, t])),
    [allThreads]
  );

  const showListOnMobile = !activeThread;

  return (
    <DashboardLayout title="Team Connect">
      <div className="flex h-[calc(100vh-115px)] min-h-[34rem] overflow-hidden rounded-2xl border border-white/10 bg-[#101116] shadow-2xl">
        {/* ───────── LEFT PANE: NAVIGATION ───────── */}
        <section
          className={`${showListOnMobile ? 'flex' : 'hidden'} w-full shrink-0 flex-col border-r border-[#25273a] bg-[#141520] md:flex md:w-80`}
        >
          <div className="space-y-3 border-b border-[#25273a] p-4">
            <div className="flex items-center justify-between">
              <h1 className="flex items-center gap-2 text-lg font-bold text-white">
                <MessageCircle className="w-5 h-5 text-[#a98ae8]" />
                <span>Team Connect</span>
              </h1>
              <button
                type="button"
                onClick={() => {
                  void queryClient.invalidateQueries({ queryKey: ['chat', 'threads'] });
                  if (convId) {
                    void queryClient.invalidateQueries({ queryKey: ['chat', 'messages', convId] });
                  }
                }}
                title="Refresh chats"
                className="inline-flex items-center gap-1 rounded-lg border border-[#25273a] bg-[#101116] px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:border-[#a98ae8] hover:text-[#a98ae8] transition"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${fetchingThreads ? 'animate-spin text-[#a98ae8]' : ''}`} />
                <span>Refresh</span>
              </button>
            </div>

            {/* Search Input */}
            <div className="relative">
              <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Search people, groups, messages"
                className="w-full rounded-xl border border-[#25273a] bg-[#101116] py-2.5 pl-9 pr-8 text-sm text-white outline-none placeholder:text-slate-500 focus:border-[#a98ae8] transition"
              />
              {q && (
                <button
                  type="button"
                  onClick={() => setQ('')}
                  aria-label="Clear search"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {/* Action Buttons: New message + Create group */}
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  setModalSearch('');
                  setModal('new');
                }}
                className="flex items-center justify-center gap-2 rounded-xl bg-[#a98ae8] py-2.5 text-xs font-semibold text-white hover:bg-[#9a78e0] shadow-md shadow-[#a98ae8]/20 transition"
              >
                <MessageSquarePlus className="w-3.5 h-3.5" />
                <span>New message</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setModalSearch('');
                  setGroupName('');
                  setGroupDesc('');
                  setGroupMembers(new Set());
                  setModal('group');
                }}
                className="flex items-center justify-center gap-2 rounded-xl border border-[#343440] bg-transparent py-2.5 text-xs font-semibold text-slate-200 hover:bg-[#1a1b26] transition"
              >
                <Users className="w-3.5 h-3.5" />
                <span>Create group</span>
              </button>
            </div>

            {/* 3 Tabs: Groups | Direct | Files */}
            {!s && (
              <div className="grid grid-cols-3 gap-1 rounded-xl bg-[#101116] p-1 border border-[#25273a]">
                {TABS.map(([k, label, Icon]) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => {
                      setTab(k);
                      if (k === 'files') closeThread();
                    }}
                    className={`relative flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold transition ${
                      tab === k
                        ? 'bg-[#a98ae8] text-white shadow-sm'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span>{label}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Thread / Search Results List */}
          <div className="min-h-0 flex-1 overflow-y-auto">
            {s ? (
              <div>
                {peopleHits.length > 0 && (
                  <p className="px-4 pt-3 text-[11px] font-bold uppercase tracking-widest text-slate-500">
                    People
                  </p>
                )}
                {peopleHits.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => openThread(p.thread_id)}
                    className="flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-white/[0.04] transition"
                  >
                    <ChatAvatar name={p.name} avatarUrl={p.avatar_url} size={36} online={p.is_online} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold text-white">{p.name}</span>
                      <span className="block truncate text-xs text-slate-400">
                        {p.designation || fmtRoleLabel(p.role)}
                      </span>
                    </span>
                  </button>
                ))}

                {groupHits.length > 0 && (
                  <p className="px-4 pt-3 text-[11px] font-bold uppercase tracking-widest text-slate-500">
                    Groups
                  </p>
                )}
                {groupHits.map((c) => (
                  <button
                    key={c.thread_id}
                    type="button"
                    onClick={() => openThread(c.thread_id)}
                    className="flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-white/[0.04] transition"
                  >
                    <ChatAvatar name={c.name} isGroup size={36} />
                    <span className="truncate text-sm font-semibold text-white">{c.name}</span>
                  </button>
                ))}

                {messageHits.length > 0 && (
                  <p className="px-4 pt-3 text-[11px] font-bold uppercase tracking-widest text-slate-500">
                    Messages
                  </p>
                )}
                {messageHits.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => openThread(m.thread_id)}
                    className="block w-full px-4 py-2.5 text-left hover:bg-white/[0.04] transition"
                  >
                    <span className="block truncate text-xs font-semibold text-[#cbb5f5]">
                      {byId[m.thread_id]?.name || m.sender_name}
                    </span>
                    <span className="block truncate text-sm text-slate-200">{m.message}</span>
                  </button>
                ))}

                {!peopleHits.length && !groupHits.length && !messageHits.length && (
                  <p className="p-6 text-center text-sm text-slate-500">Nothing found.</p>
                )}
              </div>
            ) : tab === 'files' ? (
              <p className="p-6 text-center text-xs text-slate-500">
                Files shared across your chats are shown on the right.
              </p>
            ) : loadingThreads ? (
              <div className="p-6 text-center text-xs text-slate-500">Loading conversations...</div>
            ) : activeList.length === 0 ? (
              <p className="p-6 text-center text-xs text-slate-500">
                {tab === 'groups'
                  ? 'No groups yet. Click Create group to start chatting with your team.'
                  : 'No direct messages yet. Click New message to start a chat.'}
              </p>
            ) : (
              <div>
                {activeList.map((t) => {
                  const isActive = t.thread_id === convId;
                  const isMuted = mutedThreads.has(t.thread_id);
                  const isPinned = pinnedThreads.has(t.thread_id);
                  return (
                    <button
                      key={t.thread_id}
                      type="button"
                      onClick={() => openThread(t.thread_id)}
                      className={`flex w-full items-center gap-3 px-4 py-3 text-left transition ${
                        isActive
                          ? 'bg-[#a98ae8]/15 border-l-2 border-[#a98ae8]'
                          : 'hover:bg-white/[0.04]'
                      }`}
                    >
                      <ChatAvatar
                        name={t.name}
                        avatarUrl={t.avatar_url}
                        isGroup={t.type === 'group'}
                        online={t.is_online}
                        size={40}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-sm font-semibold text-white flex items-center gap-1.5">
                            <span className="truncate">{t.name}</span>
                            {isPinned && <Pin className="w-3 h-3 text-[#a98ae8] shrink-0" />}
                            {isMuted && <BellOff className="w-3 h-3 text-slate-500 shrink-0" />}
                          </span>
                          <span className="text-[11px] text-slate-400 shrink-0">
                            {fmtShortDate(t.last_message_at)}
                          </span>
                        </div>
                        <p className="truncate text-xs text-slate-400 mt-0.5">
                          {t.last_message
                            ? t.last_message.replace(/^\[GROUP:[^\]]+\]\s*/, '')
                            : t.subtitle || 'No messages yet'}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </section>

        {/* ───────── CENTER PANE: CONVERSATION / FILES ───────── */}
        <section
          className={`${showListOnMobile ? 'hidden md:flex' : 'flex'} min-w-0 flex-1 bg-[#101116]`}
        >
          {activeThread ? (
            <>
              <div className="flex min-w-0 flex-1 flex-col">
                {/* Conversation Top Bar */}
                <header className="flex items-center justify-between gap-3 border-b border-[#25273a] bg-[#141520] px-4 py-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <button
                      type="button"
                      onClick={closeThread}
                      className="md:hidden p-1.5 rounded-lg text-slate-400 hover:bg-[#1a1b26] hover:text-white"
                      aria-label="Back to list"
                    >
                      <ArrowLeft className="w-4 h-4" />
                    </button>
                    <ChatAvatar
                      name={activeThread.name}
                      avatarUrl={activeThread.avatar_url}
                      isGroup={activeThread.type === 'group'}
                      online={activeThread.is_online}
                      size={40}
                    />
                    <div className="min-w-0">
                      <h2 className="truncate text-sm font-bold text-white">{activeThread.name}</h2>
                      <p className="truncate text-xs text-slate-400">
                        {activeThread.type === 'group'
                          ? activeThread.subtitle || 'Team group conversation'
                          : fmtLastSeen(activeThread.last_seen, activeThread.is_online)}
                      </p>
                    </div>
                  </div>

                  {/* Header Action Icons: Audio Call | Video Call | Search | Details Toggle */}
                  <div className="flex items-center gap-1 text-slate-300">
                    <button
                      type="button"
                      onClick={() => void handleStartCall('audio')}
                      title="Audio call"
                      className="p-2 rounded-lg hover:bg-white/[0.06] hover:text-white transition"
                    >
                      <Phone className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleStartCall('video')}
                      title="Video call"
                      className="p-2 rounded-lg hover:bg-white/[0.06] hover:text-white transition"
                    >
                      <Video className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setInChatSearchOpen((v) => !v);
                        setInChatSearch('');
                      }}
                      title="Search in conversation"
                      className={`p-2 rounded-lg transition ${
                        inChatSearchOpen
                          ? 'bg-[#a98ae8]/20 text-[#cbb5f5]'
                          : 'hover:bg-white/[0.06] hover:text-white'
                      }`}
                    >
                      <Search className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowDetails((v) => !v)}
                      title="Toggle details panel"
                      className={`p-2 rounded-lg transition ${
                        showDetails
                          ? 'bg-[#a98ae8]/20 text-[#cbb5f5]'
                          : 'hover:bg-white/[0.06] hover:text-white'
                      }`}
                    >
                      <PanelRight className="w-4 h-4" />
                    </button>
                  </div>
                </header>

                {/* Optional Inline In-Chat Search Bar */}
                {inChatSearchOpen && (
                  <div className="flex items-center gap-2 border-b border-[#25273a] bg-[#141520]/80 px-4 py-2">
                    <Search className="w-3.5 h-3.5 text-slate-500" />
                    <input
                      value={inChatSearch}
                      onChange={(e) => setInChatSearch(e.target.value)}
                      placeholder="Find messages in this conversation..."
                      className="flex-1 bg-transparent text-xs text-white placeholder:text-slate-500 outline-none"
                      autoFocus
                    />
                    {inChatSearch && (
                      <span className="text-[11px] text-slate-400">
                        {visibleMessages.length} match{visibleMessages.length === 1 ? '' : 'es'}
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setInChatSearchOpen(false);
                        setInChatSearch('');
                      }}
                      className="text-slate-400 hover:text-white"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}

                {/* Messages Canvas */}
                <div
                  className="flex-1 overflow-y-auto px-5 py-4 space-y-3"
                  onClick={() => setShowEmoji(false)}
                >
                  {loadingMessages ? (
                    <div className="p-8 text-center text-xs text-slate-500">Loading messages...</div>
                  ) : visibleMessages.length === 0 ? (
                    <div className="h-full flex flex-col items-center justify-center text-center text-slate-500 space-y-2">
                      <MessageCircle className="w-10 h-10 text-slate-700" />
                      <p className="text-sm font-medium text-slate-300">No messages yet</p>
                      <p className="text-xs text-slate-500">
                        Say hello to start the conversation with {activeThread.name}.
                      </p>
                    </div>
                  ) : (
                    visibleMessages.map((m, idx) => {
                      const prev = idx > 0 ? visibleMessages[idx - 1] : null;
                      const curDateLabel = fmtDatePill(m.created_at);
                      const prevDateLabel = prev ? fmtDatePill(prev.created_at) : null;
                      const showDatePill = curDateLabel && curDateLabel !== prevDateLabel;
                      const isMine = m.sender_id === me?.id;
                      const isGroupSystem = m.message.startsWith('[GROUP:');
                      const isCallEvent = m.message.startsWith('[CALL:');
                      const isPinned = pinnedMsgIds.has(m.id);

                      return (
                        <React.Fragment key={m.id}>
                          {showDatePill && (
                            <div className="flex justify-center my-2">
                              <span className="px-3 py-1 rounded-full bg-[#1a1b26] border border-white/10 text-[11px] font-medium text-slate-300">
                                {curDateLabel}
                              </span>
                            </div>
                          )}

                          {isGroupSystem ? (
                            <div className="flex justify-center my-2">
                              <span className="px-3.5 py-1.5 rounded-full bg-[#a98ae8]/10 border border-[#a98ae8]/30 text-xs text-[#d1beff]">
                                {m.message.replace(/^\[GROUP:[^\]]+\]\s*/, '')}
                              </span>
                            </div>
                          ) : isCallEvent ? (
                            <div className="flex justify-center my-2">
                              <span className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300">
                                <PhoneOff className="w-3.5 h-3.5" />
                                <span>{m.message.replace(/^\[CALL:|\]$/g, '')}</span>
                                <span className="text-rose-400/80">{fmtTime(m.created_at)}</span>
                              </span>
                            </div>
                          ) : (
                            <div className={`group flex ${isMine ? 'justify-end' : 'justify-start'}`}>
                              <div className={`flex items-end gap-1.5 max-w-[75%] ${isMine ? 'flex-row-reverse' : 'flex-row'}`}>
                                <div
                                  className={`rounded-2xl px-4 py-2.5 shadow-sm ${
                                    isMine
                                      ? 'bg-[#a98ae8] text-white rounded-br-sm'
                                      : 'bg-[#1a1b26] border border-white/10 text-slate-100 rounded-bl-sm'
                                  }`}
                                >
                                  {!isMine && activeThread.type === 'group' && (
                                    <div className="text-[11px] font-semibold text-[#36c9c0] mb-0.5">
                                      {m.sender_name}
                                    </div>
                                  )}
                                  <p className="text-sm whitespace-pre-wrap break-words leading-relaxed">
                                    {m.message}
                                  </p>
                                  <div
                                    className={`mt-1 flex items-center justify-end gap-1 text-[10px] ${
                                      isMine ? 'text-white/80' : 'text-slate-400'
                                    }`}
                                  >
                                    {isPinned && <Pin className="w-2.5 h-2.5 text-amber-300" />}
                                    <span>{fmtTime(m.created_at)}</span>
                                    {isMine && <CheckCheck className="w-3 h-3 text-white/90" />}
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => togglePinMessage(m.id)}
                                  title={isPinned ? 'Unpin message' : 'Pin message'}
                                  className={`opacity-0 group-hover:opacity-100 p-1 rounded-md transition ${
                                    isPinned
                                      ? 'text-amber-300 opacity-100'
                                      : 'text-slate-500 hover:text-slate-200 hover:bg-white/[0.06]'
                                  }`}
                                >
                                  <Pin className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          )}
                        </React.Fragment>
                      );
                    })
                  )}
                  <div ref={bottomRef} />
                </div>

                {/* Bottom Message Composer with Attach + Emoji Picker */}
                <div className="relative border-t border-[#25273a] bg-[#101116] px-4 py-3">
                  {/* Floating 8-Column Emoji Picker */}
                  {showEmoji && (
                    <div className="absolute bottom-16 left-4 z-30 w-72 rounded-2xl border border-[#25273a] bg-[#141520] p-3 shadow-2xl">
                      <div className="grid grid-cols-8 gap-1">
                        {EMOJI_GRID.map((emoji) => (
                          <button
                            key={emoji}
                            type="button"
                            onClick={() => {
                              setDraft((prev) => `${prev}${emoji}`);
                              textareaRef.current?.focus();
                            }}
                            className="h-8 w-8 rounded-lg hover:bg-white/10 text-lg flex items-center justify-center transition"
                          >
                            {emoji}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (!draft.trim() || sendMutation.isPending) return;
                      sendMutation.mutate(undefined);
                    }}
                    className="flex items-center gap-2.5"
                  >
                    <input
                      ref={fileInputRef}
                      type="file"
                      onChange={handleAttachFile}
                      className="hidden"
                    />
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      title="Attach file"
                      className="p-2 rounded-lg text-slate-400 hover:bg-white/[0.06] hover:text-white transition"
                    >
                      <Paperclip className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowEmoji((v) => !v)}
                      title="Insert emoji"
                      className={`p-2 rounded-lg transition ${
                        showEmoji
                          ? 'bg-[#a98ae8]/20 text-[#cbb5f5]'
                          : 'text-slate-400 hover:bg-white/[0.06] hover:text-white'
                      }`}
                    >
                      <Smile className="w-4 h-4" />
                    </button>

                    <textarea
                      ref={textareaRef}
                      rows={1}
                      value={draft}
                      onChange={(e) => setDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.shiftKey) {
                          e.preventDefault();
                          if (draft.trim() && !sendMutation.isPending) {
                            sendMutation.mutate(undefined);
                          }
                        }
                      }}
                      placeholder="Type a message (Enter to send, Shift+Enter for a new line)"
                      className="flex-1 resize-none rounded-xl border border-[#25273a] bg-[#141520] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-[#a98ae8] focus:outline-none max-h-28"
                    />

                    <button
                      type="submit"
                      disabled={!draft.trim() || sendMutation.isPending}
                      className="p-2.5 rounded-xl bg-[#a98ae8] hover:bg-[#9a78e0] disabled:opacity-40 text-white shadow-md shadow-[#a98ae8]/20 transition shrink-0"
                      aria-label="Send message"
                    >
                      <Send className="w-4 h-4" />
                    </button>
                  </form>
                </div>
              </div>

              {/* ───────── RIGHT PANE: CONTACT / GROUP DETAILS ───────── */}
              {showDetails && (
                <aside className="fixed inset-y-0 right-0 z-40 w-[min(22rem,100vw)] border-l border-[#25273a] bg-[#141520] flex flex-col shadow-2xl xl:static xl:z-auto xl:w-80 xl:shrink-0 xl:shadow-none">
                  <div className="flex items-center justify-between border-b border-[#25273a] px-4 py-3.5">
                    <h3 className="text-sm font-bold text-white">
                      {activeThread.type === 'group' ? 'Group Info' : 'Contact'}
                    </h3>
                    <button
                      type="button"
                      onClick={() => setShowDetails(false)}
                      className="p-1 rounded-lg text-slate-400 hover:bg-white/[0.06] hover:text-white"
                      aria-label="Close details"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="flex-1 overflow-y-auto p-5 space-y-6">
                    {/* Profile Header */}
                    <div className="flex flex-col items-center text-center">
                      <ChatAvatar
                        name={activeThread.name}
                        avatarUrl={activeThread.avatar_url}
                        isGroup={activeThread.type === 'group'}
                        online={activeThread.is_online}
                        size={76}
                      />
                      <h4 className="mt-3 text-base font-bold text-white">{activeThread.name}</h4>
                      <p className="text-xs font-medium text-slate-300 mt-0.5">
                        {activeThread.type === 'group'
                          ? activeThread.subtitle || 'Team Group'
                          : activeThread.designation || fmtRoleLabel(activeThread.subtitle)}
                      </p>
                      {activeThread.type === 'dm' && (
                        <>
                          <p className="text-[11px] text-slate-400 mt-0.5">
                            {fmtRoleLabel(activeThread.subtitle)}
                          </p>
                          <p className="text-[11px] text-slate-500 mt-1">
                            {fmtLastSeen(activeThread.last_seen, activeThread.is_online)}
                          </p>
                        </>
                      )}
                    </div>

                    {/* Mute + Pin Chat Buttons */}
                    <div className="grid grid-cols-2 gap-2.5">
                      <button
                        type="button"
                        onClick={() => toggleMute(activeThread.thread_id)}
                        className={`flex items-center justify-center gap-2 rounded-xl border py-2.5 text-xs font-semibold transition ${
                          mutedThreads.has(activeThread.thread_id)
                            ? 'border-[#a98ae8]/50 bg-[#a98ae8]/15 text-[#cbb5f5]'
                            : 'border-[#25273a] bg-transparent text-slate-200 hover:bg-white/[0.05]'
                        }`}
                      >
                        {mutedThreads.has(activeThread.thread_id) ? (
                          <Bell className="w-3.5 h-3.5" />
                        ) : (
                          <BellOff className="w-3.5 h-3.5" />
                        )}
                        <span>{mutedThreads.has(activeThread.thread_id) ? 'Unmute' : 'Mute'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => togglePinThread(activeThread.thread_id)}
                        className={`flex items-center justify-center gap-2 rounded-xl border py-2.5 text-xs font-semibold transition ${
                          pinnedThreads.has(activeThread.thread_id)
                            ? 'border-[#a98ae8]/50 bg-[#a98ae8]/15 text-[#cbb5f5]'
                            : 'border-[#25273a] bg-transparent text-slate-200 hover:bg-white/[0.05]'
                        }`}
                      >
                        <Pin className="w-3.5 h-3.5" />
                        <span>{pinnedThreads.has(activeThread.thread_id) ? 'Pinned' : 'Pin chat'}</span>
                      </button>
                    </div>

                    {/* Pinned Messages */}
                    <div className="border-t border-[#25273a] pt-4">
                      <p className="text-[11px] font-bold uppercase tracking-widest text-slate-500 mb-2">
                        Pinned Messages
                      </p>
                      {pinnedMessagesInThread.length === 0 ? (
                        <p className="text-xs text-slate-500">Nothing pinned.</p>
                      ) : (
                        <div className="space-y-2">
                          {pinnedMessagesInThread.map((pm) => (
                            <div
                              key={pm.id}
                              className="rounded-xl bg-[#101116] border border-[#25273a] p-2.5 text-xs text-slate-200"
                            >
                              <div className="flex items-center justify-between text-[10px] text-slate-400 mb-1">
                                <span className="font-semibold text-[#cbb5f5]">{pm.sender_name}</span>
                                <button
                                  type="button"
                                  onClick={() => togglePinMessage(pm.id)}
                                  className="hover:text-white"
                                >
                                  <X className="w-3 h-3" />
                                </button>
                              </div>
                              <p className="line-clamp-3">{pm.message}</p>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Shared Files */}
                    <div className="border-t border-[#25273a] pt-4">
                      <div className="flex items-center justify-between mb-3">
                        <p className="text-[11px] font-bold uppercase tracking-widest text-slate-500">
                          Shared Files
                        </p>
                        <button
                          type="button"
                          onClick={() => {
                            closeThread();
                            setTab('files');
                          }}
                          className="text-xs font-semibold text-[#a98ae8] hover:text-[#cbb5f5] transition"
                        >
                          All files
                        </button>
                      </div>
                      {sharedFilesInThread.length === 0 ? (
                        <div className="py-6 text-center space-y-1.5">
                          <FileText className="w-8 h-8 text-slate-600 mx-auto" />
                          <p className="text-xs font-semibold text-slate-300">No shared files</p>
                          <p className="text-[11px] text-slate-500">
                            Files sent in chats appear here.
                          </p>
                        </div>
                      ) : (
                        <div className="space-y-2">
                          {sharedFilesInThread.map((fm) => (
                            <div
                              key={fm.id}
                              className="flex items-center gap-2.5 rounded-xl bg-[#101116] border border-[#25273a] p-2.5"
                            >
                              <FileText className="w-4 h-4 text-[#a98ae8] shrink-0" />
                              <div className="min-w-0 flex-1">
                                <p className="truncate text-xs font-medium text-slate-200">
                                  {fm.message.replace(/^\[FILE:|\]$/g, '')}
                                </p>
                                <p className="text-[10px] text-slate-500">
                                  {fm.sender_name} · {fmtShortDate(fm.created_at)}
                                </p>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </aside>
              )}
            </>
          ) : tab === 'files' ? (
            <div className="flex min-w-0 flex-1 flex-col">
              <div className="border-b border-[#25273a] px-5 py-3.5 text-sm font-bold text-white flex items-center gap-2">
                <FileText className="w-4 h-4 text-[#a98ae8]" />
                <span>Shared files</span>
              </div>
              <div className="flex-1 grid place-items-center p-8 text-center">
                <div className="space-y-2">
                  <FileText className="w-10 h-10 mx-auto text-slate-700" />
                  <p className="text-sm font-semibold text-slate-300">Shared chat files</p>
                  <p className="text-xs text-slate-500 max-w-xs">
                    Use the paperclip icon inside any direct or group chat to share files with your team.
                  </p>
                </div>
              </div>
            </div>
          ) : (
            <div className="grid flex-1 place-items-center p-8 text-center">
              <div>
                <MessageCircle className="w-12 h-12 mx-auto mb-3 text-slate-700" />
                <h2 className="text-lg font-bold text-white">Welcome to Team Connect</h2>
                <p className="mt-1 text-sm text-slate-500">
                  Select a conversation, start a new message, or create a group.
                </p>
              </div>
            </div>
          )}
        </section>
      </div>

      {/* ───────── MODAL: NEW MESSAGE ───────── */}
      {modal === 'new' && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
          <div className="w-full max-w-md rounded-2xl border border-[#25273a] bg-[#141520] shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between border-b border-[#25273a] px-5 py-4">
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <MessageSquarePlus className="w-4 h-4 text-[#a98ae8]" />
                <span>New message</span>
              </h3>
              <button
                type="button"
                onClick={() => setModal(null)}
                className="text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-3">
              <div className="relative">
                <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
                <input
                  value={modalSearch}
                  onChange={(e) => setModalSearch(e.target.value)}
                  placeholder="Search team members..."
                  className="w-full rounded-xl border border-[#25273a] bg-[#101116] py-2 pl-9 pr-3 text-sm text-white placeholder:text-slate-500 outline-none focus:border-[#a98ae8]"
                  autoFocus
                />
              </div>
              <div className="max-h-72 overflow-y-auto divide-y divide-slate-800/60">
                {allUsers
                  .filter(
                    (u) =>
                      !modalSearch.trim() ||
                      `${u.name} ${u.email} ${u.role}`.toLowerCase().includes(modalSearch.toLowerCase())
                  )
                  .map((u) => (
                    <button
                      key={u.id}
                      type="button"
                      onClick={() => {
                        setModal(null);
                        setTab('direct');
                        openThread(u.thread_id);
                      }}
                      className="flex w-full items-center gap-3 px-2 py-2.5 text-left hover:bg-white/[0.04] rounded-lg transition"
                    >
                      <ChatAvatar name={u.name} avatarUrl={u.avatar_url} online={u.is_online} size={36} />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold text-white">{u.name}</p>
                        <p className="truncate text-xs text-slate-400">
                          {u.designation || fmtRoleLabel(u.role)} · {fmtLastSeen(u.last_seen, u.is_online)}
                        </p>
                      </div>
                    </button>
                  ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ───────── MODAL: CREATE GROUP ───────── */}
      {modal === 'group' && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
          <div className="w-full max-w-md rounded-2xl border border-[#25273a] bg-[#141520] shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between border-b border-[#25273a] px-5 py-4">
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <Users className="w-4 h-4 text-[#a98ae8]" />
                <span>Create group</span>
              </h3>
              <button
                type="button"
                onClick={() => setModal(null)}
                className="text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!groupName.trim() || createGroupMutation.isPending) return;
                createGroupMutation.mutate();
              }}
              className="p-5 space-y-4"
            >
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">Group name *</label>
                <input
                  value={groupName}
                  onChange={(e) => setGroupName(e.target.value)}
                  placeholder=""
                  required
                  minLength={2}
                  className="w-full rounded-xl border border-[#25273a] bg-[#101116] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 outline-none focus:border-[#a98ae8]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">Description</label>
                <input
                  value={groupDesc}
                  onChange={(e) => setGroupDesc(e.target.value)}
                  placeholder="Optional topic or purpose"
                  className="w-full rounded-xl border border-[#25273a] bg-[#101116] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 outline-none focus:border-[#a98ae8]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                  Add members ({groupMembers.size} selected)
                </label>
                <div className="max-h-44 overflow-y-auto rounded-xl border border-[#25273a] bg-[#101116] divide-y divide-slate-800/60">
                  {allUsers.map((u) => {
                    const checked = groupMembers.has(u.id);
                    return (
                      <button
                        key={u.id}
                        type="button"
                        onClick={() =>
                          setGroupMembers((prev) => {
                            const next = new Set(prev);
                            if (next.has(u.id)) next.delete(u.id);
                            else next.add(u.id);
                            return next;
                          })
                        }
                        className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left hover:bg-white/[0.04]"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <ChatAvatar name={u.name} avatarUrl={u.avatar_url} online={u.is_online} size={28} />
                          <div className="min-w-0">
                            <p className="truncate text-xs font-semibold text-white">{u.name}</p>
                            <p className="truncate text-[10px] text-slate-400">{fmtRoleLabel(u.role)}</p>
                          </div>
                        </div>
                        <span
                          className={`w-4 h-4 rounded flex items-center justify-center border ${
                            checked
                              ? 'bg-[#a98ae8] border-[#a98ae8] text-white'
                              : 'border-slate-600'
                          }`}
                        >
                          {checked && <Check className="w-3 h-3" />}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModal(null)}
                  className="px-4 py-2 rounded-xl border border-[#25273a] text-xs font-semibold text-slate-300 hover:bg-white/[0.05]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!groupName.trim() || createGroupMutation.isPending}
                  className="px-4 py-2 rounded-xl bg-[#a98ae8] hover:bg-[#9a78e0] disabled:opacity-50 text-xs font-semibold text-white shadow-md shadow-[#a98ae8]/20"
                >
                  {createGroupMutation.isPending ? 'Creating...' : 'Create group'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* LiveKit Audio/Video Call Modal */}
      <CallModal
        open={callOpen}
        roomName={callRoomName}
        participantName={me?.name || me?.email || 'Team Member'}
        displayTitle={callTitle}
        token={callToken}
        serverUrl={callServerUrl}
        callState={callState}
        isIncoming={Boolean(incomingInvite)}
        callerName={incomingInvite?.caller_name}
        errorMessage={callError}
        onAcceptIncoming={handleAcceptIncoming}
        onEndCall={handleEndCall}
        onClose={handleCloseCallModal}
        onConnected={() => setCallState('In Call')}
      />
    </DashboardLayout>
  );
}
