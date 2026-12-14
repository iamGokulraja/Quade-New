import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Calendar, dateFnsLocalizer, View } from 'react-big-calendar';
import { format, getDay, parse, startOfWeek } from 'date-fns';
import { enUS } from 'date-fns/locale';
import 'react-big-calendar/lib/css/react-big-calendar.css';
import { CalendarDays, Plus, Sparkles, X } from 'lucide-react';
import DashboardLayout from '../../layouts/DashboardLayout';
import { calendarAPI, CalendarEventItem, tokenManager } from '../../lib/api';

const locales = { 'en-US': enUS };
const localizer = dateFnsLocalizer({
  format,
  parse,
  startOfWeek: () => startOfWeek(new Date(), { weekStartsOn: 1 }),
  getDay,
  locales,
});

interface BigCalendarEvent {
  id: string;
  title: string;
  start: Date;
  end: Date;
  allDay: boolean;
  type: CalendarEventItem['type'];
  color: string;
  link: string | null;
}

function parseIsoDateLocal(iso: string, endInclusive = false): Date {
  const [y, m, d] = iso.split('-').map(Number);
  if (!y || !m || !d) return new Date(iso);
  // react-big-calendar treats all-day `end` as exclusive for multi-day spans
  return endInclusive ? new Date(y, m - 1, d + 1, 0, 0, 0) : new Date(y, m - 1, d, 0, 0, 0);
}

const EVENT_TYPE_META: Record<
  CalendarEventItem['type'],
  { label: string; dot: string; badge: string }
> = {
  leave: {
    label: 'Team Leave',
    dot: 'bg-blue-500',
    badge: 'border-blue-500/40 bg-blue-500/15 text-blue-300',
  },
  project: {
    label: 'Project Deadlines',
    dot: 'bg-red-500',
    badge: 'border-red-500/40 bg-red-500/15 text-red-300',
  },
  work_order: {
    label: 'Work Order Deadlines',
    dot: 'bg-orange-500',
    badge: 'border-orange-500/40 bg-orange-500/15 text-orange-300',
  },
  holiday: {
    label: 'Public Holidays',
    dot: 'bg-emerald-500',
    badge: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300',
  },
};

export default function CalendarPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [currentDate, setCurrentDate] = useState<Date>(() => new Date());
  const [view, setView] = useState<View>('month');
  const [activeTypes, setActiveTypes] = useState<Record<CalendarEventItem['type'], boolean>>({
    leave: true,
    project: true,
    work_order: true,
    holiday: true,
  });

  // Add Holiday Modal state (Admin / HR only)
  const [holidayModalOpen, setHolidayModalOpen] = useState(false);
  const [holidayName, setHolidayName] = useState('');
  const [holidayDate, setHolidayDate] = useState(() => format(new Date(), 'yyyy-MM-dd'));
  const [holidayDesc, setHolidayDesc] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const userRole = (tokenManager.getUserRole() || '').toLowerCase();
  const canManageHolidays = userRole === 'admin' || userRole === 'hr';

  const month = currentDate.getMonth() + 1;
  const year = currentDate.getFullYear();

  const { data: rawEvents = [], isLoading } = useQuery({
    queryKey: ['calendar', 'events', year, month],
    queryFn: () => calendarAPI.getEvents(month, year),
    staleTime: 20_000,
  });

  const createHolidayMutation = useMutation({
    mutationFn: () =>
      calendarAPI.createHoliday({
        name: holidayName.trim(),
        date: holidayDate,
        description: holidayDesc.trim() || undefined,
      }),
    onSuccess: (created) => {
      setErrorMsg(null);
      setFeedback(`Added public holiday "${created.title}".`);
      setHolidayName('');
      setHolidayDesc('');
      setHolidayModalOpen(false);
      void queryClient.invalidateQueries({ queryKey: ['calendar', 'events'] });
    },
    onError: (err: Error) => {
      setErrorMsg(err.message || 'Could not save public holiday.');
    },
  });

  const events: BigCalendarEvent[] = useMemo(() => {
    return rawEvents
      .filter((ev) => activeTypes[ev.type])
      .map((ev) => ({
        id: ev.id,
        title: ev.title,
        start: parseIsoDateLocal(ev.start, false),
        end: parseIsoDateLocal(ev.end || ev.start, true),
        allDay: true,
        type: ev.type,
        color: ev.color,
        link: ev.link,
      }));
  }, [rawEvents, activeTypes]);

  const counts = useMemo(() => {
    const out = { leave: 0, project: 0, work_order: 0, holiday: 0 };
    rawEvents.forEach((ev) => {
      if (ev.type in out) out[ev.type] += 1;
    });
    return out;
  }, [rawEvents]);

  const toggleType = (t: CalendarEventItem['type']) => {
    setActiveTypes((prev) => ({ ...prev, [t]: !prev[t] }));
  };

  return (
    <DashboardLayout title="Unified Calendar">
      {/* Dark-theme overrides for react-big-calendar */}
      <style>{`
        .quade-dark-calendar .rbc-calendar {
          color: #e2e8f0;
          font-family: inherit;
        }
        .quade-dark-calendar .rbc-toolbar {
          margin-bottom: 14px;
          gap: 8px;
          flex-wrap: wrap;
        }
        .quade-dark-calendar .rbc-toolbar-label {
          font-size: 0.95rem;
          font-weight: 700;
          color: #ffffff;
        }
        .quade-dark-calendar .rbc-btn-group button {
          background: #101116;
          color: #cbd5e1;
          border: 1px solid #25273a;
          font-size: 12px;
          padding: 5px 12px;
          transition: background 120ms ease, color 120ms ease;
        }
        .quade-dark-calendar .rbc-btn-group button:hover {
          background: #1d1f30;
          color: #ffffff;
        }
        .quade-dark-calendar .rbc-btn-group button.rbc-active {
          background: #a98ae8;
          border-color: #a98ae8;
          color: #ffffff;
          font-weight: 600;
          box-shadow: none;
        }
        .quade-dark-calendar .rbc-month-view,
        .quade-dark-calendar .rbc-time-view {
          border: 1px solid #25273a;
          border-radius: 12px;
          overflow: hidden;
          background: #101116;
        }
        .quade-dark-calendar .rbc-header {
          background: #141520;
          color: #94a3b8;
          border-bottom: 1px solid #25273a;
          border-left: 1px solid #25273a;
          padding: 8px 6px;
          font-size: 11px;
          font-weight: 600;
          text-transform: uppercase;
          letter-spacing: 0.06em;
        }
        .quade-dark-calendar .rbc-day-bg + .rbc-day-bg,
        .quade-dark-calendar .rbc-month-row + .rbc-month-row,
        .quade-dark-calendar .rbc-time-content,
        .quade-dark-calendar .rbc-time-header-content,
        .quade-dark-calendar .rbc-timeslot-group,
        .quade-dark-calendar .rbc-day-slot .rbc-time-slot {
          border-color: #25273a;
        }
        .quade-dark-calendar .rbc-off-range-bg {
          background: #0b0c11;
        }
        .quade-dark-calendar .rbc-off-range {
          color: #475569;
        }
        .quade-dark-calendar .rbc-today {
          background: rgba(169, 138, 232, 0.12);
        }
        .quade-dark-calendar .rbc-date-cell {
          padding: 4px 6px;
          font-size: 11px;
          color: #cbd5e1;
        }
        .quade-dark-calendar .rbc-show-more {
          color: #a98ae8;
          background: transparent;
          font-size: 11px;
          font-weight: 600;
        }
        .quade-dark-calendar .rbc-event {
          border: none;
          border-radius: 9999px;
          padding: 2px 8px;
          font-size: 11px;
          font-weight: 600;
          cursor: pointer;
        }
        .quade-dark-calendar .rbc-event:focus {
          outline: 2px solid #a98ae8;
        }
      `}</style>

      <div className="space-y-4">
        {/* Top Header: Legend Filter Pills + Add Holiday Button */}
        <div className="bg-[#141520] border border-[#25273a] rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-2 mr-2">
              <CalendarDays className="w-4 h-4 text-[#a98ae8]" />
              <span className="text-xs font-semibold text-white">
                {format(currentDate, 'MMMM yyyy')}
              </span>
            </div>

            {(Object.keys(EVENT_TYPE_META) as CalendarEventItem['type'][]).map((typeKey) => {
              const meta = EVENT_TYPE_META[typeKey];
              const enabled = activeTypes[typeKey];
              return (
                <button
                  key={typeKey}
                  type="button"
                  onClick={() => toggleType(typeKey)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[11px] font-medium transition ${
                    enabled
                      ? meta.badge
                      : 'border-[#25273a] bg-[#101116] text-slate-500 opacity-60'
                  }`}
                >
                  <span className={`w-2 h-2 rounded-full ${meta.dot}`} />
                  <span>{meta.label}</span>
                  <span className="font-mono text-[10px] opacity-80">({counts[typeKey]})</span>
                </button>
              );
            })}
          </div>

          {canManageHolidays && (
            <button
              type="button"
              onClick={() => {
                setErrorMsg(null);
                setHolidayModalOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#a98ae8] hover:bg-[#9a78e0] text-white text-xs font-semibold"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Holiday</span>
            </button>
          )}
        </div>

        {feedback && (
          <div className="p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-300">
            {feedback}
          </div>
        )}
        {errorMsg && (
          <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300">
            {errorMsg}
          </div>
        )}

        {/* Main Calendar Container */}
        <div className="quade-dark-calendar bg-[#141520] border border-[#25273a] rounded-xl p-4">
          {isLoading && (
            <div className="mb-2 text-[11px] text-slate-400">Syncing calendar events...</div>
          )}
          <div className="h-[680px]">
            <Calendar<BigCalendarEvent>
              localizer={localizer}
              events={events}
              startAccessor="start"
              endAccessor="end"
              date={currentDate}
              view={view}
              views={['month', 'week', 'day']}
              onNavigate={(nextDate) => setCurrentDate(nextDate)}
              onView={(nextView) => setView(nextView)}
              onSelectEvent={(ev) => {
                if (ev.link) {
                  navigate(ev.link);
                }
              }}
              eventPropGetter={(ev) => ({
                style: {
                  backgroundColor: ev.color,
                  color: '#ffffff',
                },
              })}
              popup
            />
          </div>
        </div>
      </div>

      {/* Add Public Holiday Modal (Admin / HR) */}
      {holidayModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="w-full max-w-md bg-[#141520] border border-[#25273a] rounded-xl shadow-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-[#25273a] flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-[#a98ae8]" />
                <h3 className="text-sm font-semibold text-white">Add Public Holiday</h3>
              </div>
              <button
                type="button"
                onClick={() => setHolidayModalOpen(false)}
                className="text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!holidayName.trim() || !holidayDate) return;
                createHolidayMutation.mutate();
              }}
              className="p-5 space-y-4"
            >
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Holiday Name</label>
                <input
                  type="text"
                  required
                  value={holidayName}
                  onChange={(e) => setHolidayName(e.target.value)}
                  placeholder="e.g., Independence Day, Diwali"
                  className="w-full rounded-md bg-[#101116] border border-[#25273a] px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-[#a98ae8]"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Date</label>
                <input
                  type="date"
                  required
                  value={holidayDate}
                  onChange={(e) => setHolidayDate(e.target.value)}
                  className="w-full rounded-md bg-[#101116] border border-[#25273a] px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-[#a98ae8]"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Description (Optional)</label>
                <textarea
                  rows={2}
                  value={holidayDesc}
                  onChange={(e) => setHolidayDesc(e.target.value)}
                  placeholder="Office closed / regional holiday note..."
                  className="w-full rounded-md bg-[#101116] border border-[#25273a] px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-[#a98ae8]"
                />
              </div>
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setHolidayModalOpen(false)}
                  className="px-3.5 py-2 rounded-md bg-[#101116] border border-[#25273a] text-slate-300 text-xs"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={createHolidayMutation.isPending || !holidayName.trim() || !holidayDate}
                  className="px-4 py-2 rounded-md bg-[#a98ae8] hover:bg-[#9a78e0] text-white text-xs font-semibold disabled:opacity-50"
                >
                  {createHolidayMutation.isPending ? 'Saving...' : 'Save Holiday'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </DashboardLayout>
  );
}
