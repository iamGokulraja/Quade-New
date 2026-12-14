import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CalendarDays,
  CheckCircle2,
  Clock,
  ExternalLink,
  LogIn,
  LogOut,
  MapPin,
  Navigation,
  Users,
} from 'lucide-react';
import DashboardLayout from '../../layouts/DashboardLayout';
import { hrAttendanceAPI, tokenManager } from '../../lib/api';
import { buildMapUrl, detectCurrentLocation } from '../../lib/location';

function fmtTime(iso?: string | null) {
  if (!iso) return '—';
  // Ensure naive ISO timestamps from DB are treated as UTC before converting to local time
  const normalized = /[zZ]|[+-]\d{2}:\d{2}$/.test(iso) ? iso : `${iso}Z`;
  return new Date(normalized).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
  });
}

function isLateStatus(status?: string | null) {
  return (status || '').toLowerCase() === 'late';
}

function formatStatusLabel(status?: string | null) {
  if (!status) return 'Not Checked In';
  const low = status.toLowerCase();
  if (low === 'late') return 'Late';
  if (low === 'present') return 'Present';
  return status;
}

function LocationBadge({
  location,
  lat,
  lng,
  mapUrl,
}: {
  location?: string | null;
  lat?: number | null;
  lng?: number | null;
  mapUrl?: string | null;
}) {
  const href = mapUrl || buildMapUrl(lat, lng);
  const label =
    location || (lat != null && lng != null ? `${lat.toFixed(4)}, ${lng.toFixed(4)}` : null);

  if (!label) return <span className="text-slate-500">—</span>;
  if (!href) {
    return (
      <span className="inline-flex items-center gap-1 text-slate-300">
        <MapPin className="w-3.5 h-3.5 text-[#a98ae8] shrink-0" />
        <span className="truncate max-w-[180px]">{label}</span>
      </span>
    );
  }
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex items-center gap-1 text-[#cbb5f5] hover:text-white hover:underline"
      title={`Open ${label} on Google Maps`}
    >
      <MapPin className="w-3.5 h-3.5 text-[#a98ae8] shrink-0" />
      <span className="truncate max-w-[180px]">{label}</span>
      <ExternalLink className="w-3 h-3 opacity-60 shrink-0" />
    </a>
  );
}

export default function AttendancePage() {
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [gpsStatus, setGpsStatus] = useState<string | null>(null);
  const [gpsWarning, setGpsWarning] = useState<string | null>(null);
  const [nowClock, setNowClock] = useState<Date>(() => new Date());

  useEffect(() => {
    const timer = window.setInterval(() => setNowClock(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const userRole = (tokenManager.getUserRole() || '').toLowerCase();
  const canViewTeamAttendance = ['admin', 'hr', 'product_engineer', 'project_manager', 'pm'].includes(
    userRole
  );

  const { data: todayData } = useQuery({
    queryKey: ['hr', 'attendance', 'today'],
    queryFn: () => hrAttendanceAPI.getToday(),
    staleTime: 10_000,
  });

  const { data: logsData, isLoading } = useQuery({
    queryKey: ['hr', 'attendance', 'my-logs'],
    queryFn: () => hrAttendanceAPI.getMyLogs(),
    staleTime: 15_000,
  });

  const { data: teamTodayData } = useQuery({
    queryKey: ['hr', 'attendance', 'today-all'],
    queryFn: () => hrAttendanceAPI.getTodayAll(),
    enabled: canViewTeamAttendance,
    staleTime: 20_000,
  });

  const todayLog = todayData?.log ?? logsData?.today ?? null;
  const isCheckedIn = Boolean(todayData?.checked_in ?? todayLog?.check_in_time);
  const isCheckedOut = Boolean(todayData?.checked_out ?? todayLog?.check_out_time);

  const checkInMutation = useMutation({
    mutationFn: async () => {
      setGpsWarning(null);
      setGpsStatus('Finding your GPS location & place name...');
      const detected = await detectCurrentLocation();
      if (detected.warning) setGpsWarning(detected.warning);
      setGpsStatus(
        detected.location ? `Location identified: ${detected.location}` : null
      );
      return hrAttendanceAPI.checkIn({
        lat: detected.lat,
        lng: detected.lng,
        location: detected.location,
      });
    },
    onSuccess: () => {
      setError(null);
      void queryClient.invalidateQueries({ queryKey: ['hr', 'attendance'] });
    },
    onError: (err: Error) => {
      setGpsStatus(null);
      setError(err.message || 'Check-in failed.');
    },
  });

  const checkOutMutation = useMutation({
    mutationFn: async () => {
      setGpsWarning(null);
      setGpsStatus('Finding your check-out GPS location & place name...');
      const detected = await detectCurrentLocation();
      if (detected.warning) setGpsWarning(detected.warning);
      setGpsStatus(
        detected.location ? `Check-out location identified: ${detected.location}` : null
      );
      return hrAttendanceAPI.checkOut({
        lat: detected.lat,
        lng: detected.lng,
        location: detected.location,
      });
    },
    onSuccess: () => {
      setError(null);
      void queryClient.invalidateQueries({ queryKey: ['hr', 'attendance'] });
    },
    onError: (err: Error) => {
      setGpsStatus(null);
      setError(err.message || 'Check-out failed.');
    },
  });

  const isBusy = checkInMutation.isPending || checkOutMutation.isPending;
  const statusLabel = formatStatusLabel(todayLog?.status ?? todayData?.status);

  return (
    <DashboardLayout title="Attendance & Location Tracking">
      <div className="space-y-5">
        {/* Check-In / Check-Out Action Card */}
        <div className="bg-[#141520] border border-[#25273a] rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-3">
              <h2 className="text-base font-semibold text-slate-200 flex items-center gap-2">
                <Navigation className="w-4 h-4 text-[#a98ae8]" />
                My Attendance
              </h2>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#0d0e17] border border-[#25273a] text-xs font-mono text-cyan-300">
                <Clock className="w-3.5 h-3.5 text-[#a98ae8]" />
                {nowClock.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                <span className="text-[10px] text-slate-400 font-sans ml-1">
                  {nowClock.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })}
                </span>
              </span>
            </div>
            <p className="text-xs text-slate-400">
              Shift cutoff is <span className="text-slate-200 font-medium">08:30 AM IST</span>. Your GPS coordinates and place name are automatically identified on Check-In and Check-Out.
            </p>
            {isCheckedIn && todayLog?.check_in_time && (
              <div className="flex flex-wrap items-center gap-2 mt-2 px-3 py-2 rounded-lg bg-[#101116] border border-[#25273a] text-xs">
                <CheckCircle2
                  className={`w-4 h-4 shrink-0 ${
                    isLateStatus(todayLog.status) ? 'text-amber-400' : 'text-emerald-400'
                  }`}
                />
                <span className="text-slate-200 font-medium">
                  In at {fmtTime(todayLog.check_in_time)} ({statusLabel})
                </span>
                {(todayLog.check_in_location || todayLog.check_in_lat != null) && (
                  <LocationBadge
                    location={todayLog.check_in_location}
                    lat={todayLog.check_in_lat}
                    lng={todayLog.check_in_lng}
                    mapUrl={todayLog.check_in_map_url}
                  />
                )}
                {isCheckedOut && todayLog.check_out_time && (
                  <>
                    <span className="text-slate-600">|</span>
                    <span className="text-slate-300">
                      Out at {fmtTime(todayLog.check_out_time)} ({todayLog.total_hours.toFixed(2)}h)
                    </span>
                    {(todayLog.check_out_location || todayLog.check_out_lat != null) && (
                      <LocationBadge
                        location={todayLog.check_out_location}
                        lat={todayLog.check_out_lat}
                        lng={todayLog.check_out_lng}
                        mapUrl={todayLog.check_out_map_url}
                      />
                    )}
                  </>
                )}
              </div>
            )}
            {gpsStatus && <p className="text-[11px] text-[#cbb5f5]">{gpsStatus}</p>}
            {gpsWarning && <p className="text-[11px] text-amber-300">{gpsWarning}</p>}
          </div>

          <div className="flex items-center gap-2">
            {!isCheckedIn ? (
              <button
                type="button"
                disabled={isBusy}
                onClick={() => checkInMutation.mutate()}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#a98ae8] hover:bg-[#9a78e0] text-[#0d0e17] text-xs font-semibold transition-colors disabled:opacity-50"
              >
                <LogIn className="w-4 h-4" />
                <span>{checkInMutation.isPending ? 'Locating & Checking In...' : 'Check In'}</span>
              </button>
            ) : !isCheckedOut ? (
              <button
                type="button"
                disabled={isBusy}
                onClick={() => checkOutMutation.mutate()}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold transition-colors disabled:opacity-50"
              >
                <LogOut className="w-4 h-4" />
                <span>{checkOutMutation.isPending ? 'Locating & Checking Out...' : 'Check Out'}</span>
              </button>
            ) : (
              <span className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#101116] border border-[#25273a] text-emerald-300 text-xs font-semibold">
                <CheckCircle2 className="w-4 h-4" />
                Shift Completed
              </span>
            )}
          </div>
        </div>

        {error && (
          <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300">
            {error}
          </div>
        )}

        {/* 3 KPI Summary Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="bg-[#141520] border border-[#25273a] rounded-xl p-4">
            <div className="text-[11px] uppercase tracking-wider text-slate-400 flex items-center justify-between">
              <span>Today&apos;s Status</span>
              <Clock className="w-4 h-4 text-[#a98ae8]" />
            </div>
            <div
              className={`mt-2 text-lg font-semibold ${
                !isCheckedIn
                  ? 'text-slate-400'
                  : isLateStatus(todayLog?.status)
                  ? 'text-amber-300'
                  : 'text-emerald-300'
              }`}
            >
              {isCheckedIn ? statusLabel : 'Not Checked In'}
            </div>
            <div className="text-[11px] text-slate-400 mt-1">
              In: {fmtTime(todayLog?.check_in_time)} · Out: {fmtTime(todayLog?.check_out_time)}
            </div>
          </div>

          <div className="bg-[#141520] border border-[#25273a] rounded-xl p-4">
            <div className="text-[11px] uppercase tracking-wider text-slate-400 flex items-center justify-between">
              <span>Days Present (Month)</span>
              <CalendarDays className="w-4 h-4 text-emerald-400" />
            </div>
            <div className="mt-2 text-2xl font-bold font-mono text-slate-200">
              {logsData?.month_days_present ?? 0}
            </div>
          </div>

          <div className="bg-[#141520] border border-[#25273a] rounded-xl p-4">
            <div className="text-[11px] uppercase tracking-wider text-slate-400 flex items-center justify-between">
              <span>Hours Logged (Month)</span>
              <Clock className="w-4 h-4 text-cyan-400" />
            </div>
            <div className="mt-2 text-2xl font-bold font-mono text-slate-200">
              {(logsData?.month_total_hours ?? 0).toFixed(1)}h
            </div>
          </div>
        </div>

        {/* My Attendance History Table (with Check-In & Check-Out Locations) */}
        <div className="bg-[#141520] border border-[#25273a] rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-[#25273a] text-xs font-semibold text-slate-200">
            My Attendance History (Last 60 Days)
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-[#101116] border-b border-[#25273a] text-[11px] uppercase text-slate-400">
                  <th className="py-2.5 px-4">Date</th>
                  <th className="py-2.5 px-4">Check In</th>
                  <th className="py-2.5 px-4">Check-In Location</th>
                  <th className="py-2.5 px-4">Check Out</th>
                  <th className="py-2.5 px-4">Check-Out Location</th>
                  <th className="py-2.5 px-4 text-right">Total Hours</th>
                  <th className="py-2.5 px-4 text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#25273a]">
                {isLoading ? (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-slate-500">
                      Loading attendance records...
                    </td>
                  </tr>
                ) : (logsData?.logs ?? []).length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-slate-500">
                      No attendance records yet. Click &ldquo;Check In&rdquo; to log today&apos;s shift.
                    </td>
                  </tr>
                ) : (
                  (logsData?.logs ?? []).map((row) => (
                    <tr key={row.id} className="hover:bg-slate-800/30">
                      <td className="py-2.5 px-4 font-mono text-slate-200">{row.date}</td>
                      <td className="py-2.5 px-4 font-mono text-slate-300">{fmtTime(row.check_in_time)}</td>
                      <td className="py-2.5 px-4">
                        <LocationBadge
                          location={row.check_in_location}
                          lat={row.check_in_lat}
                          lng={row.check_in_lng}
                          mapUrl={row.check_in_map_url}
                        />
                      </td>
                      <td className="py-2.5 px-4 font-mono text-slate-300">{fmtTime(row.check_out_time)}</td>
                      <td className="py-2.5 px-4">
                        <LocationBadge
                          location={row.check_out_location}
                          lat={row.check_out_lat}
                          lng={row.check_out_lng}
                          mapUrl={row.check_out_map_url}
                        />
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono text-slate-200">
                        {row.total_hours.toFixed(2)}h
                      </td>
                      <td className="py-2.5 px-4 text-right">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-semibold uppercase ${
                            isLateStatus(row.status)
                              ? 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                              : 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                          }`}
                        >
                          {formatStatusLabel(row.status)}
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* HR / Manager Team Attendance & Locations Today */}
        {canViewTeamAttendance && (
          <div className="bg-[#141520] border border-[#25273a] rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-[#25273a] flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
                <Users className="w-4 h-4 text-[#a98ae8]" />
                <span>
                  Team Attendance &amp; Locations Today ({teamTodayData?.total_checked_in ?? 0})
                </span>
              </div>
              <span className="text-[11px] text-slate-400">{teamTodayData?.date || ''}</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-[#101116] border-b border-[#25273a] text-[11px] uppercase text-slate-400">
                    <th className="py-2.5 px-4">Employee</th>
                    <th className="py-2.5 px-4">Check In</th>
                    <th className="py-2.5 px-4">Check-In Location</th>
                    <th className="py-2.5 px-4">Check Out</th>
                    <th className="py-2.5 px-4">Check-Out Location</th>
                    <th className="py-2.5 px-4 text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#25273a]">
                  {(teamTodayData?.items ?? []).length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-slate-500">
                        No team check-ins recorded yet today.
                      </td>
                    </tr>
                  ) : (
                    (teamTodayData?.items ?? []).map((row) => (
                      <tr key={row.id} className="hover:bg-slate-800/30">
                        <td className="py-2.5 px-4 font-medium text-white">
                          {row.user_name || 'Employee'}
                        </td>
                        <td className="py-2.5 px-4 font-mono text-slate-300">
                          {fmtTime(row.check_in_time)}
                        </td>
                        <td className="py-2.5 px-4">
                          <LocationBadge
                            location={row.check_in_location}
                            lat={row.check_in_lat}
                            lng={row.check_in_lng}
                            mapUrl={row.check_in_map_url}
                          />
                        </td>
                        <td className="py-2.5 px-4 font-mono text-slate-300">
                          {fmtTime(row.check_out_time)}
                        </td>
                        <td className="py-2.5 px-4">
                          <LocationBadge
                            location={row.check_out_location}
                            lat={row.check_out_lat}
                            lng={row.check_out_lng}
                            mapUrl={row.check_out_map_url}
                          />
                        </td>
                        <td className="py-2.5 px-4 text-right">
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-semibold uppercase ${
                              isLateStatus(row.status)
                                ? 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                                : 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                            }`}
                          >
                            {formatStatusLabel(row.status)}
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </DashboardLayout>
  );
}
