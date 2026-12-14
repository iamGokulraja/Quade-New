import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Award, Lock, ShieldCheck, SlidersHorizontal, Users } from 'lucide-react';
import {
  PolarAngleAxis,
  PolarGrid,
  PolarRadiusAxis,
  Radar,
  RadarChart,
  ResponsiveContainer,
  Tooltip,
} from 'recharts';
import DashboardLayout from '../../layouts/DashboardLayout';
import { hrKpiAPI, KpiScoreDetail, tokenManager } from '../../lib/api';
import { KpiSettingsPanel } from './KpiSettingsPage';

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

function scoreColorClass(score: number) {
  if (score >= 80) return 'text-emerald-300';
  if (score >= 60) return 'text-amber-300';
  return 'text-rose-300';
}

export default function HRKpiPage() {
  const queryClient = useQueryClient();
  const now = new Date();

  const userRole = (tokenManager.getUserRole() || '').toLowerCase();
  const isHrRole = userRole === 'hr';
  const isAdminRole = userRole === 'admin';
  const hideMyKpi = isHrRole || isAdminRole;
  const canManageSettings = isHrRole || isAdminRole || userRole === 'operations_head';
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [year, setYear] = useState(now.getFullYear());
  const [activeTab, setActiveTab] = useState<'my' | 'team' | 'settings'>(hideMyKpi ? 'team' : 'my');
  const [teamFilter, setTeamFilter] = useState<string>('ALL');
  const [selectedTeamMember, setSelectedTeamMember] = useState<KpiScoreDetail | null>(null);
  const [lockNotice, setLockNotice] = useState<string | null>(null);

  const { data: myKpi, isLoading: loadingMy } = useQuery({
    queryKey: ['hr', 'kpi', 'my', month, year],
    queryFn: () => hrKpiAPI.getMyScore(month, year),
    enabled: !hideMyKpi,
    staleTime: 20_000,
  });

  const canLock = isHrRole || isAdminRole || Boolean(myKpi?.can_lock);
  const canViewTeam = isHrRole || isAdminRole || Boolean(myKpi?.can_view_team);

  const { data: teamKpi, isLoading: loadingTeam } = useQuery({
    queryKey: ['hr', 'kpi', 'team', month, year],
    queryFn: () => hrKpiAPI.getTeamScores(month, year),
    enabled: canViewTeam,
    staleTime: 20_000,
  });

  const lockMutation = useMutation({
    mutationFn: (userId?: string) => hrKpiAPI.lock({ month, year, user_id: userId }),
    onSuccess: (res) => {
      setLockNotice(
        `Locked ${res.total_locked} KPI record(s) for ${MONTH_NAMES[month - 1]} ${year} (${res.newly_locked} newly frozen).`
      );
      void queryClient.invalidateQueries({ queryKey: ['hr', 'kpi'] });
    },
  });

  const activeKpi: KpiScoreDetail | undefined =
    activeTab === 'team' && selectedTeamMember ? selectedTeamMember : myKpi;

  const filterGroups = useMemo(() => {
    const names = new Set<string>();
    (teamKpi?.items ?? []).forEach((emp) => {
      if (emp.team_name) names.add(`Team: ${emp.team_name}`);
      if (emp.manager_name) names.add(`Manager: ${emp.manager_name}`);
    });
    return Array.from(names).sort();
  }, [teamKpi]);

  const filteredTeamItems = useMemo(() => {
    const list = teamKpi?.items ?? [];
    if (teamFilter === 'ALL') return list;
    if (teamFilter.startsWith('Team: ')) {
      const target = teamFilter.slice(6);
      return list.filter((e) => e.team_name === target);
    }
    if (teamFilter.startsWith('Manager: ')) {
      const target = teamFilter.slice(9);
      return list.filter((e) => e.manager_name === target);
    }
    return list;
  }, [teamKpi, teamFilter]);

  const colWeights = useMemo(() => {
    const b = activeKpi?.breakdown ?? teamKpi?.items?.[0]?.breakdown ?? [];
    const getW = (k: string, fallback: number) => b.find((x) => x.key === k)?.weight ?? fallback;
    return {
      attendance: getW('attendance', 15),
      on_time: getW('on_time', 10),
      task_delivery: getW('task_delivery', 30),
      qc_quality: getW('qc_quality', 25),
      ownership: getW('ownership', 20),
    };
  }, [activeKpi, teamKpi]);

  const radarData = useMemo(() => {
    if (!activeKpi?.breakdown) return [];
    return activeKpi.breakdown.map((b) => ({
      metric: b.label,
      percentage: b.percentage,
      score: b.score,
      weight: b.weight,
    }));
  }, [activeKpi]);

  return (
    <DashboardLayout title="5-Component KPI Engine & Performance">
      <div className="space-y-5">
        {/* Controls Header */}
        <div className="bg-[#141520] border border-[#25273a] rounded-lg p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={month}
              onChange={(e) => {
                setMonth(Number(e.target.value));
                setSelectedTeamMember(null);
              }}
              className="rounded-md bg-[#101116] border border-[#25273a] px-3 py-1.5 text-xs text-slate-200"
            >
              {MONTH_NAMES.map((m, idx) => (
                <option key={m} value={idx + 1}>
                  {m}
                </option>
              ))}
            </select>
            <select
              value={year}
              onChange={(e) => {
                setYear(Number(e.target.value));
                setSelectedTeamMember(null);
              }}
              className="rounded-md bg-[#101116] border border-[#25273a] px-3 py-1.5 text-xs text-slate-200"
            >
              {[now.getFullYear() - 1, now.getFullYear(), now.getFullYear() + 1].map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>

            {(canViewTeam || canManageSettings) && (
              <div className="flex items-center gap-1.5 ml-2">
                {!hideMyKpi && (
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTab('my');
                      setSelectedTeamMember(null);
                    }}
                    className={`px-3 py-1.5 rounded-md text-xs font-semibold transition ${
                      activeTab === 'my'
                        ? 'bg-blue-600 text-white shadow-sm shadow-blue-600/25'
                        : 'bg-[#070b14] text-slate-400 border border-white/10 hover:text-white'
                    }`}
                  >
                    My KPI
                  </button>
                )}
                {canViewTeam && (
                  <button
                    type="button"
                    onClick={() => setActiveTab('team')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition ${
                      activeTab === 'team'
                        ? 'bg-blue-600 text-white shadow-sm shadow-blue-600/25'
                        : 'bg-[#070b14] text-slate-400 border border-white/10 hover:text-white'
                    }`}
                  >
                    <Users className="w-3.5 h-3.5" />
                    Team Scores ({teamKpi?.total_employees ?? 0})
                  </button>
                )}
                {canManageSettings && (
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTab('settings');
                      setSelectedTeamMember(null);
                    }}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition ${
                      activeTab === 'settings'
                        ? 'bg-blue-600 text-white shadow-sm shadow-blue-600/25'
                        : 'bg-[#070b14] text-slate-400 border border-white/10 hover:text-white'
                    }`}
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5" />
                    KPI Settings
                  </button>
                )}
              </div>
            )}
          </div>

          {canLock && activeTab !== 'settings' && (
            <button
              type="button"
              disabled={lockMutation.isPending}
              onClick={() => lockMutation.mutate(selectedTeamMember?.user_id)}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold disabled:opacity-50 shadow-sm shadow-blue-600/25 transition"
            >
              <Lock className="w-3.5 h-3.5" />
              <span>
                {lockMutation.isPending
                  ? 'Locking...'
                  : selectedTeamMember
                  ? `Lock ${selectedTeamMember.user_name}'s KPI`
                  : `Lock ${MONTH_NAMES[month - 1]} KPI`}
              </span>
            </button>
          )}
        </div>

        {lockNotice && (
          <div className="p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-300">
            {lockNotice}
          </div>
        )}

        {activeTab === 'settings' && canManageSettings ? (
          <KpiSettingsPanel />
        ) : (
        <>
        {/* Top Row: Overall KPI Hero Score */}
        {loadingMy && !activeKpi ? (
          <div className="bg-[#141520] border border-[#25273a] rounded-lg p-8 text-center text-xs text-slate-500">
            Calculating 5-component KPI score...
          </div>
        ) : activeKpi ? (
          <>
            <div className="bg-[#141520] border border-[#25273a] rounded-lg p-6 flex flex-wrap items-center justify-between gap-6">
              <div className="space-y-1.5">
                <div className="flex items-center gap-2 text-xs text-slate-400 uppercase tracking-wider">
                  <Award className="w-4 h-4 text-[#a98ae8]" />
                  <span>
                    {activeKpi.user_name} · {MONTH_NAMES[activeKpi.month - 1]} {activeKpi.year}
                  </span>
                  {activeKpi.is_locked && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-[10px] text-emerald-300 font-semibold">
                      <ShieldCheck className="w-3 h-3" />
                      LOCKED
                    </span>
                  )}
                </div>
                <div className="flex items-baseline gap-2">
                  <span className={`text-5xl font-bold font-mono ${scoreColorClass(activeKpi.overall_score)}`}>
                    {Math.round(activeKpi.overall_score)}
                  </span>
                  <span className="text-xl font-mono text-slate-500">/ 100</span>
                </div>
                <p className="text-xs text-slate-400">
                  Weighted score across Attendance (15%), On-Time (10%), Task Delivery (30%), QC Quality (25%), and Ownership (20%).
                </p>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                {activeKpi.breakdown.map((b) => (
                  <div
                    key={b.key}
                    className="bg-[#101116] border border-[#25273a] rounded-lg px-3 py-2.5 min-w-[105px]"
                  >
                    <div className="text-[10px] uppercase text-slate-400">{b.label}</div>
                    <div className="mt-1 text-base font-bold font-mono text-slate-200">
                      {b.score.toFixed(1)}
                      <span className="text-[11px] text-slate-500">/{b.weight}</span>
                    </div>
                    <div className="text-[10px] font-mono text-[#a98ae8]">{b.percentage}%</div>
                  </div>
                ))}
              </div>
            </div>

            {/* Row 2: Radar Chart + Raw Math Table */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              {/* RadarChart (5 columns) */}
              <div className="lg:col-span-5 bg-[#141520] border border-[#25273a] rounded-lg p-5">
                <h3 className="text-xs font-semibold text-slate-200 uppercase tracking-wider mb-3">
                  5-Component Radar Profile (%)
                </h3>
                <div className="h-[290px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <RadarChart data={radarData} cx="50%" cy="50%" outerRadius="72%">
                      <PolarGrid stroke="#25273a" />
                      <PolarAngleAxis
                        dataKey="metric"
                        tick={{ fill: '#cbd5e1', fontSize: 11 }}
                      />
                      <PolarRadiusAxis
                        angle={90}
                        domain={[0, 100]}
                        tick={{ fill: '#64748b', fontSize: 10 }}
                      />
                      <Radar
                        name="Achievement %"
                        dataKey="percentage"
                        stroke="#a98ae8"
                        fill="#a98ae8"
                        fillOpacity={0.35}
                      />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: '#101116',
                          borderColor: '#25273a',
                          borderRadius: '8px',
                          fontSize: '12px',
                          color: '#e2e8f0',
                        }}
                      />
                    </RadarChart>
                  </ResponsiveContainer>
                </div>
              </div>

              {/* Row 3 / Detailed Raw Math Table (7 columns) */}
              <div className="lg:col-span-7 bg-[#141520] border border-[#25273a] rounded-lg overflow-hidden">
                <div className="px-4 py-3 border-b border-[#25273a] text-xs font-semibold text-slate-200">
                  KPI Component Breakdown &amp; Raw Math
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-[#101116] border-b border-[#25273a] text-[11px] uppercase text-slate-400">
                        <th className="py-2.5 px-4">Component</th>
                        <th className="py-2.5 px-4">Raw Calculation</th>
                        <th className="py-2.5 px-4 text-right">Attainment</th>
                        <th className="py-2.5 px-4 text-right">Weighted Score</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#25273a]">
                      {activeKpi.breakdown.map((b) => (
                        <tr key={b.key} className="hover:bg-slate-800/30">
                          <td className="py-3 px-4 font-semibold text-slate-200 whitespace-nowrap">
                            {b.label} <span className="text-slate-500 font-normal">({b.weight}%)</span>
                          </td>
                          <td className="py-3 px-4 text-slate-300">{b.formula_summary}</td>
                          <td className="py-3 px-4 text-right font-mono text-[#a98ae8]">
                            {b.percentage.toFixed(1)}%
                          </td>
                          <td className="py-3 px-4 text-right font-mono font-semibold text-slate-200">
                            {b.score.toFixed(2)} / {b.weight}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </>
        ) : null}

        {/* Team KPI Leaderboard (HR / Admin / PM / TL) */}
        {activeTab === 'team' && canViewTeam && (
          <div className="bg-[#141520] border border-[#25273a] rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-[#25273a] flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-200">
                Team KPI Scores — Click any employee to inspect their Radar Profile
              </span>
              <div className="flex items-center gap-3">
                {filterGroups.length > 0 && (
                  <select
                    aria-label="Filter by Team or Manager"
                    value={teamFilter}
                    onChange={(e) => setTeamFilter(e.target.value)}
                    className="rounded-md bg-[#101116] border border-[#25273a] px-2.5 py-1 text-xs text-slate-200"
                  >
                    <option value="ALL">All Teams &amp; Managers</option>
                    {filterGroups.map((g) => (
                      <option key={g} value={g}>
                        {g}
                      </option>
                    ))}
                  </select>
                )}
                {teamKpi && (
                  <span className="text-xs font-mono text-slate-400">
                    Team Avg: <span className="text-[#a98ae8] font-semibold">{teamKpi.team_average}</span> / 100
                  </span>
                )}
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-[#101116] border-b border-[#25273a] text-[11px] uppercase text-slate-400">
                    <th className="py-2.5 px-4">Employee</th>
                    <th className="py-2.5 px-4 text-right">Attendance ({colWeights.attendance})</th>
                    <th className="py-2.5 px-4 text-right">On-Time ({colWeights.on_time})</th>
                    <th className="py-2.5 px-4 text-right">Delivery ({colWeights.task_delivery})</th>
                    <th className="py-2.5 px-4 text-right">Quality ({colWeights.qc_quality})</th>
                    <th className="py-2.5 px-4 text-right">Ownership ({colWeights.ownership})</th>
                    <th className="py-2.5 px-4 text-right">Overall</th>
                    <th className="py-2.5 px-4 text-right">State</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#25273a]">
                  {loadingTeam ? (
                    <tr>
                      <td colSpan={8} className="py-8 text-center text-slate-500">
                        Loading team scores...
                      </td>
                    </tr>
                  ) : filteredTeamItems.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-8 text-center text-slate-500">
                        No employees found for this period.
                      </td>
                    </tr>
                  ) : (
                    filteredTeamItems.map((emp) => (
                      <tr
                        key={emp.user_id}
                        onClick={() => setSelectedTeamMember(emp)}
                        className={`cursor-pointer hover:bg-slate-800/40 ${
                          selectedTeamMember?.user_id === emp.user_id ? 'bg-[#a98ae8]/10' : ''
                        }`}
                      >
                        <td className="py-2.5 px-4">
                          <div className="font-medium text-slate-200">{emp.user_name}</div>
                          <div className="text-[10px] uppercase text-slate-500">{emp.user_role}</div>
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono text-slate-300">
                          {emp.attendance_score.toFixed(1)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono text-slate-300">
                          {emp.on_time_score.toFixed(1)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono text-slate-300">
                          {emp.task_score.toFixed(1)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono text-slate-300">
                          {emp.qc_score.toFixed(1)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono text-slate-300">
                          {emp.ownership_score.toFixed(1)}
                        </td>
                        <td className={`py-2.5 px-4 text-right font-mono font-bold ${scoreColorClass(emp.overall_score)}`}>
                          {emp.overall_score.toFixed(1)}
                        </td>
                        <td className="py-2.5 px-4 text-right">
                          {emp.is_locked ? (
                            <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 text-[10px] font-semibold">
                              LOCKED
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded bg-slate-700/40 text-slate-400 text-[10px]">
                              LIVE
                            </span>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
        </>
        )}
      </div>
    </DashboardLayout>
  );
}
