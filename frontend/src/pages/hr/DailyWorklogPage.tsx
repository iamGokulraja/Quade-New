import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ClipboardList,
  Clock,
  Copy,
  History,
  MessageSquare,
  Plus,
  Search,
  Send,
  Trash2,
  Users,
} from 'lucide-react';
import DashboardLayout from '../../layouts/DashboardLayout';
import {
  hrWorklogsAPI,
  projectAPI,
  tokenManager,
  type ProjectRecord,
  type WorklogHistoryItem,
  type WorklogPlanRecord,
  type WorklogSlotRow,
} from '../../lib/api';

const PRIORITIES: Array<{ key: WorklogSlotRow['priority']; label: string; border: string; bar: string; text: string }> = [
  { key: 'urgent', label: 'Urgent', border: 'border-l-rose-500', bar: 'bg-rose-500', text: 'text-rose-400' },
  { key: 'high', label: 'High', border: 'border-l-amber-400', bar: 'bg-amber-400', text: 'text-amber-300' },
  { key: 'normal', label: 'Normal', border: 'border-l-[#a98ae8]', bar: 'bg-[#a98ae8]', text: 'text-[#cbb5f5]' },
  { key: 'low', label: 'Low', border: 'border-l-slate-500', bar: 'bg-slate-500', text: 'text-slate-400' },
];

const ENERGY_OPTIONS = [
  { key: 'energized', emoji: '⚡', label: 'Energized' },
  { key: 'steady', emoji: '🙂', label: 'Steady' },
  { key: 'stretched', emoji: '😓', label: 'Stretched' },
  { key: 'drained', emoji: '🪫', label: 'Drained' },
];

const REASON_CHIPS = [
  'Waiting on client / RFI',
  'Blocked on dependency',
  'Took longer than planned',
  'Pulled into urgent work',
  'Pending QC feedback',
];

const DAY_START = 8 * 60 + 30;
const DAY_END = 17 * 60 + 30;

function istDate(offsetDays = 0): string {
  const now = new Date();
  const utcMs = now.getTime() + now.getTimezoneOffset() * 60000;
  const ist = new Date(utcMs + 5.5 * 3600000 + offsetDays * 86400000);
  return `${ist.getFullYear()}-${String(ist.getMonth() + 1).padStart(2, '0')}-${String(ist.getDate()).padStart(2, '0')}`;
}

function shiftDate(iso: string, delta: number): string {
  const d = new Date(`${iso}T12:00:00`);
  d.setDate(d.getDate() + delta);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function toMin(t?: string): number | null {
  if (!t || !t.includes(':')) return null;
  const [h, m] = t.split(':').map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) return null;
  return h * 60 + m;
}

function fmtHrs(min: number): string {
  if (min <= 0) return '0h';
  const h = Math.floor(min / 60);
  const m = min % 60;
  return `${h}h${m ? ` ${m}m` : ''}`;
}

function fmt12(t?: string): string {
  if (!t || !t.includes(':')) return t || '';
  const [hRaw, m] = t.split(':').map(Number);
  const ampm = hRaw >= 12 ? 'PM' : 'AM';
  const h = hRaw % 12 || 12;
  return `${h}:${String(m || 0).padStart(2, '0')} ${ampm}`;
}

function normalizeRoleKey(raw?: string | null): string {
  const k = (raw || '').trim().toLowerCase();
  if (k === 'pm' || k === 'product_engineer') return 'project_manager';
  if (k === 'qc_reviewer') return 'qc';
  return k || 'engineer';
}

function formatRoleLabel(raw?: string | null): string {
  const k = normalizeRoleKey(raw);
  if (k === 'project_manager') return 'Project Manager';
  if (k === 'team_lead') return 'Team Lead';
  if (k === 'qc') return 'QC';
  if (k === 'engineer' || k === 'user') return 'Employee';
  return k.replace('_', ' ');
}

function formatLongDate(iso: string): string {
  const d = new Date(`${iso}T12:00:00`);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString(undefined, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

function buildDefaultDay(carryForward: WorklogSlotRow[]): WorklogSlotRow[] {
  const slots: WorklogSlotRow[] = [];
  if (carryForward.length > 0) {
    carryForward.forEach((cf, idx) => {
      slots.push({
        id: `cf-${Date.now()}-${idx}`,
        start_time: idx === 0 ? '08:30' : '10:30',
        end_time: idx === 0 ? '10:30' : '12:30',
        project_id: cf.project_id || '',
        project_name: cf.project_name || '',
        task_name: cf.task_name || '',
        deliverable: cf.deliverable || '',
        priority: cf.priority || 'high',
        notes: cf.notes || '',
        is_break: false,
        carried_over: true,
      });
    });
  } else {
    slots.push(
      {
        id: `s1-${Date.now()}`,
        start_time: '08:30',
        end_time: '10:30',
        project_id: '',
        task_name: '',
        deliverable: '',
        priority: 'normal',
        notes: '',
        is_break: false,
      },
      {
        id: `s2-${Date.now() + 1}`,
        start_time: '10:30',
        end_time: '12:30',
        project_id: '',
        task_name: '',
        deliverable: '',
        priority: 'normal',
        notes: '',
        is_break: false,
      }
    );
  }
  slots.push(
    {
      id: `brk-${Date.now() + 2}`,
      start_time: '12:30',
      end_time: '13:30',
      task_name: 'Lunch Break',
      priority: 'low',
      is_break: true,
    },
    {
      id: `s3-${Date.now() + 3}`,
      start_time: '13:30',
      end_time: '15:30',
      project_id: '',
      task_name: '',
      deliverable: '',
      priority: 'normal',
      notes: '',
      is_break: false,
    },
    {
      id: `s4-${Date.now() + 4}`,
      start_time: '15:30',
      end_time: '17:30',
      project_id: '',
      task_name: '',
      deliverable: '',
      priority: 'normal',
      notes: '',
      is_break: false,
    }
  );
  return slots;
}

export default function DailyWorklogPage() {
  const role = normalizeRoleKey(tokenManager.getUserRole());
  const today = istDate();
  const tomorrow = istDate(1);

  // Admin, HR, and Client do not have Worklogs
  const isExcludedRole = role === 'admin' || role === 'hr' || role === 'client';
  const isPM = role === 'project_manager';
  const isTeamLead = role === 'team_lead';

  const [tab, setTab] = useState<'mine' | 'team' | 'history'>('mine');
  const [selectedDate, setSelectedDate] = useState(today);

  const { data: projectsRes } = useQuery({
    queryKey: ['worklog-projects'],
    queryFn: () => projectAPI.list({ page_size: 100 }),
    enabled: !isExcludedRole,
    staleTime: 60_000,
  });
  const projects: ProjectRecord[] = projectsRes?.items || [];

  const planQ = useQuery({
    queryKey: ['hr', 'worklogs', 'plan', selectedDate],
    queryFn: () => hrWorklogsAPI.getPlan(selectedDate),
    enabled: !isExcludedRole,
    staleTime: 10_000,
  });

  // PM, Team Lead, or QC Lead with direct reports can view team submissions & team history
  const canViewTeam = isPM || isTeamLead || Boolean(planQ.data?.can_view_team);

  if (isExcludedRole) {
    return (
      <DashboardLayout title="Daily Worklog">
        <div className="bg-[#141520] border border-[#25273a] rounded-xl p-8 text-center max-w-lg mx-auto mt-10">
          <ClipboardList className="w-10 h-10 text-slate-500 mx-auto mb-3" />
          <h2 className="text-base font-bold text-white">Daily Worklog Not Applicable</h2>
          <p className="text-xs text-slate-400 mt-2">
            Daily Worklogs are available for Employees, QC, Team Leads, and Project Managers.
          </p>
        </div>
      </DashboardLayout>
    );
  }

  const teamTabLabel = isPM
    ? 'Team Lead Submissions'
    : isTeamLead
    ? "My Team's Submissions"
    : 'QC Team Submissions';

  const subtitleText = isPM
    ? 'Submit your daily worklog or review your reporting Team Leads.'
    : isTeamLead
    ? 'Submit your daily worklog to your Project Manager & review your reporting team.'
    : role === 'qc'
    ? canViewTeam
      ? 'Submit your daily worklog & review your reporting QC team.'
      : 'Submit your daily worklog to your QC Lead.'
    : 'Submit your daily worklog to your Team Lead.';

  const tabBtnCls = (active: boolean) =>
    `inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs sm:text-sm font-semibold transition-colors ${
      active
        ? 'bg-[#a98ae8] text-[#101116] shadow-sm'
        : 'bg-[#141520] border border-[#25273a] text-slate-300 hover:border-[#a98ae8]/50 hover:text-white'
    }`;

  return (
    <DashboardLayout title="Daily Worklog">
      <div className="space-y-5">
        {/* Top Date & Context Header */}
        <div className="bg-[#141520] border border-[#25273a] rounded-xl px-5 py-4 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#a98ae8]/15 border border-[#a98ae8]/35 flex items-center justify-center text-[#cbb5f5] shrink-0">
              <Calendar className="w-5 h-5" />
            </div>
            <div>
              <div className="text-base font-bold text-white tracking-tight">
                {formatLongDate(selectedDate)}
              </div>
              <div className="flex flex-wrap items-center gap-2 mt-0.5 text-xs text-slate-400">
                <span className="inline-flex items-center gap-1 text-[#cbb5f5] font-medium">
                  <Clock className="w-3.5 h-3.5" />
                  Daily Submission: 9:00 AM IST
                </span>
                <span>·</span>
                <span>{subtitleText}</span>
              </div>
            </div>
          </div>

          {tab !== 'history' && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setSelectedDate((d) => shiftDate(d, -1))}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#101116] border border-[#25273a] text-xs text-slate-200 hover:border-[#a98ae8]"
                title="Previous day"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                Prev
              </button>
              <input
                type="date"
                aria-label="Worklog Date"
                value={selectedDate}
                max={tomorrow}
                onChange={(e) => setSelectedDate(e.target.value || today)}
                className="px-3 py-1.5 rounded-lg bg-[#101116] border border-[#25273a] text-xs font-medium text-white focus:border-[#a98ae8] focus:outline-none"
              />
              <button
                type="button"
                disabled={selectedDate >= tomorrow}
                onClick={() => setSelectedDate((d) => (d < tomorrow ? shiftDate(d, 1) : d))}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#101116] border border-[#25273a] text-xs text-slate-200 hover:border-[#a98ae8] disabled:opacity-40"
                title="Next day"
              >
                Next
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setSelectedDate(today)}
                className={`rounded-full border px-3 py-1 text-xs font-semibold transition ${
                  selectedDate === today
                    ? 'border-[#a98ae8]/60 bg-[#a98ae8]/20 text-[#e1d4fb]'
                    : 'border-[#25273a] text-slate-400 hover:text-white'
                }`}
              >
                Today
              </button>
              <button
                type="button"
                onClick={() => setSelectedDate(tomorrow)}
                className={`rounded-full border px-3 py-1 text-xs font-semibold transition ${
                  selectedDate === tomorrow
                    ? 'border-[#a98ae8]/60 bg-[#a98ae8]/20 text-[#e1d4fb]'
                    : 'border-[#25273a] text-slate-400 hover:text-white'
                }`}
              >
                Tomorrow
              </button>
            </div>
          )}
        </div>

        {/* Navigation Tabs */}
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => setTab('mine')} className={tabBtnCls(tab === 'mine')}>
            <ClipboardList className="w-4 h-4" />
            My Worklog
          </button>
          {canViewTeam && (
            <button type="button" onClick={() => setTab('team')} className={tabBtnCls(tab === 'team')}>
              <Users className="w-4 h-4" />
              {teamTabLabel}
            </button>
          )}
          <button type="button" onClick={() => setTab('history')} className={tabBtnCls(tab === 'history')}>
            <History className="w-4 h-4" />
            Worklog History
          </button>
        </div>

        {/* Active View */}
        {tab === 'mine' && (
          <UnifiedWorklogView
            role={role}
            projects={projects}
            selectedDate={selectedDate}
            setSelectedDate={setSelectedDate}
            planData={planQ.data}
            isLoading={planQ.isLoading}
          />
        )}

        {tab === 'team' && canViewTeam && (
          <TeamSubmissionsView
            date={selectedDate}
            onSelectDate={setSelectedDate}
            isPM={isPM}
          />
        )}

        {tab === 'history' && (
          <WorklogHistoryTable
            canViewTeam={canViewTeam}
            isPM={isPM}
            onOpenDate={(d) => {
              setSelectedDate(d);
              setTab('mine');
            }}
          />
        )}
      </div>
    </DashboardLayout>
  );
}

/* ─────────────────────────────────────────────────────────────────────────────
   1. Unified Worklog Template (Employee, QC, Team Lead, Project Manager)
   ───────────────────────────────────────────────────────────────────────────── */
function UnifiedWorklogView({
  role,
  projects,
  selectedDate,
  setSelectedDate,
  planData,
  isLoading,
}: {
  role: string;
  projects: ProjectRecord[];
  selectedDate: string;
  setSelectedDate: (d: string) => void;
  planData?: Awaited<ReturnType<typeof hrWorklogsAPI.getPlan>>;
  isLoading: boolean;
}) {
  const queryClient = useQueryClient();
  const today = istDate();
  const [rows, setRows] = useState<WorklogSlotRow[]>([]);
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const plan = planData?.plan || null;
  const previousPlan = planData?.previous_plan || null;
  const carryForward = planData?.carry_forward || [];
  const recentDates = planData?.recent_dates || [];
  const reportingManager = planData?.reporting_manager || null;
  const isPastDate = selectedDate < today;
  const locked = Boolean(plan?.pulse_sent_at) || isPastDate;

  const bossTitle =
    role === 'project_manager'
      ? 'Admin'
      : role === 'team_lead'
      ? 'Project Manager'
      : role === 'qc'
      ? 'QC Lead'
      : 'Team Lead';
  const boss = reportingManager?.name ? `${bossTitle} (${reportingManager.name})` : bossTitle;

  useEffect(() => {
    if (isLoading) return;
    if (plan && plan.rows.length > 0) {
      setRows(plan.rows);
    } else {
      setRows(buildDefaultDay(carryForward));
    }
  }, [planData?.plan_date, plan?.id, plan?.updated_at, isLoading]);

  const saveMutation = useMutation({
    mutationFn: (submit: boolean) =>
      hrWorklogsAPI.savePlan({ plan_date: selectedDate, rows, submit }),
    onSuccess: (_res, submit) => {
      setBanner({
        type: 'ok',
        text: submit
          ? role === 'project_manager'
            ? 'Daily worklog submitted successfully.'
            : `Worklog submitted to your ${boss}.`
          : 'Draft saved.',
      });
      void queryClient.invalidateQueries({ queryKey: ['hr', 'worklogs'] });
    },
    onError: (err: Error) => {
      setBanner({ type: 'err', text: err.message || 'Could not save worklog.' });
    },
  });

  const updateRow = (idx: number, patch: Partial<WorklogSlotRow>) => {
    setRows((prev) => prev.map((r, i) => (i === idx ? { ...r, ...patch } : r)));
  };

  const addRow = (isBreak = false) => {
    const last = rows[rows.length - 1];
    setRows((prev) => [
      ...prev,
      {
        id: `r-${Date.now()}`,
        start_time: last?.end_time || '08:30',
        end_time: '',
        project_id: '',
        task_name: isBreak ? 'Break' : '',
        deliverable: '',
        priority: isBreak ? 'low' : 'normal',
        notes: '',
        is_break: isBreak,
      },
    ]);
  };

  const copyYesterday = () => {
    if (!previousPlan?.rows?.length) {
      setBanner({ type: 'err', text: 'No earlier worklog found to copy.' });
      return;
    }
    setRows(
      previousPlan.rows.map((r, i) => ({
        ...r,
        id: `cp-${Date.now()}-${i}`,
        carried_over: false,
        done: false,
        not_done_reason: null,
      }))
    );
    setBanner({ type: 'ok', text: `Copied layout from ${previousPlan.plan_date}.` });
  };

  const summary = useMemo(() => {
    const parsed = rows
      .map((r) => ({ ...r, a: toMin(r.start_time), b: toMin(r.end_time) }))
      .filter((r) => r.a !== null && r.b !== null && (r.b as number) > (r.a as number));
    const work = parsed.filter((r) => !r.is_break);
    const workMin = work.reduce((acc, r) => acc + ((r.b as number) - (r.a as number)), 0);
    const breakMin = parsed
      .filter((r) => r.is_break)
      .reduce((acc, r) => acc + ((r.b as number) - (r.a as number)), 0);
    return { parsed, workCount: work.length, workMin, breakMin };
  }, [rows]);

  const carriedCount = rows.filter((r) => r.carried_over).length;

  return (
    <div className="space-y-5">
      {/* Quick jump to recent dates */}
      {recentDates.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-slate-500 font-medium">Recent Dates:</span>
          {recentDates.slice(0, 7).map((item) => (
            <button
              key={item.date}
              type="button"
              onClick={() => {
                setSelectedDate(item.date);
                setBanner(null);
              }}
              className={`rounded-full border px-3 py-1 text-[11px] font-medium transition ${
                selectedDate === item.date
                  ? 'border-[#a98ae8]/60 bg-[#a98ae8]/20 text-[#e1d4fb]'
                  : 'border-[#25273a] bg-[#141520] text-slate-400 hover:text-white'
              }`}
            >
              {item.date} · {item.status}
            </button>
          ))}
        </div>
      )}

      {banner && (
        <div
          className={`p-3 rounded-xl text-xs border ${
            banner.type === 'ok'
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
              : 'bg-rose-500/10 border-rose-500/30 text-rose-300'
          }`}
        >
          {banner.text}
        </div>
      )}

      {/* Standardized Worklog Sheet Card */}
      <div className="bg-[#141520] border border-[#25273a] rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[#25273a] flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-bold text-white tracking-tight">
              {selectedDate === today
                ? "Today's Worklog"
                : selectedDate > today
                ? "Tomorrow's Worklog"
                : `Worklog for ${selectedDate}`}{' '}
              · 8:30 AM – 5:30 PM
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              {isPastDate
                ? 'Viewing previous worklog (read-only).'
                : locked
                ? 'End-of-day pulse sent — this day is closed.'
                : role === 'project_manager'
                ? 'Plan your day and click Save & Submit Worklog.'
                : `Submit by 9:00 AM IST. Submitting sends your worklog to your ${boss}.`}
            </p>
          </div>
          <span
            className={`px-3 py-1 rounded-full border text-xs font-medium ${
              locked
                ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                : plan?.status === 'submitted'
                ? 'border-[#a98ae8]/50 bg-[#a98ae8]/15 text-[#cbb5f5]'
                : 'border-[#25273a] bg-[#101116] text-slate-300'
            }`}
          >
            {locked ? 'Day Closed' : plan?.status === 'submitted' ? 'Submitted' : plan ? 'Draft' : 'Not Submitted'}
          </span>
        </div>

        <div className="p-4 sm:p-5 space-y-4">
          {carriedCount > 0 && !plan && (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
              {carriedCount} unfinished task{carriedCount > 1 ? 's' : ''} from your previous pulse{' '}
              {carriedCount > 1 ? 'are' : 'is'} pre-filled at the top.
            </div>
          )}

          {/* Day Summary + Visual Timeline */}
          <div className="rounded-xl border border-[#25273a] bg-[#101116] p-4">
            <div className="grid grid-cols-3 gap-3 text-center">
              <div>
                <p className="text-xl font-bold text-white">{fmtHrs(summary.workMin)}</p>
                <p className="text-[11px] uppercase tracking-wider text-slate-500 mt-0.5">Planned Work</p>
              </div>
              <div>
                <p className="text-xl font-bold text-white">{summary.workCount}</p>
                <p className="text-[11px] uppercase tracking-wider text-slate-500 mt-0.5">Tasks</p>
              </div>
              <div>
                <p className="text-xl font-bold text-white">{fmtHrs(summary.breakMin)}</p>
                <p className="text-[11px] uppercase tracking-wider text-slate-500 mt-0.5">Break</p>
              </div>
            </div>
            <div className="relative mt-3.5 h-3 overflow-hidden rounded-full bg-[#1c1e2e]">
              {summary.parsed.map((r, i) => {
                const span = DAY_END - DAY_START;
                const left = Math.max(0, (((r.a as number) - DAY_START) / span) * 100);
                const width = Math.max(
                  0,
                  Math.min(100 - left, (((r.b as number) - Math.max(r.a as number, DAY_START)) / span) * 100)
                );
                const prio = PRIORITIES.find((p) => p.key === r.priority);
                return (
                  <div
                    key={r.id || i}
                    className={`absolute top-0 h-full ${r.is_break ? 'bg-slate-600' : prio?.bar || 'bg-[#a98ae8]'}`}
                    style={{ left: `${left}%`, width: `${width}%` }}
                    title={`${r.task_name || 'Slot'} ${r.start_time}–${r.end_time}`}
                  />
                );
              })}
            </div>
            <div className="mt-1.5 flex justify-between text-[10px] text-slate-500">
              <span>8:30 AM</span>
              <span>12:30 PM</span>
              <span>5:30 PM</span>
            </div>
          </div>

          {/* Column Headers */}
          <div className="hidden lg:grid grid-cols-[16.5rem_11rem_1fr_1fr_7rem_1fr_2rem] gap-2 px-1 pt-1 text-[11px] font-bold uppercase tracking-wider text-slate-500">
            <span>Time Slot</span>
            <span>Project</span>
            <span>Task</span>
            <span>Deliverable</span>
            <span>Priority</span>
            <span>Notes</span>
            <span />
          </div>

          {/* Slot Rows */}
          <div className="space-y-2.5">
            {rows.map((r, idx) => {
              const prio = PRIORITIES.find((p) => p.key === r.priority) || PRIORITIES[2];
              return (
                <div
                  key={r.id || idx}
                  className={`grid grid-cols-2 lg:grid-cols-[16.5rem_11rem_1fr_1fr_7rem_1fr_2rem] items-center gap-2 rounded-xl border border-l-4 p-2.5 ${
                    r.is_break
                      ? 'border-[#25273a] border-l-slate-600 bg-[#101116]/60'
                      : `border-[#25273a] bg-[#101116] ${prio.border}`
                  } ${r.carried_over ? 'ring-1 ring-amber-500/40' : ''}`}
                >
                  <div className="col-span-2 lg:col-span-1 flex items-center gap-1.5">
                    <input
                      type="time"
                      step="900"
                      value={r.start_time}
                      disabled={locked}
                      onChange={(e) => updateRow(idx, { start_time: e.target.value })}
                      className="min-w-0 flex-1 px-2 py-1.5 rounded-lg bg-[#141520] border border-[#25273a] text-sm text-slate-100 focus:border-[#a98ae8] focus:outline-none"
                    />
                    <span className="text-slate-500">–</span>
                    <input
                      type="time"
                      step="900"
                      value={r.end_time}
                      disabled={locked}
                      onChange={(e) => updateRow(idx, { end_time: e.target.value })}
                      className="min-w-0 flex-1 px-2 py-1.5 rounded-lg bg-[#141520] border border-[#25273a] text-sm text-slate-100 focus:border-[#a98ae8] focus:outline-none"
                    />
                  </div>
                  {r.is_break ? (
                    <span className="col-span-2 lg:col-span-5 px-2 text-sm text-slate-400">
                      General / Break — {r.task_name || 'Break'}
                    </span>
                  ) : (
                    <>
                      <select
                        value={r.project_id || ''}
                        disabled={locked}
                        onChange={(e) => {
                          const p = projects.find((x) => x.id === e.target.value);
                          updateRow(idx, { project_id: e.target.value, project_name: p?.name || '' });
                        }}
                        className="px-2.5 py-1.5 rounded-lg bg-[#141520] border border-[#25273a] text-sm text-slate-100 focus:border-[#a98ae8] focus:outline-none"
                      >
                        <option value="">General</option>
                        {projects.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                      </select>
                      <input
                        type="text"
                        placeholder="Task"
                        value={r.task_name}
                        disabled={locked}
                        onChange={(e) => updateRow(idx, { task_name: e.target.value })}
                        className="col-span-2 lg:col-span-1 px-2.5 py-1.5 rounded-lg bg-[#141520] border border-[#25273a] text-sm text-slate-100 placeholder:text-slate-600 focus:border-[#a98ae8] focus:outline-none"
                      />
                      <input
                        type="text"
                        placeholder="Deliverable"
                        value={r.deliverable || ''}
                        disabled={locked}
                        onChange={(e) => updateRow(idx, { deliverable: e.target.value })}
                        className="col-span-2 lg:col-span-1 px-2.5 py-1.5 rounded-lg bg-[#141520] border border-[#25273a] text-sm text-slate-100 placeholder:text-slate-600 focus:border-[#a98ae8] focus:outline-none"
                      />
                      <select
                        value={r.priority}
                        disabled={locked}
                        onChange={(e) =>
                          updateRow(idx, { priority: e.target.value as WorklogSlotRow['priority'] })
                        }
                        className="px-2.5 py-1.5 rounded-lg bg-[#141520] border border-[#25273a] text-sm text-slate-100 focus:border-[#a98ae8] focus:outline-none"
                      >
                        {PRIORITIES.map((p) => (
                          <option key={p.key} value={p.key}>
                            {p.label}
                          </option>
                        ))}
                      </select>
                      <input
                        type="text"
                        placeholder="Notes"
                        value={r.notes || ''}
                        disabled={locked}
                        onChange={(e) => updateRow(idx, { notes: e.target.value })}
                        className="px-2.5 py-1.5 rounded-lg bg-[#141520] border border-[#25273a] text-sm text-slate-100 placeholder:text-slate-600 focus:border-[#a98ae8] focus:outline-none"
                      />
                    </>
                  )}
                  {!locked && (
                    <button
                      type="button"
                      onClick={() => setRows((prev) => prev.filter((_, i) => i !== idx))}
                      className="justify-self-end p-1.5 rounded-lg text-slate-500 hover:bg-rose-500/10 hover:text-rose-400"
                      title="Delete row"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>

          {/* Sheet Actions */}
          {!locked && (
            <div className="pt-2 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => addRow(false)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#25273a] bg-[#101116] text-xs font-medium text-slate-200 hover:border-[#a98ae8]"
              >
                <Plus className="w-3.5 h-3.5" /> Add Row
              </button>
              <button
                type="button"
                onClick={() => addRow(true)}
                className="px-3 py-1.5 rounded-lg text-xs text-slate-400 hover:text-white"
              >
                + Break
              </button>
              <button
                type="button"
                onClick={copyYesterday}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#25273a] bg-[#101116] text-xs font-medium text-slate-200 hover:border-[#a98ae8]"
              >
                <Copy className="w-3.5 h-3.5" /> Copy Previous
              </button>
              <div className="ml-auto flex gap-2">
                <button
                  type="button"
                  disabled={saveMutation.isPending}
                  onClick={() => saveMutation.mutate(false)}
                  className="px-4 py-2 rounded-lg border border-[#25273a] bg-[#101116] text-xs font-semibold text-slate-200 hover:border-[#a98ae8] disabled:opacity-50"
                >
                  Save Draft
                </button>
                <button
                  type="button"
                  disabled={saveMutation.isPending}
                  onClick={() => saveMutation.mutate(true)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#a98ae8] hover:bg-[#9a78e0] text-[#101116] text-xs font-bold disabled:opacity-50"
                >
                  <Send className="w-3.5 h-3.5" />
                  {plan?.status === 'submitted' ? 'Update Worklog' : 'Save & Submit Worklog'}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* 10-Second EOD Pulse Panel */}
      {plan?.status === 'submitted' && selectedDate === today && (
        <PulsePanelCard plan={plan} boss={boss} />
      )}
    </div>
  );
}

function PulsePanelCard({ plan, boss }: { plan: WorklogPlanRecord; boss: string }) {
  const queryClient = useQueryClient();
  const workRows = plan.rows.filter((r) => !r.is_break && r.task_name?.trim());
  const sent = Boolean(plan.pulse_sent_at);

  const [doneMap, setDoneMap] = useState<Record<string, boolean>>({});
  const [reasonMap, setReasonMap] = useState<Record<string, string>>({});
  const [energy, setEnergy] = useState(plan.energy || '');
  const [pulseMsg, setPulseMsg] = useState<string | null>(null);
  const [pulseErr, setPulseErr] = useState<string | null>(null);

  const isDone = (r: WorklogSlotRow) => (sent ? Boolean(r.done) : Boolean(doneMap[r.id || '']));
  const missingReasons = workRows.filter(
    (r) => !isDone(r) && !(reasonMap[r.id || ''] || '').trim()
  );

  const pulseMutation = useMutation({
    mutationFn: () =>
      hrWorklogsAPI.sendPulse({
        plan_date: plan.plan_date,
        energy: energy || undefined,
        items: workRows.map((r) => ({
          row_id: r.id || '',
          done: Boolean(doneMap[r.id || '']),
          reason: reasonMap[r.id || ''] || null,
        })),
      }),
    onSuccess: (res) => {
      setPulseErr(null);
      setPulseMsg(
        `Pulse sent: ${res.done} done${res.unfinished ? `, ${res.unfinished} carried forward` : ''}.`
      );
      void queryClient.invalidateQueries({ queryKey: ['hr', 'worklogs'] });
    },
    onError: (err: Error) => {
      setPulseErr(err.message || 'Could not send EOD pulse.');
    },
  });

  if (workRows.length === 0) return null;

  return (
    <div className="bg-[#141520] border border-[#25273a] rounded-xl overflow-hidden">
      <div className="px-5 py-3.5 border-b border-[#25273a] flex items-center justify-between">
        <div>
          <h3 className="text-sm font-semibold text-white">10-Second EOD Pulse</h3>
          <p className="text-xs text-slate-400">
            {sent
              ? `Sent to your ${boss}.`
              : 'Tick completed tasks. Unfinished tasks automatically carry forward to tomorrow.'}
          </p>
        </div>
        {sent && (
          <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-400">
            <CheckCircle2 className="w-4 h-4" /> Sent
          </span>
        )}
      </div>

      <div className="p-4 sm:p-5 space-y-2.5">
        {pulseMsg && (
          <div className="p-2.5 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-300">
            {pulseMsg}
          </div>
        )}
        {pulseErr && (
          <div className="p-2.5 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300">
            {pulseErr}
          </div>
        )}

        {workRows.map((r) => {
          const rid = r.id || '';
          const ok = isDone(r);
          return (
            <div
              key={rid}
              className={`rounded-xl border p-3 ${
                ok ? 'border-emerald-500/30 bg-emerald-500/[0.06]' : 'border-[#25273a] bg-[#101116]'
              }`}
            >
              <label className={`flex items-start gap-3 ${sent ? '' : 'cursor-pointer'}`}>
                <input
                  type="checkbox"
                  checked={ok}
                  disabled={sent}
                  onChange={(e) => setDoneMap((prev) => ({ ...prev, [rid]: e.target.checked }))}
                  className="mt-0.5 h-4 w-4 accent-emerald-500"
                />
                <span className="min-w-0 flex-1">
                  <span
                    className={`block text-xs font-medium ${
                      ok ? 'text-slate-400 line-through' : 'text-white'
                    }`}
                  >
                    {r.task_name}
                  </span>
                  <span className="text-[11px] text-slate-500">
                    {fmt12(r.start_time)} – {fmt12(r.end_time)}
                    {r.deliverable ? ` · ${r.deliverable}` : ''}
                  </span>
                </span>
              </label>

              {!ok && (
                <div className="mt-2 pl-7">
                  {sent ? (
                    <p className="text-xs text-amber-300">Unfinished: {r.not_done_reason}</p>
                  ) : (
                    <>
                      <input
                        type="text"
                        value={reasonMap[rid] || ''}
                        onChange={(e) =>
                          setReasonMap((prev) => ({ ...prev, [rid]: e.target.value }))
                        }
                        placeholder="Reason for unfinished task"
                        className="w-full rounded-lg border border-amber-500/30 bg-[#141520] px-3 py-1.5 text-xs text-white placeholder:text-slate-500"
                      />
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {REASON_CHIPS.map((chip) => (
                          <button
                            key={chip}
                            type="button"
                            onClick={() => setReasonMap((prev) => ({ ...prev, [rid]: chip }))}
                            className="rounded-full border border-[#25273a] px-2.5 py-0.5 text-[10px] text-slate-300 hover:border-amber-400 hover:text-amber-200"
                          >
                            {chip}
                          </button>
                        ))}
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>
          );
        })}

        <div className="flex flex-wrap items-center gap-2 pt-2">
          <span className="text-xs text-slate-400">Day Energy:</span>
          {ENERGY_OPTIONS.map((e) => (
            <button
              key={e.key}
              type="button"
              disabled={sent}
              onClick={() => setEnergy(energy === e.key ? '' : e.key)}
              className={`rounded-full border px-3 py-1 text-xs transition ${
                energy === e.key
                  ? 'border-[#a98ae8] bg-[#a98ae8]/20 text-white'
                  : 'border-[#25273a] text-slate-400 hover:text-white'
              }`}
            >
              {e.emoji} {e.label}
            </button>
          ))}
          {!sent && (
            <button
              type="button"
              disabled={pulseMutation.isPending || missingReasons.length > 0}
              onClick={() => pulseMutation.mutate()}
              className="ml-auto inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 px-4 py-2 text-xs font-semibold text-white disabled:opacity-45"
            >
              <Send className="w-3.5 h-3.5" />
              Send 10-Sec Pulse
            </button>
          )}
        </div>

        {sent && plan.ack_at && (
          <div className="rounded-lg bg-[#a98ae8]/10 border border-[#a98ae8]/30 p-2.5 text-xs text-[#e1d4fb]">
            Acknowledged by {plan.ack_by_name || 'your manager'}
            {plan.ack_comment ? `: “${plan.ack_comment}”` : '.'}
          </div>
        )}
      </div>
    </div>
  );
}

/* ─────────────────────────────────────────────────────────────────────────────
   2. Hierarchy-Scoped Team Submissions View (PM -> TLs, TL -> Employees, QC Lead -> QC)
   ───────────────────────────────────────────────────────────────────────────── */
function TeamSubmissionsView({
  date,
  onSelectDate,
  isPM,
}: {
  date: string;
  onSelectDate: (d: string) => void;
  isPM: boolean;
}) {
  const { data, isLoading } = useQuery({
    queryKey: ['hr', 'worklogs', 'team-submissions', date],
    queryFn: () => hrWorklogsAPI.getTeamSubmissions(date),
    staleTime: 15_000,
  });

  const plans = data?.plans || [];
  const notSubmitted = data?.not_submitted || [];
  const recentTeamDates = data?.recent_team_dates || [];

  return (
    <div className="space-y-4">
      {recentTeamDates.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-slate-500 font-medium">
            {isPM ? 'Recent Team Lead Dates:' : 'Recent Team Dates:'}
          </span>
          {recentTeamDates.slice(0, 7).map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => onSelectDate(d)}
              className={`rounded-full border px-3 py-1 text-[11px] font-medium transition ${
                date === d
                  ? 'border-[#a98ae8]/60 bg-[#a98ae8]/20 text-[#e1d4fb]'
                  : 'border-[#25273a] bg-[#141520] text-slate-400 hover:text-white'
              }`}
            >
              {d}
            </button>
          ))}
        </div>
      )}

      {isLoading ? (
        <div className="p-8 text-center text-xs text-slate-400">Loading team submissions...</div>
      ) : (
        <>
          {plans.length === 0 && (
            <div className="bg-[#141520] border border-[#25273a] rounded-xl p-10 text-center">
              <MessageSquare className="w-8 h-8 text-slate-600 mx-auto mb-2" />
              <div className="text-sm font-medium text-slate-300">No submissions yet for {date}</div>
              <p className="text-xs text-slate-500 mt-1">
                Submitted worklogs and EOD pulses from your reporting team will appear here.
              </p>
            </div>
          )}

          {plans.map((p) => (
            <TeamPlanCard key={p.id} plan={p} />
          ))}

          {notSubmitted.length > 0 && (
            <div className="rounded-xl border border-[#25273a] bg-[#141520] p-3.5 text-xs text-slate-400">
              <strong className="text-slate-200">Not submitted yet ({notSubmitted.length}):</strong>{' '}
              {notSubmitted.map((u) => `${u.name} (${formatRoleLabel(u.role)})`).join(', ')}
            </div>
          )}
        </>
      )}
    </div>
  );
}

function TeamPlanCard({ plan }: { plan: WorklogPlanRecord }) {
  const queryClient = useQueryClient();
  const [comment, setComment] = useState('');
  const work = plan.rows.filter((r) => !r.is_break);
  const doneCount = work.filter((r) => r.done).length;
  const openCount = plan.pulse_sent_at ? work.filter((r) => !r.done).length : 0;
  const energy = ENERGY_OPTIONS.find((e) => e.key === plan.energy);

  const ackMutation = useMutation({
    mutationFn: () => hrWorklogsAPI.acknowledgePlan(plan.id, comment.trim() || undefined),
    onSuccess: () => {
      setComment('');
      void queryClient.invalidateQueries({ queryKey: ['hr', 'worklogs'] });
    },
  });

  return (
    <div className="bg-[#141520] border border-[#25273a] rounded-xl overflow-hidden">
      <div className="px-5 py-3 border-b border-[#25273a] flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-sm font-semibold text-white">{plan.user_name || 'Team Member'}</span>
            {plan.user_role && (
              <span className="px-2 py-0.5 rounded bg-[#25273a] text-[10px] uppercase text-slate-300">
                {formatRoleLabel(plan.user_role)}
              </span>
            )}
          </div>
          <div className="text-[11px] text-slate-400">
            {plan.submitted_at
              ? `Submitted ${new Date(plan.submitted_at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`
              : 'Submitted'}{' '}
            · {work.length} task{work.length === 1 ? '' : 's'}
          </div>
        </div>
        {plan.pulse_sent_at ? (
          <span
            className={`inline-flex items-center gap-1.5 text-xs font-semibold ${
              openCount > 0 ? 'text-amber-300' : 'text-emerald-400'
            }`}
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            Pulse: {doneCount}/{work.length} done {energy ? `· ${energy.emoji} ${energy.label}` : ''}
          </span>
        ) : (
          <span className="text-xs text-slate-500">Pulse pending</span>
        )}
      </div>

      <div className="p-4 sm:p-5 space-y-3">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[34rem] text-xs">
            <thead>
              <tr className="text-left text-[10px] uppercase tracking-wider text-slate-500">
                <th className="pb-2 pr-3">Time</th>
                <th className="pb-2 pr-3">Project</th>
                <th className="pb-2 pr-3">Task</th>
                <th className="pb-2 pr-3">Deliverable</th>
                <th className="pb-2 pr-3">Priority</th>
                {plan.pulse_sent_at && <th className="pb-2">Result</th>}
              </tr>
            </thead>
            <tbody>
              {plan.rows.map((r, i) => {
                const prio = PRIORITIES.find((p) => p.key === r.priority);
                return (
                  <tr
                    key={r.id || i}
                    className={`border-t border-[#25273a] ${
                      r.is_break ? 'text-slate-500' : 'text-slate-200'
                    } ${plan.pulse_sent_at && !r.is_break && !r.done ? 'bg-amber-500/[0.06]' : ''}`}
                  >
                    <td className="whitespace-nowrap py-1.5 pr-3">
                      {fmt12(r.start_time)} – {fmt12(r.end_time)}
                    </td>
                    <td className="py-1.5 pr-3 text-slate-400">{r.is_break ? '' : r.project_name || 'General'}</td>
                    <td className="py-1.5 pr-3">
                      {r.task_name}
                      {r.carried_over && (
                        <span className="ml-2 rounded bg-[#a98ae8]/15 px-1.5 py-0.5 text-[10px] text-[#cbb5f5]">
                          carried
                        </span>
                      )}
                    </td>
                    <td className="py-1.5 pr-3 text-slate-400">{r.deliverable || '—'}</td>
                    <td className={`py-1.5 pr-3 font-semibold capitalize ${prio?.text || ''}`}>
                      {r.is_break ? '' : r.priority}
                    </td>
                    {plan.pulse_sent_at && (
                      <td className="py-1.5">
                        {r.is_break ? (
                          ''
                        ) : r.done ? (
                          <span className="text-emerald-400 font-medium">Done</span>
                        ) : (
                          <span className="text-amber-300">Open: {r.not_done_reason}</span>
                        )}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {plan.ack_at ? (
          <p className="rounded-lg bg-emerald-500/10 border border-emerald-500/25 px-3 py-2 text-xs text-emerald-300">
            Acknowledged by {plan.ack_by_name || 'Manager'}
            {plan.ack_comment ? `: “${plan.ack_comment}”` : '.'}
          </p>
        ) : (
          <div className="flex flex-wrap gap-2">
            <input
              type="text"
              maxLength={200}
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              placeholder="Manager comment (optional)"
              className="flex-1 min-w-[12rem] px-3 py-1.5 rounded-lg bg-[#101116] border border-[#25273a] text-xs text-white"
            />
            <button
              type="button"
              disabled={ackMutation.isPending}
              onClick={() => ackMutation.mutate()}
              className="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold disabled:opacity-50"
            >
              Acknowledge
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

/* ─────────────────────────────────────────────────────────────────────────────
   3. Structured Worklog History Table (Own + Reporting Hierarchy)
   ───────────────────────────────────────────────────────────────────────────── */
function WorklogHistoryTable({
  canViewTeam,
  isPM,
  onOpenDate,
}: {
  canViewTeam: boolean;
  isPM: boolean;
  onOpenDate: (d: string) => void;
}) {
  const [scope, setScope] = useState<'all' | 'mine' | 'team'>(canViewTeam ? 'all' : 'mine');
  const [memberId, setMemberId] = useState<string>('all');
  const [days, setDays] = useState<number>(30);
  const [search, setSearch] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const historyQ = useQuery({
    queryKey: ['hr', 'worklogs', 'history', scope, memberId, days],
    queryFn: () =>
      hrWorklogsAPI.getHistory({
        scope: canViewTeam ? scope : 'mine',
        member_id: canViewTeam && memberId !== 'all' ? memberId : undefined,
        days,
      }),
    staleTime: 15_000,
  });

  const members = historyQ.data?.members || [];
  const rawItems: WorklogHistoryItem[] = historyQ.data?.items || [];

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return rawItems;
    return rawItems.filter(
      (item) =>
        item.user_name.toLowerCase().includes(q) ||
        item.plan_date.includes(q) ||
        item.tasks_summary.toLowerCase().includes(q) ||
        formatRoleLabel(item.user_role).toLowerCase().includes(q)
    );
  }, [rawItems, search]);

  return (
    <div className="bg-[#141520] border border-[#25273a] rounded-xl overflow-hidden">
      {/* Header & Filters */}
      <div className="p-4 sm:p-5 border-b border-[#25273a] flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-white">Worklog History</h3>
          <p className="text-xs text-slate-400 mt-0.5">
            {canViewTeam
              ? isPM
                ? 'View your own previous worklogs and your reporting Team Leads.'
                : 'View your own previous worklogs and your reporting team.'
              : 'Your previous daily worklogs.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canViewTeam && (
            <div className="inline-flex rounded-lg border border-[#25273a] bg-[#101116] p-0.5 text-xs">
              {(
                [
                  ['all', 'All'],
                  ['mine', 'My Worklogs'],
                  ['team', isPM ? 'Team Leads' : 'My Team'],
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => {
                    setScope(k);
                    setMemberId('all');
                  }}
                  className={`px-3 py-1 rounded-md font-medium transition ${
                    scope === k
                      ? 'bg-[#a98ae8] text-[#101116]'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          )}

          {canViewTeam && members.length > 1 && (
            <select
              value={memberId}
              onChange={(e) => setMemberId(e.target.value)}
              className="px-3 py-1.5 rounded-lg bg-[#101116] border border-[#25273a] text-xs text-slate-200"
            >
              <option value="all">All Members</option>
              {members.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name} ({formatRoleLabel(m.role)})
                </option>
              ))}
            </select>
          )}

          <select
            value={days}
            onChange={(e) => setDays(Number(e.target.value))}
            className="px-3 py-1.5 rounded-lg bg-[#101116] border border-[#25273a] text-xs text-slate-200"
          >
            <option value={7}>Last 7 Days</option>
            <option value={30}>Last 30 Days</option>
            <option value={60}>Last 60 Days</option>
            <option value={90}>Last 90 Days</option>
          </select>

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search worklogs"
              className="pl-8 pr-3 py-1.5 rounded-lg bg-[#101116] border border-[#25273a] text-xs text-white placeholder:text-slate-600 focus:border-[#a98ae8] focus:outline-none w-44"
            />
          </div>
        </div>
      </div>

      {/* History Table */}
      <div className="overflow-x-auto">
        {historyQ.isLoading ? (
          <div className="p-8 text-center text-xs text-slate-400">Loading worklog history...</div>
        ) : filteredItems.length === 0 ? (
          <div className="p-10 text-center text-xs text-slate-500">
            No worklog records found for the selected filter.
          </div>
        ) : (
          <table className="w-full min-w-[46rem] text-xs">
            <thead>
              <tr className="border-b border-[#25273a] bg-[#101116]/60 text-left text-[10px] uppercase tracking-wider text-slate-500">
                <th className="py-3 px-4">Date</th>
                <th className="py-3 px-3">User</th>
                <th className="py-3 px-3">Role</th>
                <th className="py-3 px-3">Status</th>
                <th className="py-3 px-3">Planned / Tasks</th>
                <th className="py-3 px-3">Worklog Summary</th>
                <th className="py-3 px-3">EOD Pulse</th>
                <th className="py-3 px-4 text-right">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#25273a]">
              {filteredItems.map((item) => {
                const isExpanded = expandedId === item.id;
                const energyObj = ENERGY_OPTIONS.find((e) => e.key === item.energy);
                return (
                  <React.Fragment key={item.id}>
                    <tr className="hover:bg-white/[0.02] transition-colors">
                      <td className="py-3 px-4 whitespace-nowrap font-medium text-white">
                        {item.plan_date}
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap text-slate-200 font-medium">
                        {item.user_name}
                        {item.is_mine && (
                          <span className="ml-1.5 px-1.5 py-0.5 rounded bg-[#a98ae8]/15 text-[10px] text-[#cbb5f5]">
                            You
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        <span className="px-2 py-0.5 rounded bg-[#25273a] text-[10px] font-medium text-slate-300">
                          {formatRoleLabel(item.user_role)}
                        </span>
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                            item.pulse_sent_at
                              ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                              : item.status === 'submitted'
                              ? 'border-[#a98ae8]/40 bg-[#a98ae8]/15 text-[#cbb5f5]'
                              : 'border-slate-600 bg-slate-800/60 text-slate-300'
                          }`}
                        >
                          {item.pulse_sent_at
                            ? 'Completed'
                            : item.status === 'submitted'
                            ? 'Submitted'
                            : 'Draft'}
                        </span>
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap text-slate-300">
                        {fmtHrs(item.planned_minutes)} · {item.task_count} task{item.task_count === 1 ? '' : 's'}
                      </td>
                      <td className="py-3 px-3 max-w-xs truncate text-slate-300" title={item.tasks_summary}>
                        {item.tasks_summary}
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        {item.pulse_sent_at ? (
                          <span className="text-emerald-400">
                            {item.done_count}/{item.task_count} done{energyObj ? ` ${energyObj.emoji}` : ''}
                          </span>
                        ) : (
                          <span className="text-slate-500">—</span>
                        )}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap text-right">
                        <div className="inline-flex items-center gap-2">
                          {item.is_mine && (
                            <button
                              type="button"
                              onClick={() => onOpenDate(item.plan_date)}
                              className="text-[11px] text-[#cbb5f5] hover:underline"
                            >
                              Open
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setExpandedId(isExpanded ? null : item.id)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[#25273a] text-[11px] text-slate-300 hover:border-[#a98ae8] hover:text-white"
                          >
                            {isExpanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                            {isExpanded ? 'Hide' : 'View'}
                          </button>
                        </div>
                      </td>
                    </tr>

                    {isExpanded && (
                      <tr className="bg-[#101116]">
                        <td colSpan={8} className="p-4">
                          <div className="space-y-2">
                            <div className="overflow-x-auto">
                              <table className="w-full text-xs">
                                <thead>
                                  <tr className="text-left text-[10px] uppercase tracking-wider text-slate-500">
                                    <th className="pb-1.5 pr-3">Time</th>
                                    <th className="pb-1.5 pr-3">Project</th>
                                    <th className="pb-1.5 pr-3">Task</th>
                                    <th className="pb-1.5 pr-3">Deliverable</th>
                                    <th className="pb-1.5 pr-3">Priority</th>
                                    <th className="pb-1.5">Pulse Result</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-[#25273a]/60">
                                  {item.rows
                                    .filter((r) => !r.is_break)
                                    .map((r, idx) => (
                                      <tr key={r.id || idx} className="text-slate-300">
                                        <td className="py-1.5 pr-3 whitespace-nowrap text-slate-400">
                                          {fmt12(r.start_time)} – {fmt12(r.end_time)}
                                        </td>
                                        <td className="py-1.5 pr-3 text-slate-400">{r.project_name || 'General'}</td>
                                        <td className="py-1.5 pr-3 font-medium text-white">{r.task_name}</td>
                                        <td className="py-1.5 pr-3 text-slate-400">{r.deliverable || '—'}</td>
                                        <td className="py-1.5 pr-3 capitalize">{r.priority}</td>
                                        <td className="py-1.5">
                                          {!item.pulse_sent_at ? (
                                            <span className="text-slate-500">—</span>
                                          ) : r.done ? (
                                            <span className="text-emerald-400">Done</span>
                                          ) : (
                                            <span className="text-amber-300">
                                              Open{r.not_done_reason ? `: ${r.not_done_reason}` : ''}
                                            </span>
                                          )}
                                        </td>
                                      </tr>
                                    ))}
                                </tbody>
                              </table>
                            </div>
                            {item.ack_at && (
                              <div className="text-xs text-emerald-300 pt-1">
                                Acknowledged by {item.ack_by_name || 'Manager'}
                                {item.ack_comment ? `: “${item.ack_comment}”` : '.'}
                              </div>
                            )}
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
