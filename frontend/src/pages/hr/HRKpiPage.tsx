import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Award, Lock, RefreshCw, ShieldCheck, SlidersHorizontal, Users, Search, TrendingUp, TrendingDown, Minus } from 'lucide-react';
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
  const canManageSettings = isHrRole || isAdminRole;
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [year, setYear] = useState(now.getFullYear());
  const [activeTab, setActiveTab] = useState<'my' | 'team' | 'settings'>(hideMyKpi ? 'team' : 'my');
  const [teamFilter, setTeamFilter] = useState<string>('ALL');
  const [roleFilter, setRoleFilter] = useState('ALL');
  const [projectFilter, setProjectFilter] = useState('ALL');
  const [employeeSearch, setEmployeeSearch] = useState('');
  const [selectedTeamMember, setSelectedTeamMember] = useState<KpiScoreDetail | null>(null);
  const [lockNotice, setLockNotice] = useState<string | null>(null);

  const { data: myKpi, isLoading: loadingMy } = useQuery({
    queryKey: ['hr', 'kpi', 'my', month, year],
    queryFn: () => hrKpiAPI.getMyScore(month, year),
    enabled: !hideMyKpi,
    staleTime: 20_000,
  });

  const canLock = isHrRole || isAdminRole;
  const canViewTeam = isHrRole || isAdminRole;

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

  const refreshMutation = useMutation({
    mutationFn: () => hrKpiAPI.refresh(month, year),
    onSuccess: (res) => {
      setLockNotice(res.message || `Refreshing ${MONTH_NAMES[month - 1]} ${year} KPIs in background...`);
      setTimeout(() => {
        void queryClient.invalidateQueries({ queryKey: ['hr', 'kpi'] });
      }, 1500);
    },
  });

  const activeKpi: KpiScoreDetail | undefined =
    activeTab === 'team' && selectedTeamMember ? selectedTeamMember : myKpi;

  const filteredTeamItems = useMemo(() => {
    const list = teamKpi?.items ?? [];
    return list.filter((e) => {
      const teamOk = teamFilter === 'ALL' || e.team_name === teamFilter;
      const role = e.user_role.toLowerCase();
      const roleGroup = role === 'team_lead' ? 'Team Lead' : role === 'qc_reviewer' ? 'QC' : 'Employee';
      const roleOk = roleFilter === 'ALL' || roleGroup === roleFilter;
      const projectOk = projectFilter === 'ALL' || (e.project_name || '').split(', ').includes(projectFilter);
      const employeeOk = !employeeSearch || e.user_name.toLowerCase().includes(employeeSearch.toLowerCase());
      return teamOk && roleOk && projectOk && employeeOk;
    });
  }, [teamKpi, teamFilter, roleFilter, projectFilter, employeeSearch]);

  const filterOptions = useMemo(() => {
    const rows = teamKpi?.items ?? [];
    return {
      teams: Array.from(new Set(rows.map((e) => e.team_name).filter(Boolean) as string[])).sort(),
      projects: Array.from(new Set(rows.flatMap((e) => (e.project_name && e.project_name !== '—' ? e.project_name.split(', ') : [])))).sort(),
    };
  }, [teamKpi]);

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
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={refreshMutation.isPending}
                onClick={() => refreshMutation.mutate()}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#101116] hover:bg-[#1a1b26] border border-[#25273a] text-[#a98ae8] text-xs font-semibold disabled:opacity-50 transition"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${refreshMutation.isPending ? 'animate-spin' : ''}`} />
                <span>{refreshMutation.isPending ? 'Refreshing...' : 'Refresh KPI'}</span>
              </button>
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
            </div>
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
              <div className="flex flex-wrap items-center gap-2">
                <label className="relative">
                  <Search className="absolute left-2 top-1.5 w-3.5 h-3.5 text-slate-500" />
                  <input aria-label="Filter by employee" placeholder="Employee" value={employeeSearch} onChange={(e) => setEmployeeSearch(e.target.value)} className="w-32 rounded-md bg-[#101116] border border-[#25273a] pl-7 pr-2 py-1 text-xs text-slate-200" />
                </label>
                <select aria-label="Filter by role" value={roleFilter} onChange={(e) => setRoleFilter(e.target.value)} className="rounded-md bg-[#101116] border border-[#25273a] px-2 py-1 text-xs text-slate-200">
                  <option value="ALL">All Roles</option><option>Employee</option><option>Team Lead</option><option>QC</option>
                </select>
                <select aria-label="Filter by team" value={teamFilter} onChange={(e) => setTeamFilter(e.target.value)} className="rounded-md bg-[#101116] border border-[#25273a] px-2 py-1 text-xs text-slate-200">
                  <option value="ALL">All Teams</option>{filterOptions.teams.map((team) => <option key={team}>{team}</option>)}
                </select>
                <select aria-label="Filter by project" value={projectFilter} onChange={(e) => setProjectFilter(e.target.value)} className="max-w-40 rounded-md bg-[#101116] border border-[#25273a] px-2 py-1 text-xs text-slate-200">
                  <option value="ALL">All Projects</option>{filterOptions.projects.map((project) => <option key={project}>{project}</option>)}
                </select>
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
                    <th className="py-2.5 px-4">Employee</th><th className="py-2.5 px-4">Role</th><th className="py-2.5 px-4">Team</th><th className="py-2.5 px-4">Project</th>
                    <th className="py-2.5 px-4 text-right">Current KPI</th><th className="py-2.5 px-4 text-right">Previous Month</th><th className="py-2.5 px-4">Trend</th><th className="py-2.5 px-4">Performance Status</th><th className="py-2.5 px-4">Last Updated</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#25273a]">
                  {loadingTeam ? (
                    <tr>
                      <td colSpan={9} className="py-8 text-center text-slate-500">
                        Loading team scores...
                      </td>
                    </tr>
                  ) : filteredTeamItems.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="py-8 text-center text-slate-500">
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
                        <td className="py-3 px-4 font-semibold text-slate-100">{emp.user_name}</td>
                        <td className="py-3 px-4 text-slate-300">{emp.user_role === 'TEAM_LEAD' ? 'Team Lead' : emp.user_role === 'QC_REVIEWER' ? 'QC' : 'Employee'}</td>
                        <td className="py-3 px-4 text-slate-400">{emp.team_name || '—'}</td>
                        <td className="py-3 px-4 text-slate-400 max-w-48 truncate" title={emp.project_name || '—'}>{emp.project_name || '—'}</td>
                        <td className="py-3 px-4 text-right min-w-32">
                          <div className="flex items-center justify-end gap-2"><span className={`font-mono font-bold ${scoreColorClass(emp.overall_score)}`}>{emp.overall_score.toFixed(1)}</span><div className="w-14 h-1.5 rounded bg-slate-800"><div className="h-full rounded bg-blue-500" style={{ width: `${Math.max(0, Math.min(100, emp.overall_score))}%` }} /></div></div>
                        </td>
                        <td className="py-3 px-4 text-right font-mono text-slate-400">{emp.previous_month_score == null ? '—' : emp.previous_month_score.toFixed(1)}</td>
                        <td className="py-3 px-4">
                          {emp.trend === 'new' ? <span className="text-sky-300 font-semibold">New</span> : <span className={`inline-flex items-center gap-1 font-mono ${emp.trend === 'improved' ? 'text-emerald-300' : emp.trend === 'declined' ? 'text-rose-300' : 'text-amber-300'}`}>{emp.trend === 'improved' ? <TrendingUp className="w-3.5 h-3.5" /> : emp.trend === 'declined' ? <TrendingDown className="w-3.5 h-3.5" /> : <Minus className="w-3.5 h-3.5" />}{emp.trend_percent != null ? `${emp.trend_percent > 0 ? '+' : ''}${emp.trend_percent}%` : '—'}</span>}
                        </td>
                        <td className="py-3 px-4"><span className={`px-2 py-1 rounded-full border text-[10px] font-semibold ${emp.classification_color === 'green' ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30' : emp.classification_color === 'blue' ? 'bg-blue-500/10 text-blue-300 border-blue-500/30' : emp.classification_color === 'yellow' ? 'bg-yellow-500/10 text-yellow-300 border-yellow-500/30' : emp.classification_color === 'orange' ? 'bg-orange-500/10 text-orange-300 border-orange-500/30' : 'bg-rose-500/10 text-rose-300 border-rose-500/30'}`}>{emp.classification}</span></td>
                        <td className="py-3 px-4 whitespace-nowrap text-[11px] text-slate-500">{emp.last_updated ? new Date(emp.last_updated).toLocaleString() : '—'}</td>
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
