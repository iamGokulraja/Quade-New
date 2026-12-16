import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Calendar, Clock, GripVertical, MessageSquare, RefreshCw, Send } from 'lucide-react';
import { authAPI, teamChatAPI, WorkOrderRecord } from '../lib/api';

const KANBAN_COLUMNS = [
  { id: 'Pending', label: 'Pending', accent: 'border-slate-600 text-slate-300' },
  { id: 'In Progress', label: 'In Progress', accent: 'border-[#a98ae8] text-[#a98ae8]' },
  { id: 'QC Review', label: 'QC Review', accent: 'border-amber-400 text-amber-300' },
  { id: 'Completed', label: 'Completed', accent: 'border-emerald-400 text-emerald-300' },
] as const;

function mapStatusToColumn(raw?: string | null): (typeof KANBAN_COLUMNS)[number]['id'] {
  const s = (raw || '').trim().toLowerCase();
  if (['completed', 'approved', 'qc approved', 'done', 'delivered'].includes(s)) return 'Completed';
  if (['ready for qc', 'ready_for_qc', 'submitted for qc', 'qc review', 'qc_review'].includes(s)) return 'QC Review';
  if (['in progress', 'in_progress', 'assigned', 'rejected', 'qc_rejected'].includes(s)) return 'In Progress';
  return 'Pending';
}

export function WorkOrdersKanbanView({
  workOrders,
  onOpenWorkOrder,
  onMoveStatus,
  canEditStatus,
}: {
  workOrders: WorkOrderRecord[];
  onOpenWorkOrder: (wo: WorkOrderRecord) => void;
  onMoveStatus: (wo: WorkOrderRecord, nextStatus: string) => void;
  canEditStatus: boolean;
}) {
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [hoverCol, setHoverCol] = useState<string | null>(null);

  return (
    <div className="p-4 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4 bg-[#101116]">
      {KANBAN_COLUMNS.map((col) => {
        const cards = workOrders.filter((w) => mapStatusToColumn(w.status || w.eng_status) === col.id);
        const isOver = hoverCol === col.id;
        return (
          <div
            key={col.id}
            onDragOver={(e) => {
              if (!canEditStatus) return;
              e.preventDefault();
              setHoverCol(col.id);
            }}
            onDragLeave={() => setHoverCol(null)}
            onDrop={(e) => {
              e.preventDefault();
              setHoverCol(null);
              if (!canEditStatus) return;
              const woId = e.dataTransfer.getData('text/plain') || draggingId;
              const wo = workOrders.find((w) => w.id === woId);
              if (wo && mapStatusToColumn(wo.status || wo.eng_status) !== col.id) {
                onMoveStatus(wo, col.id);
              }
              setDraggingId(null);
            }}
            className={`rounded-lg bg-[#141520] border transition-colors flex flex-col min-h-[340px] ${
              isOver ? 'border-[#a98ae8] bg-[#a98ae8]/5' : 'border-[#25273a]'
            }`}
          >
            <div className={`px-3.5 py-2.5 border-b border-[#25273a] border-t-2 rounded-t-lg flex items-center justify-between ${col.accent}`}>
              <span className="text-xs font-semibold">{col.label}</span>
              <span className="text-[11px] font-mono bg-[#101116] px-2 py-0.5 rounded border border-[#25273a]">
                {cards.length}
              </span>
            </div>

            <div className="p-2.5 space-y-2.5 flex-1">
              {cards.length === 0 ? (
                <div className="py-10 text-center text-[11px] text-slate-500 border border-dashed border-[#25273a] rounded-md">
                  {canEditStatus ? 'Drop work order here' : 'No work orders'}
                </div>
              ) : (
                cards.map((wo) => (
                  <div
                    key={wo.id}
                    draggable={canEditStatus}
                    onDragStart={(e) => {
                      setDraggingId(wo.id);
                      e.dataTransfer.setData('text/plain', wo.id);
                    }}
                    onDragEnd={() => {
                      setDraggingId(null);
                      setHoverCol(null);
                    }}
                    onClick={() => onOpenWorkOrder(wo)}
                    className="p-3 rounded-lg bg-[#101116] border border-[#25273a] hover:border-[#a98ae8]/60 cursor-pointer space-y-2 transition-colors"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-semibold text-[#a98ae8]">
                        {wo.code || wo.wo_number}
                      </span>
                      {canEditStatus && <GripVertical className="w-3.5 h-3.5 text-slate-600" />}
                    </div>
                    <p className="text-xs text-slate-200 line-clamp-2">
                      {wo.room_name || wo.title || wo.scope}
                    </p>
                    <div className="flex items-center justify-between text-[10px] text-slate-400 pt-1 border-t border-[#25273a]/70">
                      <span className="truncate">{wo.assigned_2d_engineer_name || wo.engineer_name || 'Unassigned'}</span>
                      <span className="font-mono shrink-0">
                        {Number(wo.actual_hours || 0).toFixed(1)}h / {Number(wo.estimated_hours || wo.estimated_engineer_hours || 0).toFixed(1)}h
                      </span>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function WorkOrdersGanttView({
  workOrders,
  onOpenWorkOrder,
}: {
  workOrders: WorkOrderRecord[];
  onOpenWorkOrder: (wo: WorkOrderRecord) => void;
}) {
  const timeline = useMemo(() => {
    const now = Date.now();
    const dayMs = 86_400_000;
    const rows = workOrders.map((wo) => {
      const startMs = wo.created_at ? new Date(wo.created_at).getTime() : now - 3 * dayMs;
      const rawEnd = wo.due_date || wo.target_date || wo.eng_planned_date;
      const endMs = rawEnd ? new Date(rawEnd).getTime() : startMs + 7 * dayMs;
      const safeEnd = Math.max(endMs, startMs + dayMs);
      return { wo, startMs, endMs: safeEnd };
    });
    if (rows.length === 0) {
      return { rows: [], minMs: now, maxMs: now + 14 * dayMs };
    }
    const minMs = Math.min(...rows.map((r) => r.startMs));
    const maxMs = Math.max(...rows.map((r) => r.endMs), minMs + 7 * dayMs);
    return { rows, minMs, maxMs };
  }, [workOrders]);

  const spanMs = Math.max(1, timeline.maxMs - timeline.minMs);

  return (
    <div className="p-4 bg-[#101116] space-y-3">
      <div className="flex items-center justify-between text-xs text-slate-400 px-1">
        <div className="flex items-center gap-1.5">
          <Calendar className="w-3.5 h-3.5 text-[#a98ae8]" />
          <span>Timeline Range:</span>
          <span className="font-mono text-slate-200">
            {new Date(timeline.minMs).toLocaleDateString()} → {new Date(timeline.maxMs).toLocaleDateString()}
          </span>
        </div>
        <span className="text-[11px]">{workOrders.length} scheduled packages</span>
      </div>

      {timeline.rows.length === 0 ? (
        <div className="py-12 text-center text-xs text-slate-500 bg-[#141520] border border-[#25273a] rounded-lg">
          No work orders to plot on the Gantt timeline yet.
        </div>
      ) : (
        <div className="bg-[#141520] border border-[#25273a] rounded-lg divide-y divide-[#25273a] overflow-hidden">
          {timeline.rows.map(({ wo, startMs, endMs }) => {
            const leftPct = Math.max(0, Math.min(92, ((startMs - timeline.minMs) / spanMs) * 100));
            const widthPct = Math.max(6, Math.min(100 - leftPct, ((endMs - startMs) / spanMs) * 100));
            const col = mapStatusToColumn(wo.status || wo.eng_status);
            const barColor =
              col === 'Completed'
                ? 'bg-emerald-500/80'
                : col === 'QC Review'
                ? 'bg-amber-500/80'
                : col === 'In Progress'
                ? 'bg-[#a98ae8]'
                : 'bg-slate-600';

            return (
              <div
                key={wo.id}
                onClick={() => onOpenWorkOrder(wo)}
                className="grid grid-cols-12 items-center gap-3 px-4 py-2.5 hover:bg-slate-800/30 cursor-pointer"
              >
                <div className="col-span-4 min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-semibold text-[#a98ae8] shrink-0">
                      {wo.code || wo.wo_number}
                    </span>
                    <span className="text-xs text-slate-200 truncate">
                      {wo.room_name || wo.title || wo.scope}
                    </span>
                  </div>
                  <div className="text-[10px] text-slate-500 flex items-center gap-1 mt-0.5">
                    <Clock className="w-3 h-3" />
                    <span>
                      {new Date(startMs).toLocaleDateString()} – {new Date(endMs).toLocaleDateString()}
                    </span>
                  </div>
                </div>

                <div className="col-span-8">
                  <div className="relative h-6 rounded bg-[#101116] border border-[#25273a] overflow-hidden">
                    <div
                      style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                      className={`absolute top-1 bottom-1 rounded ${barColor} flex items-center px-2 text-[10px] font-semibold text-white truncate`}
                      title={`${wo.code || wo.wo_number} (${col})`}
                    >
                      {col}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function ProjectBoardChatView({
  projectId,
  projectName,
}: {
  projectId: string;
  projectName: string;
}) {
  const queryClient = useQueryClient();
  const groupId = `project:${projectId}`;
  const [draft, setDraft] = useState('');
  const bottomRef = useRef<HTMLDivElement | null>(null);

  const { data: me } = useQuery({
    queryKey: ['auth', 'me'],
    queryFn: () => authAPI.me(),
    staleTime: 60_000,
  });

  const { data, isLoading, isFetching, refetch } = useQuery({
    queryKey: ['chat', 'messages', groupId, 50],
    queryFn: () => teamChatAPI.getMessages(groupId, 50),
    refetchInterval: 60000,
  });

  const sendMutation = useMutation({
    mutationFn: () => teamChatAPI.sendMessage({ group_id: groupId, message: draft.trim() }),
    onSuccess: () => {
      setDraft('');
      void queryClient.invalidateQueries({ queryKey: ['chat', 'messages', groupId] });
    },
  });

  const messages = data?.items ?? [];

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  return (
    <div className="bg-[#101116] flex flex-col h-[460px]">
      <div className="px-4 py-3 bg-[#141520] border-b border-[#25273a] flex items-center justify-between">
        <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
          <MessageSquare className="w-4 h-4 text-[#a98ae8]" />
          <span>Board Chat — {projectName}</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-[10px] font-mono text-slate-400">{groupId}</span>
          <button
            type="button"
            onClick={() => void refetch()}
            title="Refresh messages"
            className="inline-flex items-center gap-1 rounded border border-[#25273a] bg-[#101116] px-2 py-1 text-[10px] text-slate-300 hover:border-[#a98ae8] hover:text-[#a98ae8] transition"
          >
            <RefreshCw className={`w-3 h-3 ${isFetching ? 'animate-spin text-[#a98ae8]' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-3">
        {isLoading ? (
          <div className="text-center text-xs text-slate-500 py-8">Loading project chat...</div>
        ) : messages.length === 0 ? (
          <div className="text-center text-xs text-slate-500 py-12">
            No project board messages yet. Discuss WBS revisions, RFIs, or sheet handoffs here.
          </div>
        ) : (
          messages.map((m) => {
            const isMe = me?.id && m.sender_id === me.id;
            return (
              <div key={m.id} className={`flex flex-col ${isMe ? 'items-end' : 'items-start'}`}>
                <span className="text-[10px] text-slate-500 mb-1 px-1">
                  {isMe ? 'You' : m.sender_name}
                  {m.created_at ? ` · ${new Date(m.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : ''}
                </span>
                <div
                  className={`max-w-[75%] rounded-xl px-3.5 py-2 text-xs whitespace-pre-wrap ${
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

      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!draft.trim() || sendMutation.isPending) return;
          sendMutation.mutate();
        }}
        className="p-3 bg-[#141520] border-t border-[#25273a] flex items-center gap-2"
      >
        <input
          type="text"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="Message the project team..."
          className="flex-1 rounded-md bg-[#101116] border border-[#25273a] px-3 py-2 text-xs text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-[#a98ae8]"
        />
        <button
          type="submit"
          disabled={sendMutation.isPending || !draft.trim()}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-[#a98ae8] hover:bg-[#9a78e0] text-white text-xs font-semibold disabled:opacity-50"
        >
          <Send className="w-3.5 h-3.5" />
          <span>Send</span>
        </button>
      </form>
    </div>
  );
}
