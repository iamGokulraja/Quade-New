import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Hash, MessageSquare, Phone, Plus, Search, Send, User, X } from 'lucide-react';
import DashboardLayout from '../../layouts/DashboardLayout';
import CallModal, { CallState } from '../../components/CallModal';
import {
  authAPI,
  chatCallsAPI,
  IncomingCallInvite,
  teamChatAPI,
  TeamChatThread,
  TeamChatUser,
} from '../../lib/api';

function fmtTime(iso?: string | null) {
  if (!iso) return '';
  return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function getInitials(name?: string) {
  if (!name) return 'U';
  return name
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0].toUpperCase())
    .join('');
}

export default function TeamConnectPage() {
  const queryClient = useQueryClient();
  const [selectedThreadId, setSelectedThreadId] = useState<string>('group:general');
  const [selectedTitle, setSelectedTitle] = useState<string>('# General');
  const [selectedSubtitle, setSelectedSubtitle] = useState<string>('Company-wide announcements & chat');
  const [draft, setDraft] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [newChatOpen, setNewChatOpen] = useState(false);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  // Phase 11: LiveKit Audio/Video Call state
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

  const { data: threadsData, isLoading: loadingThreads } = useQuery({
    queryKey: ['chat', 'threads'],
    queryFn: () => teamChatAPI.listThreads(),
    refetchInterval: 3000,
  });

  const { data: usersData } = useQuery({
    queryKey: ['chat', 'users'],
    queryFn: () => teamChatAPI.listUsers(),
    staleTime: 30_000,
  });

  const { data: messagesData, isLoading: loadingMessages } = useQuery({
    queryKey: ['chat', 'messages', selectedThreadId],
    queryFn: () => teamChatAPI.getMessages(selectedThreadId),
    enabled: Boolean(selectedThreadId),
    refetchInterval: 3000,
  });

  // Poll for incoming calls when not already in an open call modal
  const { data: incomingData } = useQuery({
    queryKey: ['chat', 'calls', 'incoming'],
    queryFn: () => chatCallsAPI.getIncoming(),
    enabled: Boolean(me?.id) && !callOpen,
    refetchInterval: 3000,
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

  const buildRoomNameForThread = (threadId: string) => {
    if (threadId.startsWith('dm:') && me?.id) {
      const otherId = threadId.slice(3);
      const pair = [me.id, otherId].sort().join('-');
      return `quade-dm-${pair.replace(/[^a-zA-Z0-9_-]/g, '')}`;
    }
    return `quade-${threadId.replace(/[^a-zA-Z0-9_-]/g, '-')}`;
  };

  const handleStartCall = async () => {
    const roomName = buildRoomNameForThread(selectedThreadId);
    setIncomingInvite(null);
    setCallRoomName(roomName);
    setCallTitle(selectedTitle);
    setCallToken(null);
    setCallServerUrl(null);
    setCallError(null);
    setCallState('Ringing');
    setCallOpen(true);
    try {
      const res = await chatCallsAPI.getToken({
        room_name: roomName,
        participant_name: me?.name || me?.email || 'Team Member',
        thread_id: selectedThreadId,
        thread_title: selectedTitle,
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

  const sendMutation = useMutation({
    mutationFn: () =>
      teamChatAPI.sendMessage({
        thread_id: selectedThreadId,
        message: draft.trim(),
      }),
    onSuccess: () => {
      setDraft('');
      void queryClient.invalidateQueries({ queryKey: ['chat', 'messages', selectedThreadId] });
      void queryClient.invalidateQueries({ queryKey: ['chat', 'threads'] });
    },
  });

  const messages = messagesData?.items ?? [];

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, selectedThreadId]);

  const threads: TeamChatThread[] = useMemo(() => {
    const all = threadsData?.items ?? [];
    if (!searchTerm.trim()) return all;
    const q = searchTerm.toLowerCase();
    return all.filter(
      (t) =>
        t.name.toLowerCase().includes(q) ||
        (t.subtitle || '').toLowerCase().includes(q) ||
        (t.last_message || '').toLowerCase().includes(q)
    );
  }, [threadsData, searchTerm]);

  const selectThread = (t: TeamChatThread) => {
    setSelectedThreadId(t.thread_id);
    setSelectedTitle(t.name);
    setSelectedSubtitle(t.subtitle || '');
    setNewChatOpen(false);
  };

  const startDmWithUser = (u: TeamChatUser) => {
    setSelectedThreadId(u.thread_id);
    setSelectedTitle(u.name);
    setSelectedSubtitle(u.role);
    setNewChatOpen(false);
  };

  return (
    <DashboardLayout title="Team Connect">
      <div className="h-[calc(100vh-140px)] min-h-[540px] bg-[#141520] border border-[#25273a] rounded-lg overflow-hidden grid grid-cols-1 md:grid-cols-12">
        {/* Left Sidebar: Threads & Users */}
        <aside className="md:col-span-4 lg:col-span-3 border-r border-[#25273a] flex flex-col bg-[#141520] min-h-0">
          <div className="p-3.5 border-b border-[#25273a] space-y-2.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
                <MessageSquare className="w-4 h-4 text-[#a98ae8]" />
                <span>Channels &amp; DMs</span>
              </div>
              <button
                type="button"
                onClick={() => setNewChatOpen((v) => !v)}
                className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#a98ae8] hover:bg-[#9a78e0] text-white text-[11px] font-semibold"
              >
                {newChatOpen ? <X className="w-3 h-3" /> : <Plus className="w-3 h-3" />}
                <span>{newChatOpen ? 'Close' : 'New Chat'}</span>
              </button>
            </div>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search threads..."
                className="w-full pl-8 pr-2.5 py-1.5 rounded-md bg-[#101116] border border-[#25273a] text-xs text-slate-200 placeholder:text-slate-500"
              />
            </div>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-[#25273a]/60">
            {newChatOpen ? (
              <div className="p-2 space-y-1">
                <div className="px-2 py-1 text-[10px] uppercase tracking-wider text-slate-400">
                  Start Direct Message
                </div>
                {(usersData?.items ?? []).map((u) => (
                  <button
                    key={u.id}
                    type="button"
                    onClick={() => startDmWithUser(u)}
                    className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-md hover:bg-[#1a1b26] text-left transition-colors"
                  >
                    <div className="w-7 h-7 rounded-full bg-[#a98ae8]/20 border border-[#a98ae8]/40 text-[#a98ae8] text-[10px] font-bold flex items-center justify-center shrink-0">
                      {getInitials(u.name)}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-medium text-slate-200 truncate">{u.name}</div>
                      <div className="text-[10px] uppercase text-slate-500 truncate">{u.role}</div>
                    </div>
                  </button>
                ))}
              </div>
            ) : loadingThreads ? (
              <div className="p-6 text-center text-xs text-slate-500">Loading threads...</div>
            ) : (
              threads.map((t) => {
                const active = t.thread_id === selectedThreadId;
                return (
                  <button
                    key={t.thread_id}
                    type="button"
                    onClick={() => selectThread(t)}
                    className={`w-full px-3.5 py-3 text-left transition-colors flex items-start gap-2.5 ${
                      active ? 'bg-[#a98ae8]/15 border-l-2 border-[#a98ae8]' : 'hover:bg-[#1a1b26]/70'
                    }`}
                  >
                    <div
                      className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 text-xs font-semibold ${
                        t.type === 'group'
                          ? 'bg-[#1a1b26] border border-[#25273a] text-[#a98ae8]'
                          : 'bg-[#a98ae8]/20 border border-[#a98ae8]/40 text-[#a98ae8]'
                      }`}
                    >
                      {t.type === 'group' ? <Hash className="w-3.5 h-3.5" /> : getInitials(t.name)}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-slate-200 truncate">{t.name}</span>
                        {t.last_message_at && (
                          <span className="text-[10px] text-slate-500 shrink-0">
                            {fmtTime(t.last_message_at)}
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-400 truncate mt-0.5">
                        {t.last_message || t.subtitle || 'No messages yet'}
                      </p>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </aside>

        {/* Main Chat Window */}
        <section className="md:col-span-8 lg:col-span-9 flex flex-col bg-[#101116] min-h-0">
          {/* Chat Header */}
          <div className="px-5 py-3.5 bg-[#141520] border-b border-[#25273a] flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-full bg-[#a98ae8]/20 border border-[#a98ae8]/40 flex items-center justify-center text-[#a98ae8]">
                {selectedThreadId.startsWith('group:') ? (
                  <Hash className="w-4 h-4" />
                ) : (
                  <User className="w-4 h-4" />
                )}
              </div>
              <div>
                <h3 className="text-sm font-semibold text-slate-200">{selectedTitle}</h3>
                <p className="text-[11px] text-slate-400">{selectedSubtitle}</p>
              </div>
            </div>
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => void handleStartCall()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#a98ae8] hover:bg-[#9a78e0] text-white text-xs font-semibold transition-colors"
                title={`Start audio/video call in ${selectedTitle}`}
              >
                <Phone className="w-3.5 h-3.5" />
                <span>Call</span>
              </button>
              <span className="text-[10px] font-mono text-emerald-400 bg-emerald-500/10 border border-emerald-500/30 px-2 py-0.5 rounded">
                LIVE SYNC
              </span>
            </div>
          </div>

          {/* Messages Stream */}
          <div className="flex-1 overflow-y-auto p-5 space-y-3">
            {loadingMessages ? (
              <div className="text-center text-xs text-slate-500 py-10">Loading conversation...</div>
            ) : messages.length === 0 ? (
              <div className="text-center text-xs text-slate-500 py-16">
                No messages in <span className="text-slate-300 font-medium">{selectedTitle}</span> yet. Say hello!
              </div>
            ) : (
              messages.map((m) => {
                const isMe = me?.id && m.sender_id === me.id;
                return (
                  <div
                    key={m.id}
                    className={`flex flex-col ${isMe ? 'items-end' : 'items-start'}`}
                  >
                    <div className="text-[10px] text-slate-500 mb-1 px-1">
                      {isMe ? 'You' : m.sender_name} · {fmtTime(m.created_at)}
                    </div>
                    <div
                      className={`max-w-[75%] rounded-xl px-3.5 py-2.5 text-xs leading-relaxed whitespace-pre-wrap ${
                        isMe
                          ? 'bg-[#a98ae8] text-white'
                          : 'bg-[#1a1b26] border border-[#25273a] text-slate-200'
                      }`}
                    >
                      {m.message}
                    </div>
                  </div>
                );
              })
            )}
            <div ref={bottomRef} />
          </div>

          {/* Composer */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!draft.trim() || sendMutation.isPending) return;
              sendMutation.mutate();
            }}
            className="p-3.5 bg-[#141520] border-t border-[#25273a] flex items-center gap-2.5"
          >
            <input
              type="text"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder={`Message ${selectedTitle}...`}
              className="flex-1 rounded-lg bg-[#101116] border border-[#25273a] px-3.5 py-2.5 text-xs text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-[#a98ae8]"
            />
            <button
              type="submit"
              disabled={sendMutation.isPending || !draft.trim()}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg bg-[#a98ae8] hover:bg-[#9a78e0] text-white text-xs font-semibold disabled:opacity-50"
            >
              <Send className="w-3.5 h-3.5" />
              <span>Send</span>
            </button>
          </form>
        </section>
      </div>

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
        onAcceptIncoming={() => void handleAcceptIncoming()}
        onConnected={() => setCallState('In Call')}
        onEndCall={handleEndCall}
        onClose={handleCloseCallModal}
      />
    </DashboardLayout>
  );
}
