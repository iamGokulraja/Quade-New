import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Calendar,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Clock,
  Copy,
  MessageSquare,
  Pencil,
  Plus,
  Save,
  Send,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import DashboardLayout from '../../layouts/DashboardLayout';
import {
  hrWorklogsAPI,
  projectAPI,
  tokenManager,
  type PmWorklogEntryRecord,
  type ProjectRecord,
  type WorklogPlanRecord,
  type WorklogSlotRow,
} from '../../lib/api';

const PRIORITIES: Array<{ key: WorklogSlotRow['priority']; label: string; border: string; bar: string; text: string }> = [
  { key: 'urgent', label: 'Urgent', border: 'border-l-red-500', bar: 'bg-red-500', text: 'text-red-400' },
  { key: 'high', label: 'High', border: 'border-l-orange-400', bar: 'bg-orange-400', text: 'text-orange-300' },
  { key: 'normal', label: 'Normal', border: 'border-l-blue-500', bar: 'bg-blue-500', text: 'text-blue-300' },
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

const PM_STATUSES = [
  { key: 'planned', label: 'Planned', cls: 'border-slate-600 bg-slate-700/40 text-slate-300' },
  { key: 'in_progress', label: 'In progress', cls: 'border-blue-500/30 bg-blue-500/10 text-blue-200' },
  { key: 'completed', label: 'Completed', cls: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200' },
  { key: 'blocked', label: 'Blocked', cls: 'border-rose-500/30 bg-rose-500/10 text-rose-200' },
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

function mondayOf(iso: string): string {
  const d = new Date(`${iso}T12:00:00`);
  return shiftDate(iso, -((d.getDay() + 6) % 7));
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

function normalizeRoleKey(raw?: string | null): string {
  const k = (raw || '').trim().toLowerCase();
  if (k === 'pm') return 'project_manager';
  if (k === 'qc_reviewer') return 'qc';
  return k || 'engineer';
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

export default function DailyWorklogPage() {
  const role = normalizeRoleKey(tokenManager.getUserRole());
  const today = istDate();
  const tomorrow = istDate(1);

  const isExcludedRole = role === 'admin' || role === 'hr' || role === 'client' || role === 'qc';
  const isPM = role === 'project_manager' || role === 'product_engineer';
  const isTeamLead = role === 'team_lead';
  const isManager = isPM || isTeamLead;

  const [tab, setTab] = useState<'mine' | 'team'>(isPM ? 'team' : 'mine');
  const [selectedDate, setSelectedDate] = useState(today);

  const { data: projectsRes } = useQuery({
    queryKey: ['worklog-projects'],
    queryFn: () => projectAPI.list({ page_size: 100 }),
    enabled: !isExcludedRole,
    staleTime: 60_000,
  });
  const projects: ProjectRecord[] = projectsRes?.items || [];

  if (isExcludedRole) {
    return (
      <DashboardLayout title="Daily Worklog">
        <div className="bg-[#111C32] border border-slate-700/70 rounded-2xl p-8 text-center max-w-lg mx-auto mt-10">
          <ClipboardList className="w-10 h-10 text-slate-500 mx-auto mb-3" />
          <h2 className="text-base font-bold text-white">Daily Worklog Not Applicable</h2>
          <p className="text-xs text-slate-400 mt-2">
            Daily Worklogs follow the engineering reporting hierarchy and are available only for Employees, Team Leads, and Project Managers / Product Engineers.
          </p>
        </div>
      </DashboardLayout>
    );
  }

  const teamTabLabel = isPM
    ? 'Team Lead Worklogs & Pulses'
    : "My Team's Worklogs & Pulses";

  return (
    <DashboardLayout title="Daily Worklog">
      <div className="space-y-5">
        {/* Prominent Top Date Bar (for Employees, Team Leads, and Project Managers) */}
        <div className="bg-[#111C32] border border-slate-700/70 rounded-2xl px-5 py-4 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-blue-600/20 border border-blue-500/40 flex items-center justify-center text-blue-300 shrink-0">
              <Calendar className="w-5 h-5" />
            </div>
            <div>
              <div className="text-base font-bold text-white tracking-tight">
                {formatLongDate(selectedDate)}
              </div>
              <div className="flex flex-wrap items-center gap-2 mt-0.5 text-xs text-slate-400">
                <span className="inline-flex items-center gap-1 text-blue-300 font-medium">
                  <Clock className="w-3.5 h-3.5" />
                  Daily Morning Submission: 9:00 AM IST
                </span>
                <span>·</span>
                <span>
                  {isPM
                    ? 'Review your reporting Team Leads or log your PM work'
                    : isTeamLead
                    ? 'Submit to your Project Manager & review your reporting Employees'
                    : 'Submit your daily plan to your Team Lead'}
                </span>
              </div>
            </div>
          </div>

          {/* Date Picker + Previous / Today / Tomorrow Controls */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setSelectedDate((d) => shiftDate(d, -1))}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#0B1120] border border-slate-700 text-xs text-slate-200 hover:border-blue-500"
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
              className="px-3 py-1.5 rounded-lg bg-[#0B1120] border border-slate-700 text-xs font-medium text-white focus:border-blue-500 focus:outline-none"
            />
            <button
              type="button"
              disabled={selectedDate >= tomorrow}
              onClick={() => setSelectedDate((d) => (d < tomorrow ? shiftDate(d, 1) : d))}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#0B1120] border border-slate-700 text-xs text-slate-200 hover:border-blue-500 disabled:opacity-40"
              title="Next day"
            >
              Next
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setSelectedDate(today)}
              className={`rounded-full border px-3.5 py-1 text-xs font-semibold transition ${
                selectedDate === today
                  ? 'border-blue-500/60 bg-blue-500/20 text-blue-200'
                  : 'border-slate-700 text-slate-400 hover:text-white'
              }`}
            >
              Today
            </button>
            <button
              type="button"
              onClick={() => setSelectedDate(tomorrow)}
              className={`rounded-full border px-3.5 py-1 text-xs font-semibold transition ${
                selectedDate === tomorrow
                  ? 'border-blue-500/60 bg-blue-500/20 text-blue-200'
                  : 'border-slate-700 text-slate-400 hover:text-white'
              }`}
            >
              Tomorrow
            </button>
          </div>
        </div>

        {/* Role-Aware Tab Bar (Team Lead & PM only) */}
        {isManager && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setTab('mine')}
              className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition ${
                tab === 'mine'
                  ? 'bg-blue-600 text-white shadow-sm shadow-blue-600/30'
                  : 'bg-[#17243D] text-slate-300 hover:bg-slate-700'
              }`}
            >
              <ClipboardList className="w-4 h-4" />
              My Worklog
            </button>
            <button
              type="button"
              onClick={() => setTab('team')}
              className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition ${
                tab === 'team'
                  ? 'bg-blue-600 text-white shadow-sm shadow-blue-600/30'
                  : 'bg-[#17243D] text-slate-300 hover:bg-slate-700'
              }`}
            >
              <Users className="w-4 h-4" />
              {teamTabLabel}
            </button>
          </div>
        )}

        {/* Main View */}
        {tab === 'team' && isManager ? (
          <TeamSubmissionsView
            date={selectedDate}
            onSelectDate={setSelectedDate}
            isPM={isPM}
          />
        ) : isPM ? (
          <ProjectManagerWorklogView
            projects={projects}
            selectedDate={selectedDate}
            setSelectedDate={setSelectedDate}
          />
        ) : (
          <EmployeeWorklogView
            role={role}
            projects={projects}
            selectedDate={selectedDate}
            setSelectedDate={setSelectedDate}
          />
        )}
      </div>
    </DashboardLayout>
  );
}

/* ─────────────────────────────────────────────────────────────────────────────
   1. Employee & Team Lead View: 8:30–5:30 WorklogSheet + 10-Second Pulse
   ───────────────────────────────────────────────────────────────────────────── */
function EmployeeWorklogView({
  role,
  projects,
  selectedDate,
  setSelectedDate,
}: {
  role: string;
  projects: ProjectRecord[];
  selectedDate: string;
  setSelectedDate: (d: string) => void;
}) {
  const queryClient = useQueryClient();
  const today = istDate();
  const [rows, setRows] = useState<WorklogSlotRow[]>([]);
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const planQ = useQuery({
    queryKey: ['hr', 'worklogs', 'plan', selectedDate],
    queryFn: () => hrWorklogsAPI.getPlan(selectedDate),
    staleTime: 10_000,
  });

  const plan = planQ.data?.plan || null;
  const previousPlan = planQ.data?.previous_plan || null;
  const carryForward = planQ.data?.carry_forward || [];
  const recentDates = planQ.data?.recent_dates || [];
  const reportingManager = planQ.data?.reporting_manager || null;
  const isPastDate = selectedDate < today;
  const locked = Boolean(plan?.pulse_sent_at) || isPastDate;
  const bossTitle = role === 'team_lead' ? 'Project Manager / Product Engineer' : 'Team Lead';
  const boss = reportingManager?.name ? `${bossTitle} (${reportingManager.name})` : bossTitle;

  useEffect(() => {
    if (planQ.isLoading) return;
    if (plan && plan.rows.length > 0) {
      setRows(plan.rows);
    } else {
      setRows(buildDefaultDay(carryForward));
    }
  }, [planQ.data?.plan_date, plan?.id, plan?.updated_at, planQ.isLoading]);

  const saveMutation = useMutation({
    mutationFn: (submit: boolean) =>
      hrWorklogsAPI.savePlan({ plan_date: selectedDate, rows, submit }),
    onSuccess: (_res, submit) => {
      setBanner({
        type: 'ok',
        text: submit
          ? `Plan sent to your ${boss}! Your Morning Plan gatekeeper is unlocked.`
          : 'Draft saved.',
      });
      void queryClient.invalidateQueries({ queryKey: ['hr', 'worklogs'] });
    },
    onError: (err: Error) => {
      setBanner({ type: 'err', text: err.message || 'Could not save plan.' });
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
      setBanner({ type: 'err', text: 'There is no earlier worklog to copy yet.' });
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

  // Timeline summary calculations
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
      {/* Previous Worklogs Quick Jump Bar */}
      {recentDates.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-slate-500 font-medium">My Previous Worklogs:</span>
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
                  ? 'border-blue-500/60 bg-blue-500/20 text-blue-200'
                  : 'border-slate-700 bg-[#0D172A] text-slate-400 hover:text-white'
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
              : 'bg-red-500/10 border-red-500/30 text-red-300'
          }`}
        >
          {banner.text}
        </div>
      )}

      {/* Plan Sheet Card (1:1 Navy Blue QUADE CONNECT Layout) */}
      <div className="bg-[#111C32] border border-slate-700/70 rounded-2xl overflow-hidden shadow-xl">
        <div className="px-5 py-4 border-b border-slate-700/70 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-bold text-white tracking-tight">
              {selectedDate === today
                ? "Today's plan"
                : selectedDate > today
                ? "Tomorrow's plan"
                : `Worklog for ${selectedDate}`}{' '}
              · 8:30 AM – 5:30 PM
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              {isPastDate
                ? 'Viewing previous worklog history (read-only).'
                : locked
                ? 'Your pulse is sent, so this day is closed.'
                : `Submit by 9:00 AM IST. “Save & Submit Plan” sends it to your ${boss}.`}
            </p>
          </div>
          <span
            className={`px-3 py-1 rounded-full border text-xs font-medium ${
              locked
                ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                : plan?.status === 'submitted'
                ? 'border-blue-500/40 bg-blue-500/15 text-blue-300'
                : 'border-slate-600/80 bg-slate-800/70 text-slate-300'
            }`}
          >
            {locked ? 'Day closed' : plan?.status === 'submitted' ? 'Plan sent' : plan ? 'Draft' : 'Not Sent'}
          </span>
        </div>

        <div className="p-4 sm:p-5 space-y-4">
          {carriedCount > 0 && !plan && (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
              {carriedCount} unfinished task{carriedCount > 1 ? 's' : ''} from your last pulse{' '}
              {carriedCount > 1 ? 'are' : 'is'} already at the top of the sheet.
            </div>
          )}

          {/* Day Summary + 8:30–5:30 Visual Timeline */}
          <div className="rounded-xl border border-slate-700/70 bg-[#0D172A] p-4">
            <div className="grid grid-cols-3 gap-3 text-center">
              <div>
                <p className="text-xl font-bold text-white">{fmtHrs(summary.workMin)}</p>
                <p className="text-[11px] uppercase tracking-wider text-slate-500 mt-0.5">Planned work</p>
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
            <div className="relative mt-3.5 h-3 overflow-hidden rounded-full bg-slate-800">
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
                    className={`absolute top-0 h-full ${r.is_break ? 'bg-slate-600' : prio?.bar || 'bg-blue-500'}`}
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
            <span>Time slot</span>
            <span>Project</span>
            <span>Task</span>
            <span>Target / output</span>
            <span>Priority</span>
            <span>Notes</span>
            <span />
          </div>

          {/* Rows */}
          <div className="space-y-2.5">
            {rows.map((r, idx) => {
              const prio = PRIORITIES.find((p) => p.key === r.priority) || PRIORITIES[2];
              return (
                <div
                  key={r.id || idx}
                  className={`grid grid-cols-2 lg:grid-cols-[16.5rem_11rem_1fr_1fr_7rem_1fr_2rem] items-center gap-2 rounded-xl border border-l-4 p-2.5 ${
                    r.is_break
                      ? 'border-slate-800 border-l-slate-600 bg-slate-800/30'
                      : `border-slate-700/70 bg-[#0D172A] ${prio.border}`
                  } ${r.carried_over ? 'ring-1 ring-amber-500/40' : ''}`}
                >
                  <div className="col-span-2 lg:col-span-1 flex items-center gap-1.5">
                    <input
                      type="time"
                      step="900"
                      value={r.start_time}
                      disabled={locked}
                      onChange={(e) => updateRow(idx, { start_time: e.target.value })}
                      className="min-w-0 flex-1 px-2 py-1.5 rounded-lg bg-[#0B1120] border border-slate-700/80 text-sm text-slate-100 focus:border-blue-500 focus:outline-none"
                    />
                    <span className="text-slate-500">–</span>
                    <input
                      type="time"
                      step="900"
                      value={r.end_time}
                      disabled={locked}
                      onChange={(e) => updateRow(idx, { end_time: e.target.value })}
                      className="min-w-0 flex-1 px-2 py-1.5 rounded-lg bg-[#0B1120] border border-slate-700/80 text-sm text-slate-100 focus:border-blue-500 focus:outline-none"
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
                        className="px-2.5 py-1.5 rounded-lg bg-[#0B1120] border border-slate-700/80 text-sm text-slate-100 focus:border-blue-500 focus:outline-none"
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
                        placeholder="Task name"
                        value={r.task_name}
                        disabled={locked}
                        onChange={(e) => updateRow(idx, { task_name: e.target.value })}
                        className="col-span-2 lg:col-span-1 px-2.5 py-1.5 rounded-lg bg-[#0B1120] border border-slate-700/80 text-sm text-slate-100 placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
                      />
                      <input
                        type="text"
                        placeholder="Expected output"
                        value={r.deliverable || ''}
                        disabled={locked}
                        onChange={(e) => updateRow(idx, { deliverable: e.target.value })}
                        className="col-span-2 lg:col-span-1 px-2.5 py-1.5 rounded-lg bg-[#0B1120] border border-slate-700/80 text-sm text-slate-100 placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
                      />
                      <select
                        value={r.priority}
                        disabled={locked}
                        onChange={(e) =>
                          updateRow(idx, { priority: e.target.value as WorklogSlotRow['priority'] })
                        }
                        className="px-2.5 py-1.5 rounded-lg bg-[#0B1120] border border-slate-700/80 text-sm text-slate-100 focus:border-blue-500 focus:outline-none"
                      >
                        {PRIORITIES.map((p) => (
                          <option key={p.key} value={p.key}>
                            {p.label}
                          </option>
                        ))}
                      </select>
                      <input
                        type="text"
                        placeholder="Notes (optional)"
                        value={r.notes || ''}
                        disabled={locked}
                        onChange={(e) => updateRow(idx, { notes: e.target.value })}
                        className="px-2.5 py-1.5 rounded-lg bg-[#0B1120] border border-slate-700/80 text-sm text-slate-100 placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
                      />
                    </>
                  )}
                  {!locked && (
                    <button
                      type="button"
                      onClick={() => setRows((prev) => prev.filter((_, i) => i !== idx))}
                      className="justify-self-end p-1.5 rounded-lg text-slate-500 hover:bg-red-500/10 hover:text-red-400"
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
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-600 text-sm text-slate-200 hover:bg-slate-800"
              >
                <Plus className="w-3.5 h-3.5" /> Add row
              </button>
              <button
                type="button"
                onClick={() => addRow(true)}
                className="px-3 py-1.5 rounded-lg text-sm text-slate-400 hover:text-white"
              >
                + Break
              </button>
              <button
                type="button"
                onClick={copyYesterday}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-600 text-sm text-slate-200 hover:bg-slate-800"
              >
                <Copy className="w-3.5 h-3.5" /> Copy yesterday
              </button>
              <div className="ml-auto flex gap-2">
                <button
                  type="button"
                  disabled={saveMutation.isPending}
                  onClick={() => saveMutation.mutate(false)}
                  className="px-4 py-2 rounded-lg border border-slate-600 text-sm font-medium text-slate-200 hover:bg-slate-800 disabled:opacity-50"
                >
                  Save draft
                </button>
                <button
                  type="button"
                  disabled={saveMutation.isPending}
                  onClick={() => saveMutation.mutate(true)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-sm font-semibold disabled:opacity-50"
                >
                  <Send className="w-3.5 h-3.5" />
                  {plan?.status === 'submitted' ? 'Update plan' : 'Save & Submit Plan'}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* 10-Second Pulse Panel (shown for Today once plan is submitted) */}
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
        `Pulse sent: ${res.done} done${res.unfinished ? `, ${res.unfinished} carried to tomorrow` : ''}.`
      );
      void queryClient.invalidateQueries({ queryKey: ['hr', 'worklogs'] });
    },
    onError: (err: Error) => {
      setPulseErr(err.message || 'Could not send 10-second pulse.');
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
              : `Tick what you finished. Unfinished tasks automatically carry forward to tomorrow.`}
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
          <div className="p-2.5 rounded-lg bg-red-500/10 border border-red-500/30 text-xs text-red-300">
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
                ok ? 'border-emerald-500/30 bg-emerald-500/[0.06]' : 'border-[#25273a] bg-[#0d0e17]'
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
                        placeholder="Why unfinished? Tap a reason chip or type..."
                        className="w-full rounded-lg border border-amber-500/30 bg-[#141520] px-3 py-1.5 text-xs text-white placeholder:text-slate-500"
                      />
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {REASON_CHIPS.map((chip) => (
                          <button
                            key={chip}
                            type="button"
                            onClick={() => setReasonMap((prev) => ({ ...prev, [rid]: chip }))}
                            className="rounded-full border border-slate-700 px-2.5 py-0.5 text-[10px] text-slate-300 hover:border-amber-400 hover:text-amber-200"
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

        {/* Day Energy + Send */}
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
          <div className="rounded-lg bg-blue-500/10 border border-blue-500/25 p-2.5 text-xs text-blue-200">
            Acknowledged by {plan.ack_by_name || 'your manager'}
            {plan.ack_comment ? `: “${plan.ack_comment}”` : '.'}
          </div>
        )}
      </div>
    </div>
  );
}

/* ─────────────────────────────────────────────────────────────────────────────
   2. Project Manager View: Daily / Weekly Actual Project Work & Blockers
   ───────────────────────────────────────────────────────────────────────────── */
function ProjectManagerWorklogView({
  projects,
  selectedDate,
  setSelectedDate,
}: {
  projects: ProjectRecord[];
  selectedDate: string;
  setSelectedDate: (d: string) => void;
}) {
  const queryClient = useQueryClient();
  const [view, setView] = useState<'day' | 'week'>('day');
  const [projectFilter, setProjectFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [form, setForm] = useState({
    work_date: istDate(),
    project_id: '',
    activity: '',
    description: '',
    estimated_hours: '2',
    actual_hours: '0',
    status: 'planned',
    blockers: '',
  });

  const rangeStart = view === 'week' ? mondayOf(selectedDate) : selectedDate;
  const rangeEnd = view === 'week' ? shiftDate(rangeStart, 6) : selectedDate;

  const entriesQ = useQuery({
    queryKey: ['hr', 'worklogs', 'pm-entries', rangeStart, rangeEnd, projectFilter, statusFilter],
    queryFn: () =>
      hrWorklogsAPI.listPmEntries({
        start_date: rangeStart,
        end_date: rangeEnd,
        project_id: projectFilter,
        status_filter: statusFilter,
      }),
    staleTime: 15_000,
  });

  const saveMutation = useMutation({
    mutationFn: () => {
      const proj = projects.find((p) => p.id === form.project_id);
      const payload = {
        work_date: form.work_date,
        project_id: form.project_id || null,
        project_name: proj?.name || null,
        activity: form.activity.trim(),
        description: form.description.trim(),
        estimated_hours: Number(form.estimated_hours),
        actual_hours: Number(form.actual_hours || 0),
        status: form.status,
        blockers: form.blockers.trim() || null,
      };
      return editingId
        ? hrWorklogsAPI.updatePmEntry(editingId, payload)
        : hrWorklogsAPI.createPmEntry(payload);
    },
    onSuccess: () => {
      setFormOpen(false);
      setEditingId(null);
      setMsg({ type: 'ok', text: editingId ? 'PM worklog updated.' : 'PM worklog saved.' });
      void queryClient.invalidateQueries({ queryKey: ['hr', 'worklogs', 'pm-entries'] });
    },
    onError: (err: Error) => {
      setMsg({ type: 'err', text: err.message || 'Could not save entry.' });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => hrWorklogsAPI.deletePmEntry(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['hr', 'worklogs', 'pm-entries'] });
    },
  });

  const startNew = () => {
    setEditingId(null);
    setForm({
      work_date: selectedDate,
      project_id: projects[0]?.id || '',
      activity: '',
      description: '',
      estimated_hours: '2',
      actual_hours: '0',
      status: 'in_progress',
      blockers: '',
    });
    setFormOpen(true);
  };

  const startEdit = (e: PmWorklogEntryRecord) => {
    setEditingId(e.id);
    setForm({
      work_date: e.work_date,
      project_id: e.project_id || '',
      activity: e.activity,
      description: e.description,
      estimated_hours: String(e.estimated_hours),
      actual_hours: String(e.actual_hours),
      status: e.status,
      blockers: e.blockers || '',
    });
    setFormOpen(true);
  };

  const items = entriesQ.data?.items || [];

  return (
    <div className="space-y-4">
      {msg && (
        <div
          className={`p-3 rounded-lg text-xs border ${
            msg.type === 'ok'
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
              : 'bg-red-500/10 border-red-500/30 text-red-300'
          }`}
        >
          {msg.text}
        </div>
      )}

      {/* Filter & Totals Bar */}
      <div className="bg-[#141520] border border-[#25273a] rounded-xl p-4 flex flex-wrap items-center gap-3">
        <div className="inline-flex rounded-lg border border-[#25273a] bg-[#0d0e17] p-0.5 text-xs">
          {(['day', 'week'] as const).map((v) => (
            <button
              key={v}
              type="button"
              onClick={() => setView(v)}
              className={`px-3 py-1.5 rounded-md font-medium ${
                view === v ? 'bg-[#a98ae8] text-[#0d0e17]' : 'text-slate-400 hover:text-white'
              }`}
            >
              {v === 'day' ? 'Daily' : 'Weekly'}
            </button>
          ))}
        </div>
        <input
          type="date"
          value={selectedDate}
          onChange={(e) => setSelectedDate(e.target.value || istDate())}
          className="px-3 py-1.5 rounded-lg bg-[#0d0e17] border border-[#25273a] text-xs text-white"
        />
        <select
          value={projectFilter}
          onChange={(e) => setProjectFilter(e.target.value)}
          className="px-3 py-1.5 rounded-lg bg-[#0d0e17] border border-[#25273a] text-xs text-slate-200"
        >
          <option value="all">All Projects</option>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="px-3 py-1.5 rounded-lg bg-[#0d0e17] border border-[#25273a] text-xs text-slate-200"
        >
          <option value="all">All Statuses</option>
          {PM_STATUSES.map((s) => (
            <option key={s.key} value={s.key}>
              {s.label}
            </option>
          ))}
        </select>
        <div className="ml-auto flex items-center gap-4 text-xs">
          <span className="text-slate-400">
            Est: <strong className="text-white">{(entriesQ.data?.total_estimated_hours || 0).toFixed(1)}h</strong>
          </span>
          <span className="text-slate-400">
            Actual: <strong className="text-emerald-400">{(entriesQ.data?.total_actual_hours || 0).toFixed(1)}h</strong>
          </span>
          <button
            type="button"
            onClick={startNew}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#a98ae8] hover:bg-[#9775df] text-[#0d0e17] font-semibold"
          >
            <Plus className="w-3.5 h-3.5" /> Log Entry
          </button>
        </div>
      </div>

      {/* Add / Edit Entry Form */}
      {formOpen && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            saveMutation.mutate();
          }}
          className="bg-[#141520] border border-[#a98ae8]/40 rounded-xl p-5 space-y-3 text-xs"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-white">
              {editingId ? 'Edit PM Worklog Entry' : 'New PM Worklog Entry'}
            </h3>
            <button type="button" onClick={() => setFormOpen(false)} className="text-slate-400 hover:text-white">
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-slate-400 mb-1">Work Date</label>
              <input
                type="date"
                required
                value={form.work_date}
                onChange={(e) => setForm({ ...form, work_date: e.target.value })}
                className="w-full px-3 py-2 rounded-lg bg-[#0d0e17] border border-[#25273a] text-white"
              />
            </div>
            <div>
              <label className="block text-slate-400 mb-1">Project</label>
              <select
                value={form.project_id}
                onChange={(e) => setForm({ ...form, project_id: e.target.value })}
                className="w-full px-3 py-2 rounded-lg bg-[#0d0e17] border border-[#25273a] text-slate-200"
              >
                <option value="">General / Portfolio</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-slate-400 mb-1">Status</label>
              <select
                value={form.status}
                onChange={(e) => setForm({ ...form, status: e.target.value })}
                className="w-full px-3 py-2 rounded-lg bg-[#0d0e17] border border-[#25273a] text-slate-200"
              >
                {PM_STATUSES.map((s) => (
                  <option key={s.key} value={s.key}>
                    {s.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-slate-400 mb-1">Activity *</label>
              <input
                type="text"
                required
                value={form.activity}
                onChange={(e) => setForm({ ...form, activity: e.target.value })}
                placeholder="e.g., Client submittal coordination & TL milestone review"
                className="w-full px-3 py-2 rounded-lg bg-[#0d0e17] border border-[#25273a] text-white"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-slate-400 mb-1">Est. Hours *</label>
                <input
                  type="number"
                  step="0.5"
                  min="0.5"
                  max="24"
                  required
                  value={form.estimated_hours}
                  onChange={(e) => setForm({ ...form, estimated_hours: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg bg-[#0d0e17] border border-[#25273a] text-white"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1">Actual Hours</label>
                <input
                  type="number"
                  step="0.5"
                  min="0"
                  max="24"
                  value={form.actual_hours}
                  onChange={(e) => setForm({ ...form, actual_hours: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg bg-[#0d0e17] border border-[#25273a] text-white"
                />
              </div>
            </div>
          </div>
          <div>
            <label className="block text-slate-400 mb-1">Work Description *</label>
            <textarea
              rows={2}
              required
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              className="w-full px-3 py-2 rounded-lg bg-[#0d0e17] border border-[#25273a] text-white"
            />
          </div>
          <div>
            <label className="block text-slate-400 mb-1">Blockers (Optional)</label>
            <input
              type="text"
              value={form.blockers}
              onChange={(e) => setForm({ ...form, blockers: e.target.value })}
              placeholder="Any client approvals, RFI delays, or resource constraints..."
              className="w-full px-3 py-2 rounded-lg bg-[#0d0e17] border border-[#25273a] text-white"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setFormOpen(false)}
              className="px-4 py-2 rounded-lg border border-[#25273a] text-slate-300"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saveMutation.isPending}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#a98ae8] text-[#0d0e17] font-semibold"
            >
              <Save className="w-3.5 h-3.5" /> Save Entry
            </button>
          </div>
        </form>
      )}

      {/* Entries List */}
      <div className="space-y-3">
        {items.length === 0 ? (
          <div className="bg-[#141520] border border-[#25273a] rounded-xl p-10 text-center text-xs text-slate-400">
            No PM worklog entries recorded for this period yet. Click &ldquo;Log Entry&rdquo; to add one.
          </div>
        ) : (
          items.map((e) => {
            const st = PM_STATUSES.find((s) => s.key === e.status) || PM_STATUSES[0];
            return (
              <div
                key={e.id}
                className="bg-[#141520] border border-[#25273a] rounded-xl p-4 flex flex-col sm:flex-row sm:items-start justify-between gap-3"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-mono text-slate-400">{e.work_date}</span>
                    {e.project_name && (
                      <span className="px-2 py-0.5 rounded bg-[#a98ae8]/15 text-[#d1beff] text-[11px] font-medium">
                        {e.project_name}
                      </span>
                    )}
                    <span className={`px-2 py-0.5 rounded border text-[10px] font-semibold ${st.cls}`}>
                      {st.label}
                    </span>
                  </div>
                  <div className="text-sm font-semibold text-white">{e.activity}</div>
                  <p className="text-xs text-slate-300">{e.description}</p>
                  {e.blockers && (
                    <p className="text-xs text-rose-300">Blocker: {e.blockers}</p>
                  )}
                </div>
                <div className="flex items-center gap-3 shrink-0 text-xs">
                  <div className="text-right">
                    <div className="text-slate-400">Est {e.estimated_hours.toFixed(1)}h</div>
                    <div className="text-emerald-400 font-semibold">Act {e.actual_hours.toFixed(1)}h</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => startEdit(e)}
                    className="p-1.5 rounded-lg border border-[#25273a] text-slate-300 hover:text-white"
                    title="Edit"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => deleteMutation.mutate(e.id)}
                    className="p-1.5 rounded-lg border border-[#25273a] text-slate-400 hover:text-red-400"
                    title="Delete"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

/* ─────────────────────────────────────────────────────────────────────────────
   3. Team Submissions & Acknowledge View (Admin, HR, Project Manager, Team Lead)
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
  const pmEntries = data?.pm_entries || [];
  const notSubmitted = data?.not_submitted || [];
  const recentTeamDates = data?.recent_team_dates || [];

  return (
    <div className="space-y-4">
      {recentTeamDates.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-slate-500 font-medium">
            {isPM ? 'Previous Team Lead Worklog Dates:' : 'Previous Team Worklog Dates:'}
          </span>
          {recentTeamDates.slice(0, 7).map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => onSelectDate(d)}
              className={`rounded-full border px-3 py-1 text-[11px] font-medium transition ${
                date === d
                  ? 'border-blue-500/60 bg-blue-500/20 text-blue-200'
                  : 'border-slate-700 bg-[#0D172A] text-slate-400 hover:text-white'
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
          {plans.length === 0 && pmEntries.length === 0 && (
            <div className="bg-[#141520] border border-[#25273a] rounded-xl p-10 text-center">
              <MessageSquare className="w-8 h-8 text-slate-600 mx-auto mb-2" />
              <div className="text-sm font-medium text-slate-300">Nothing submitted yet for {date}</div>
              <p className="text-xs text-slate-500 mt-1">
                Morning plans, 10-second pulses, and PM worklog entries appear here as soon as team members submit them.
              </p>
            </div>
          )}

          {plans.map((p) => (
            <TeamPlanCard key={p.id} plan={p} />
          ))}

          {pmEntries.length > 0 && (
            <div className="bg-[#141520] border border-[#25273a] rounded-xl overflow-hidden">
              <div className="px-4 py-3 border-b border-[#25273a] text-sm font-semibold text-white">
                Project Manager Actual Work Entries ({pmEntries.length})
              </div>
              <div className="divide-y divide-[#25273a]">
                {pmEntries.map((e) => (
                  <div key={e.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                    <div>
                      <div className="font-semibold text-white">
                        {e.user_name} · <span className="text-[#cbb5f5]">{e.project_name || 'General'}</span>
                      </div>
                      <div className="text-slate-200 mt-0.5">{e.activity}</div>
                      <div className="text-slate-400 mt-0.5">{e.description}</div>
                      {e.blockers && <div className="text-rose-300 mt-0.5">Blocker: {e.blockers}</div>}
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-slate-400">Est {e.estimated_hours.toFixed(1)}h</div>
                      <div className="text-emerald-400 font-semibold">Act {e.actual_hours.toFixed(1)}h</div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {notSubmitted.length > 0 && (
            <div className="rounded-xl border border-[#25273a] bg-[#141520] p-3.5 text-xs text-slate-400">
              <strong className="text-slate-200">Not submitted yet ({notSubmitted.length}):</strong>{' '}
              {notSubmitted.map((u) => `${u.name} (${u.role})`).join(', ')}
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
      void queryClient.invalidateQueries({ queryKey: ['hr', 'worklogs', 'team-submissions'] });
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
                {plan.user_role.replace('_', ' ')}
              </span>
            )}
          </div>
          <div className="text-[11px] text-slate-400">
            {plan.submitted_at
              ? `Plan sent ${new Date(plan.submitted_at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`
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
          <span className="text-xs text-slate-500">Pulse not sent yet</span>
        )}
      </div>

      <div className="p-4 sm:p-5 space-y-3">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[34rem] text-xs">
            <thead>
              <tr className="text-left text-[10px] uppercase tracking-wider text-slate-500">
                <th className="pb-2 pr-3">Time</th>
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
                    <td className="py-1.5 pr-3">
                      {r.task_name}
                      {r.carried_over && (
                        <span className="ml-2 rounded bg-blue-500/15 px-1.5 py-0.5 text-[10px] text-blue-300">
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
              placeholder="One-line manager comment (optional)"
              className="flex-1 min-w-[12rem] px-3 py-1.5 rounded-lg bg-[#0d0e17] border border-[#25273a] text-xs text-white"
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
