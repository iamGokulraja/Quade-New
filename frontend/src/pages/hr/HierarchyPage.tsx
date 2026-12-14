import React, { useCallback, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowRightLeft,
  Briefcase,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Crown,
  Filter,
  FolderKanban,
  GripVertical,
  Info,
  Layers,
  Plus,
  Search,
  Shield,
  UserCheck,
  UserRoundCog,
  Users,
  X,
} from 'lucide-react';
import DashboardLayout from '../../layouts/DashboardLayout';
import { hierarchyAPI, HierarchyTeamNode, HierarchyUserNode } from '../../lib/api';

const ROLE_TONE: Record<string, string> = {
  admin: 'from-blue-500 to-indigo-600',
  hr: 'from-amber-500 to-orange-600',
  qc: 'from-emerald-500 to-teal-600',
  qc_reviewer: 'from-emerald-500 to-teal-600',
  project_manager: 'from-blue-600 to-cyan-500',
  product_engineer: 'from-blue-600 to-cyan-500',
  team_lead: 'from-cyan-500 to-teal-500',
  engineer: 'from-slate-500 to-slate-700',
};

const Dot = React.memo(function Dot({
  user,
  size = 28,
}: {
  user: { name: string; role_key?: string; avatar_url?: string | null };
  size?: number;
}) {
  if (user.avatar_url) {
    return (
      <img
        src={user.avatar_url}
        alt={user.name}
        loading="lazy"
        style={{ width: size, height: size }}
        className="rounded-full object-cover border border-white/15 shrink-0"
      />
    );
  }
  const grad = ROLE_TONE[user.role_key || 'engineer'] || ROLE_TONE.engineer;
  return (
    <span
      style={{ width: size, height: size }}
      className={`grid shrink-0 place-items-center rounded-full bg-gradient-to-br ${grad} text-[11px] font-bold text-white`}
    >
      {(user.name || 'U').charAt(0).toUpperCase()}
    </span>
  );
});

type DragState =
  | { kind: 'emp'; id: string; fromManagerId?: string | null; fromTeamId?: string | null }
  | { kind: 'tl'; id: string; fromPmId?: string | null };

type MovePlanState =
  | { kind: 'emp'; user: HierarchyUserNode; toTeamId: string; toManagerId: string }
  | { kind: 'tl'; user: HierarchyUserNode; toPmId: string }
  | { kind: 'lead'; team: HierarchyTeamNode; toLeadId: string };

export default function HierarchyPage() {
  const queryClient = useQueryClient();

  const [query, setQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState<'ALL' | 'PM' | 'TL' | 'EMPLOYEE' | 'HR_QC'>('ALL');
  const [drag, setDrag] = useState<DragState | null>(null);
  const [overKey, setOverKey] = useState('');
  const [plan, setPlan] = useState<MovePlanState | null>(null);
  const [newTeamOpen, setNewTeamOpen] = useState(false);
  const [newTeamName, setNewTeamName] = useState('');
  const [newTeamLeadId, setNewTeamLeadId] = useState('');
  const [banner, setBanner] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [collapsedNodes, setCollapsedNodes] = useState<Set<string>>(() => new Set());

  const { data, isLoading } = useQuery({
    queryKey: ['hierarchy'],
    queryFn: () => hierarchyAPI.getTree(),
    staleTime: 60_000,
  });

  const toggleNode = useCallback((nodeKey: string) => {
    setCollapsedNodes((prev) => {
      const next = new Set(prev);
      if (next.has(nodeKey)) next.delete(nodeKey);
      else next.add(nodeKey);
      return next;
    });
  }, []);

  const isCollapsed = useCallback(
    (nodeKey: string) => !query.trim() && collapsedNodes.has(nodeKey),
    [collapsedNodes, query]
  );

  const refresh = () => void queryClient.invalidateQueries({ queryKey: ['hierarchy'] });

  const moveMutation = useMutation({
    mutationFn: (payload: { user_id: string; new_manager_id: string | null; team_id?: string | null }) =>
      hierarchyAPI.moveUser(payload),
    onSuccess: (res) => {
      setErrorMsg(null);
      setBanner(
        `${res.user_name} moved${res.new_manager_name ? ` under ${res.new_manager_name}` : ' to Unassigned'}. Existing projects and work orders remain intact.`
      );
      setPlan(null);
      refresh();
    },
    onError: (err: Error) => setErrorMsg(err.message || 'Could not save hierarchy change.'),
  });

  const setLeadMutation = useMutation({
    mutationFn: ({ teamId, leadId }: { teamId: string; leadId: string | null }) =>
      hierarchyAPI.setTeamLead(teamId, leadId),
    onSuccess: (res) => {
      setErrorMsg(null);
      setBanner(`Updated Team Lead for ${res.name}.`);
      setPlan(null);
      refresh();
    },
    onError: (err: Error) => setErrorMsg(err.message || 'Could not change team lead.'),
  });

  const createTeamMutation = useMutation({
    mutationFn: () =>
      hierarchyAPI.createTeam({
        name: newTeamName.trim(),
        team_lead_id: newTeamLeadId || null,
      }),
    onSuccess: (res) => {
      setErrorMsg(null);
      setBanner(`Created team "${res.name}". Drag employees into it or assign a Team Lead.`);
      setNewTeamName('');
      setNewTeamLeadId('');
      setNewTeamOpen(false);
      refresh();
    },
    onError: (err: Error) => setErrorMsg(err.message || 'Could not create team.'),
  });

  const q = query.trim().toLowerCase();
  const matchesSearch = (name?: string | null) => !q || (name || '').toLowerCase().includes(q);
  const matchesRole = (category: 'PM' | 'TL' | 'EMPLOYEE' | 'HR_QC' | 'ADMIN') =>
    roleFilter === 'ALL' || roleFilter === category;
  const dimmed = (name?: string | null, category?: 'PM' | 'TL' | 'EMPLOYEE' | 'HR_QC' | 'ADMIN') =>
    (Boolean(q) && !matchesSearch(name)) || (Boolean(category) && !matchesRole(category!));

  const admins = data?.admins ?? [];
  const hrs = data?.hrs ?? [];
  const qcs = data?.qcs ?? [];
  const pms = data?.tree ?? [];
  const unassignedLeads = data?.unassigned_team_leads ?? [];
  const unassignedEmps = data?.unassigned_employees ?? [];
  const leadlessTeams = data?.leadless_teams ?? [];
  const pmOptions = data?.manager_options?.project_managers ?? [];
  const tlOptions = data?.manager_options?.team_leads ?? [];
  const teamOptions = data?.manager_options?.teams ?? [];

  const needsPlacing =
    unassignedLeads.length + unassignedEmps.length + leadlessTeams.length > 0;

  const endDrag = () => {
    setDrag(null);
    setOverKey('');
  };

  const canDropOn = (targetType: 'pm' | 'tl' | 'team' | 'free') => {
    if (!drag) return false;
    if (drag.kind === 'tl') return targetType === 'pm' || targetType === 'free';
    return targetType === 'team' || targetType === 'tl' || targetType === 'pm' || targetType === 'free';
  };

  const findUserById = useMemo(() => {
    const map: Record<string, HierarchyUserNode> = {};
    const add = (u: HierarchyUserNode) => {
      map[u.id] = u;
      (u.team_leads ?? []).forEach(add);
      (u.employees ?? []).forEach(add);
      (u.direct_employees ?? []).forEach(add);
      (u.teams ?? []).forEach((t) => t.employees.forEach(add));
    };
    admins.forEach(add);
    hrs.forEach(add);
    qcs.forEach(add);
    pms.forEach(add);
    unassignedLeads.forEach(add);
    unassignedEmps.forEach(add);
    leadlessTeams.forEach((t) => t.employees.forEach(add));
    return map;
  }, [admins, hrs, qcs, pms, unassignedLeads, unassignedEmps, leadlessTeams]);

  const handleDrop = (target: { type: 'pm' | 'tl' | 'team' | 'free'; id: string; leadId?: string | null }) => (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const d = drag;
    endDrag();
    if (!d) return;
    const person = findUserById[d.id];
    if (!person) return;

    if (d.kind === 'tl' && target.type === 'pm' && d.fromPmId !== target.id) {
      setPlan({ kind: 'tl', user: person, toPmId: target.id });
    } else if (d.kind === 'tl' && target.type === 'free' && d.fromPmId) {
      setPlan({ kind: 'tl', user: person, toPmId: '' });
    } else if (d.kind === 'emp' && target.type === 'team' && d.fromTeamId !== target.id) {
      setPlan({ kind: 'emp', user: person, toTeamId: target.id, toManagerId: target.leadId || '' });
    } else if (d.kind === 'emp' && (target.type === 'tl' || target.type === 'pm') && d.fromManagerId !== target.id) {
      setPlan({ kind: 'emp', user: person, toTeamId: '', toManagerId: target.id });
    } else if (d.kind === 'emp' && target.type === 'free' && (d.fromManagerId || d.fromTeamId)) {
      setPlan({ kind: 'emp', user: person, toTeamId: '', toManagerId: '' });
    }
  };

  const renderChip = (person: HierarchyUserNode, kind: 'emp' | 'tl', hint?: string) => (
    <div
      key={person.id}
      draggable
      onDragStart={(e) => {
        e.stopPropagation();
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', person.id);
        setTimeout(() => {
          setDrag(
            kind === 'tl'
              ? { kind: 'tl', id: person.id, fromPmId: person.manager_id }
              : { kind: 'emp', id: person.id, fromManagerId: person.manager_id, fromTeamId: person.team_id }
          );
        }, 0);
      }}
      onDragEnd={endDrag}
      className={`group flex cursor-grab items-center gap-2 rounded-xl border bg-[#101116] px-2.5 py-1.5 text-left active:cursor-grabbing transition ${
        drag?.id === person.id ? 'opacity-40' : ''
      } ${dimmed(person.name, kind === 'tl' ? 'TL' : 'EMPLOYEE') ? 'opacity-30' : ''} ${
        kind === 'tl'
          ? 'border-blue-500 hover:border-blue-400'
          : 'border-cyan-500 hover:border-cyan-400'
      }`}
    >
      <GripVertical className="w-3.5 h-3.5 shrink-0 text-slate-600 group-hover:text-slate-400" />
      <Dot user={person} size={26} />
      <div className="min-w-0 flex-1">
        <div className="truncate text-xs font-medium text-slate-100">{person.name}</div>
        {hint && <div className="truncate text-[10px] text-slate-500">{hint}</div>}
        {person.active_projects.length > 0 && (
          <div className="mt-1 flex flex-wrap gap-1">
            {person.active_projects.slice(0, 2).map((p) => (
              <Link
                key={p.id}
                to={`/projects/${p.id}/workspace`}
                onClick={(e) => e.stopPropagation()}
                className="inline-flex items-center gap-1 rounded bg-[#a98ae8]/15 px-1.5 py-0.5 text-[9px] text-[#36c9c0] hover:bg-[#a98ae8]/25 truncate max-w-[130px]"
                title={`Open ${p.project_number} — ${p.name}`}
              >
                <FolderKanban className="w-2.5 h-2.5 shrink-0" />
                <span className="truncate">{p.name}</span>
              </Link>
            ))}
          </div>
        )}
      </div>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          if (kind === 'tl') {
            setPlan({ kind: 'tl', user: person, toPmId: person.manager_id || '' });
          } else {
            setPlan({
              kind: 'emp',
              user: person,
              toTeamId: person.team_id || '',
              toManagerId: person.manager_id || '',
            });
          }
        }}
        title={`Move ${person.name}`}
        className="rounded-lg p-1 text-slate-500 hover:bg-[#25273a] hover:text-white shrink-0"
      >
        <ArrowRightLeft className="w-3.5 h-3.5" />
      </button>
    </div>
  );

  const renderTeamBox = (team: HierarchyTeamNode, leadNode?: HierarchyUserNode | null) => {
    const droppable = canDropOn('team');
    const isOver = overKey === `team:${team.id}` && droppable;
    return (
      <div
        onDragOver={
          droppable
            ? (e) => {
                e.preventDefault();
                e.stopPropagation();
                if (overKey !== `team:${team.id}`) setOverKey(`team:${team.id}`);
              }
            : undefined
        }
        onDragLeave={() => setOverKey((k) => (k === `team:${team.id}` ? '' : k))}
        onDrop={droppable ? handleDrop({ type: 'team', id: team.id, leadId: team.team_lead_id }) : undefined}
        className={`w-64 rounded-2xl border-2 border-dashed bg-[#0b1220] p-3.5 text-left shadow-lg transition ${
          isOver
            ? 'border-cyan-400 bg-cyan-500/10'
            : droppable
            ? 'border-cyan-400/70'
            : 'border-cyan-500/50'
        }`}
      >
        {/* Team Box Header */}
        <div className="flex items-start justify-between gap-2 pb-2.5 border-b border-white/10">
          <div className="min-w-0">
            <p className="truncate text-xs font-bold uppercase tracking-wider text-cyan-300">{team.name}</p>
            <p className="truncate text-[10px] text-slate-400 mt-0.5">
              {team.employees.length} Engineer{team.employees.length === 1 ? '' : 's'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setPlan({ kind: 'lead', team, toLeadId: team.team_lead_id || '' })}
            title="Change Team Lead"
            className="shrink-0 rounded-lg p-1 text-slate-400 hover:bg-white/10 hover:text-white"
          >
            <UserRoundCog className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Team Lead inside the Team Box */}
        {leadNode && (
          <div className="mt-2.5">
            <p className="text-[9px] font-bold uppercase tracking-widest text-blue-400 mb-1">Team Lead</p>
            {renderChip(leadNode, 'tl', 'Team Lead')}
            <div className="mx-auto my-1.5 h-4 w-0.5 bg-cyan-500/40 rounded-full" />
          </div>
        )}

        {team.active_projects.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1">
            {team.active_projects.slice(0, 2).map((p) => (
              <Link
                key={p.id}
                to={`/projects/${p.id}/workspace`}
                className="inline-flex max-w-full items-center gap-1 truncate rounded-md bg-blue-500/15 border border-blue-400/30 px-1.5 py-0.5 text-[10px] text-cyan-300 hover:bg-blue-500/25"
              >
                <FolderKanban className="w-2.5 h-2.5 shrink-0" />
                <span className="truncate">{p.name}</span>
              </Link>
            ))}
            {team.active_projects.length > 2 && (
              <span className="rounded-md bg-white/10 px-1.5 py-0.5 text-[10px] text-slate-300">
                +{team.active_projects.length - 2} more
              </span>
            )}
          </div>
        )}

        {/* Engineers under the Team Lead inside the Team Box */}
        <div className="mt-2 space-y-1.5">
          <p className="text-[9px] font-bold uppercase tracking-widest text-slate-500">Engineers</p>
          {team.employees.map((emp) => renderChip(emp, 'emp', 'Engineer'))}
          {team.employees.length === 0 && (
            <p className="rounded-xl border border-white/10 px-3 py-3 text-center text-[11px] text-slate-500">
              No engineers yet. Drag one here.
            </p>
          )}
        </div>
      </div>
    );
  };

  const confirmPlan = () => {
    if (!plan) return;
    if (plan.kind === 'tl') {
      moveMutation.mutate({ user_id: plan.user.id, new_manager_id: plan.toPmId || null });
    } else if (plan.kind === 'emp') {
      moveMutation.mutate({
        user_id: plan.user.id,
        new_manager_id: plan.toManagerId || null,
        team_id: plan.toTeamId || '',
      });
    } else {
      setLeadMutation.mutate({ teamId: plan.team.id, leadId: plan.toLeadId || null });
    }
  };

  const busy = moveMutation.isPending || setLeadMutation.isPending;

  return (
    <DashboardLayout title="Reporting Hierarchy">
      <div className="space-y-4">
        {/* Summary Cards: Total PMs, Total TLs, Total Employees, Active Teams */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="rounded-xl border border-violet-500/60 bg-[#141520] p-4 flex items-center justify-between">
            <div>
              <p className="text-[11px] font-medium uppercase tracking-wider text-slate-400">Total PMs</p>
              <p className="mt-1 text-2xl font-bold font-mono text-white">
                {data?.stats?.project_managers ?? 0}
              </p>
            </div>
            <div className="h-10 w-10 rounded-lg bg-violet-500/15 border border-violet-500/30 grid place-items-center text-violet-400">
              <Briefcase className="w-5 h-5" />
            </div>
          </div>

          <div className="rounded-xl border border-blue-500/60 bg-[#141520] p-4 flex items-center justify-between">
            <div>
              <p className="text-[11px] font-medium uppercase tracking-wider text-slate-400">Total TLs</p>
              <p className="mt-1 text-2xl font-bold font-mono text-white">
                {data?.stats?.team_leads ?? 0}
              </p>
            </div>
            <div className="h-10 w-10 rounded-lg bg-blue-500/15 border border-blue-500/30 grid place-items-center text-blue-400">
              <UserCheck className="w-5 h-5" />
            </div>
          </div>

          <div className="rounded-xl border border-cyan-500/60 bg-[#141520] p-4 flex items-center justify-between">
            <div>
              <p className="text-[11px] font-medium uppercase tracking-wider text-slate-400">Total Employees</p>
              <p className="mt-1 text-2xl font-bold font-mono text-white">
                {data?.stats?.employees ?? 0}
              </p>
            </div>
            <div className="h-10 w-10 rounded-lg bg-cyan-500/15 border border-cyan-500/30 grid place-items-center text-cyan-400">
              <Users className="w-5 h-5" />
            </div>
          </div>

          <div className="rounded-xl border border-[#25273a] bg-[#141520] p-4 flex items-center justify-between">
            <div>
              <p className="text-[11px] font-medium uppercase tracking-wider text-slate-400">Active Teams</p>
              <p className="mt-1 text-2xl font-bold font-mono text-white">
                {data?.stats?.teams ?? 0}
              </p>
            </div>
            <div className="h-10 w-10 rounded-lg bg-[#a98ae8]/15 border border-[#a98ae8]/30 grid place-items-center text-[#a98ae8]">
              <Layers className="w-5 h-5" />
            </div>
          </div>
        </div>

        {/* Top Controls: Name Search + Role Filter Dropdown + Create Team */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative">
              <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search by name..."
                className="w-64 pl-9 pr-3 py-1.5 rounded-lg bg-[#141520] border border-[#25273a] text-xs text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-[#a98ae8]"
              />
            </div>

            <div className="relative flex items-center">
              <Filter className="w-3.5 h-3.5 absolute left-3 text-slate-500 pointer-events-none" />
              <select
                aria-label="Filter by role"
                value={roleFilter}
                onChange={(e) =>
                  setRoleFilter(e.target.value as 'ALL' | 'PM' | 'TL' | 'EMPLOYEE' | 'HR_QC')
                }
                className="pl-8 pr-7 py-1.5 rounded-lg bg-[#141520] border border-[#25273a] text-xs text-slate-200 focus:outline-none focus:border-[#a98ae8]"
              >
                <option value="ALL">All Roles</option>
                <option value="PM">Project Managers</option>
                <option value="TL">Team Leads</option>
                <option value="EMPLOYEE">Employees</option>
                <option value="HR_QC">HR &amp; Quality Control</option>
              </select>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setCollapsedNodes(new Set())}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0b1220] hover:bg-white/[0.06] border border-white/10 text-slate-300 text-xs font-medium transition"
              title="Expand all branches"
            >
              <ChevronsUpDown className="w-3.5 h-3.5 text-cyan-400" />
              <span>Expand All</span>
            </button>
            <button
              type="button"
              onClick={() => {
                const keys = new Set<string>();
                pms.forEach((pm) => {
                  keys.add(`pm:${pm.id}`);
                  (pm.team_leads ?? []).forEach((tl) => keys.add(`tl:${tl.id}`));
                });
                setCollapsedNodes(keys);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0b1220] hover:bg-white/[0.06] border border-white/10 text-slate-300 text-xs font-medium transition"
              title="Collapse all branches"
            >
              <ChevronsDownUp className="w-3.5 h-3.5 text-blue-400" />
              <span>Collapse All</span>
            </button>
            <button
              type="button"
              onClick={() => setNewTeamOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold shadow-sm shadow-blue-600/25 transition"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>New Team</span>
            </button>
          </div>
        </div>

        {/* Info Banner */}
        <div className="flex items-start gap-2.5 rounded-xl border border-[#a98ae8]/25 bg-[#a98ae8]/5 px-4 py-3 text-xs text-slate-300">
          <Info className="w-4 h-4 mt-0.5 shrink-0 text-[#a98ae8]" />
          <p>
            <strong className="text-white">Drag an employee</strong> onto another team or manager, or{' '}
            <strong className="text-white">drag a Team Lead</strong> onto another Project Manager. Use{' '}
            <ArrowRightLeft className="w-3 h-3 inline mx-0.5 text-[#a98ae8]" /> on any card to move via modal, and{' '}
            <UserRoundCog className="w-3 h-3 inline mx-0.5 text-[#36c9c0]" /> to change a team&apos;s lead. Click any project tag to open its workspace directly.
          </p>
        </div>

        {banner && (
          <div className="p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-300">
            {banner}
          </div>
        )}
        {errorMsg && (
          <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300">
            {errorMsg}
          </div>
        )}

        {isLoading ? (
          <div className="p-10 text-center text-xs text-slate-500 bg-[#141520] border border-[#25273a] rounded-xl">
            Loading organizational tree...
          </div>
        ) : (
          <>
            {/* Unassigned / Needs Placing Section */}
            {needsPlacing && (
              <div className="grid gap-4 xl:grid-cols-3">
                {unassignedLeads.length > 0 && (
                  <div
                    onDragOver={canDropOn('free') ? (e) => { e.preventDefault(); setOverKey('free-tl'); } : undefined}
                    onDragLeave={() => setOverKey('')}
                    onDrop={canDropOn('free') ? handleDrop({ type: 'free', id: 'free-tl' }) : undefined}
                    className={`rounded-2xl border-2 border-dashed bg-[#141520] p-4 ${
                      overKey === 'free-tl' ? 'border-[#a98ae8] bg-[#a98ae8]/10' : 'border-[#25273a]'
                    }`}
                  >
                    <p className="text-xs font-semibold text-slate-100">Team Leads without a Project Manager</p>
                    <p className="mb-3 text-[11px] text-slate-500">Drag onto a Project Manager below.</p>
                    <div className="space-y-1.5">
                      {unassignedLeads.map((tl) => renderChip(tl, 'tl', 'Team Lead'))}
                    </div>
                  </div>
                )}

                {unassignedEmps.length > 0 && (
                  <div
                    onDragOver={canDropOn('free') ? (e) => { e.preventDefault(); setOverKey('free-emp'); } : undefined}
                    onDragLeave={() => setOverKey('')}
                    onDrop={canDropOn('free') ? handleDrop({ type: 'free', id: 'free-emp' }) : undefined}
                    className={`rounded-2xl border-2 border-dashed bg-[#141520] p-4 ${
                      overKey === 'free-emp' ? 'border-[#a98ae8] bg-[#a98ae8]/10' : 'border-[#25273a]'
                    }`}
                  >
                    <p className="text-xs font-semibold text-slate-100">Employees without a team</p>
                    <p className="mb-3 text-[11px] text-slate-500">Drag onto a Team or Lead below.</p>
                    <div className="grid gap-1.5 sm:grid-cols-2">
                      {unassignedEmps.map((emp) => renderChip(emp, 'emp', emp.role))}
                    </div>
                  </div>
                )}

                {leadlessTeams.length > 0 && (
                  <div className="rounded-2xl border-2 border-dashed border-[#25273a] bg-[#141520] p-4">
                    <p className="text-xs font-semibold text-slate-100">Teams without a Team Lead</p>
                    <p className="mb-3 text-[11px] text-slate-500">Assign a Team Lead with the gear icon.</p>
                    <div className="flex flex-wrap gap-3">
                      {leadlessTeams.map((t) => (
                        <div key={t.id}>{renderTeamBox(t)}</div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* VISUAL ORG-CHART TREE (Expandable/Collapsible Hierarchical Tree) */}
            <div className="qc-tree overflow-x-auto rounded-2xl border border-white/10 bg-[#070b14] pb-10">
              <div className="mx-auto w-max min-w-full px-6">
                <ul>
                  <li>
                    {/* Root Node: Admin */}
                    <div className="w-64 rounded-2xl border border-blue-500/40 bg-gradient-to-br from-[#131f33] to-[#0b1220] p-3.5 text-left shadow-xl">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-3 min-w-0">
                          <Dot user={admins[0] || { name: 'Admin', role_key: 'admin' }} size={38} />
                          <div className="min-w-0">
                            <p className="truncate text-sm font-bold text-white">
                              {admins[0]?.name || 'Admin'}
                            </p>
                            <p className="text-[10px] font-semibold uppercase tracking-wider text-blue-400">
                              {admins.length > 1 ? `Admin · +${admins.length - 1} more` : 'Admin'}
                            </p>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => toggleNode('root:admin')}
                          className="p-1 rounded-lg bg-white/[0.05] hover:bg-white/[0.12] text-slate-300 transition shrink-0"
                          title={isCollapsed('root:admin') ? 'Expand organization' : 'Collapse organization'}
                        >
                          {isCollapsed('root:admin') ? (
                            <ChevronRight className="w-4 h-4" />
                          ) : (
                            <ChevronDown className="w-4 h-4" />
                          )}
                        </button>
                      </div>
                      <p className="mt-2 text-[11px] text-slate-400">Top of the organisation</p>
                    </div>

                    {/* Level 1 Branches: HR, Quality Control, and Project Managers */}
                    <AnimatePresence initial={false}>
                    {!isCollapsed('root:admin') && (
                    <motion.ul
                      initial={{ opacity: 0, y: -6 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -6 }}
                      transition={{ duration: 0.18 }}
                    >
                      {hrs.length > 0 && (
                        <li>
                          <div className="w-56 rounded-2xl border border-[#25273a] bg-[#141520] p-3.5 text-left shadow-lg">
                            <p className="flex items-center gap-2 text-[10px] font-semibold uppercase tracking-wider text-amber-300">
                              <Shield className="w-3.5 h-3.5" /> HR · {hrs.length}
                            </p>
                            <div className="mt-2.5 space-y-1.5">
                              {hrs.map((p) => (
                                <div
                                  key={p.id}
                                  className={`flex items-center gap-2 text-xs text-slate-200 ${dimmed(p.name, 'HR_QC') ? 'opacity-30' : ''}`}
                                >
                                  <Dot user={p} size={24} />
                                  <span className="truncate">{p.name}</span>
                                </div>
                              ))}
                            </div>
                          </div>
                        </li>
                      )}

                      {qcs.length > 0 && (() => {
                        // Identify QC Lead (the QC member who manages other QC members, or first QC member)
                        const qcIds = new Set(qcs.map((u) => u.id));
                        const qcManagerIds = new Set(
                          qcs.map((u) => u.manager_id).filter((id): id is string => Boolean(id && qcIds.has(id)))
                        );
                        const qcLead =
                          qcs.find((u) => qcManagerIds.has(u.id)) ||
                          qcs.find((u) => !u.manager_id) ||
                          qcs[0];
                        const qcEngineers = qcs.filter((u) => u.id !== qcLead?.id);

                        return (
                          <li>
                            <div className="w-64 rounded-2xl border-2 border-dashed border-emerald-500/50 bg-[#0b1220] p-3.5 text-left shadow-lg">
                              <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-white/10">
                                <p className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-emerald-300">
                                  <Crown className="w-3.5 h-3.5" /> Quality Control · {qcs.length}
                                </p>
                              </div>

                              {/* QC Lead at top inside QC Box */}
                              {qcLead && (
                                <div className="mt-2.5">
                                  <p className="text-[9px] font-bold uppercase tracking-widest text-emerald-400 mb-1">
                                    QC Lead
                                  </p>
                                  <div
                                    className={`flex items-center gap-2.5 rounded-xl border border-emerald-500/50 bg-[#101a2b] px-2.5 py-2 ${
                                      dimmed(qcLead.name, 'HR_QC') ? 'opacity-30' : ''
                                    }`}
                                  >
                                    <Dot user={qcLead} size={28} />
                                    <div className="min-w-0 flex-1">
                                      <p className="truncate text-xs font-semibold text-white">{qcLead.name}</p>
                                      <p className="text-[10px] text-emerald-300">QC Lead</p>
                                    </div>
                                  </div>
                                </div>
                              )}

                              {/* Vertical connector + QC Engineers below */}
                              {qcEngineers.length > 0 && (
                                <>
                                  <div className="mx-auto my-1.5 h-4 w-0.5 bg-emerald-500/40 rounded-full" />
                                  <p className="text-[9px] font-bold uppercase tracking-widest text-slate-500 mb-1">
                                    QC Engineers ({qcEngineers.length})
                                  </p>
                                  <div className="space-y-1.5">
                                    {qcEngineers.map((eng) => (
                                      <div
                                        key={eng.id}
                                        className={`flex items-center justify-between gap-2 rounded-xl border border-emerald-500/25 bg-[#070b14] px-2.5 py-1.5 ${
                                          dimmed(eng.name, 'HR_QC') ? 'opacity-30' : ''
                                        }`}
                                      >
                                        <div className="flex items-center gap-2 min-w-0">
                                          <Dot user={eng} size={24} />
                                          <div className="min-w-0">
                                            <p className="truncate text-xs font-medium text-slate-100">{eng.name}</p>
                                            <p className="text-[10px] text-slate-400">QC Engineer</p>
                                          </div>
                                        </div>
                                        <button
                                          type="button"
                                          title={`Promote ${eng.name} as QC Lead`}
                                          onClick={() => {
                                            if (!qcLead) return;
                                            moveMutation.mutate({
                                              user_id: eng.id,
                                              new_manager_id: null,
                                            });
                                            moveMutation.mutate({
                                              user_id: qcLead.id,
                                              new_manager_id: eng.id,
                                            });
                                          }}
                                          className="rounded px-1.5 py-0.5 text-[9px] font-semibold text-emerald-300 hover:bg-emerald-500/15 border border-emerald-500/25 shrink-0"
                                        >
                                          Make Lead
                                        </button>
                                      </div>
                                    ))}
                                  </div>
                                </>
                              )}
                            </div>
                          </li>
                        );
                      })()}

                      {pms.map((pm) => {
                        const tls = pm.team_leads ?? [];
                        const directEmps = pm.direct_employees ?? [];
                        const pmDroppable = canDropOn('pm');
                        const pmOver = overKey === `pm:${pm.id}` && pmDroppable;

                        return (
                          <li key={pm.id}>
                            <div
                              onDragOver={
                                pmDroppable
                                  ? (e) => {
                                      e.preventDefault();
                                      if (overKey !== `pm:${pm.id}`) setOverKey(`pm:${pm.id}`);
                                    }
                                  : undefined
                              }
                              onDragLeave={() => setOverKey((k) => (k === `pm:${pm.id}` ? '' : k))}
                              onDrop={pmDroppable ? handleDrop({ type: 'pm', id: pm.id }) : undefined}
                              className={`w-64 rounded-2xl border-2 bg-gradient-to-br from-[#131f33] to-[#0b1220] p-3.5 text-left shadow-lg transition ${
                                dimmed(pm.name, 'PM') ? 'opacity-30' : ''
                              } ${pmOver ? 'border-cyan-400 ring-2 ring-cyan-400/30' : 'border-blue-500/60'}`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <div className="flex items-center gap-3 min-w-0">
                                  <Dot user={pm} size={36} />
                                  <div className="min-w-0">
                                    <p className="truncate text-sm font-bold text-white">{pm.name}</p>
                                    <p className="text-[10px] font-semibold uppercase tracking-wider text-blue-400">
                                      {pm.role}
                                    </p>
                                  </div>
                                </div>
                                {(tls.length > 0 || directEmps.length > 0) && (
                                  <button
                                    type="button"
                                    onClick={() => toggleNode(`pm:${pm.id}`)}
                                    className="p-1 rounded-lg bg-white/[0.05] hover:bg-white/[0.12] text-slate-300 transition shrink-0"
                                    title={isCollapsed(`pm:${pm.id}`) ? 'Expand branch' : 'Collapse branch'}
                                  >
                                    {isCollapsed(`pm:${pm.id}`) ? (
                                      <ChevronRight className="w-4 h-4" />
                                    ) : (
                                      <ChevronDown className="w-4 h-4" />
                                    )}
                                  </button>
                                )}
                              </div>
                              <p className="mt-2 text-[11px] text-slate-400">
                                {tls.length} Team Lead{tls.length === 1 ? '' : 's'} · {pm.active_projects.length} active project{pm.active_projects.length === 1 ? '' : 's'}
                              </p>
                              {pm.active_projects.length > 0 && (
                                <div className="mt-2 flex flex-wrap gap-1">
                                  {pm.active_projects.slice(0, 2).map((p) => (
                                    <Link
                                      key={p.id}
                                      to={`/projects/${p.id}/workspace`}
                                      className="inline-flex items-center gap-1 rounded bg-[#101116] border border-[#25273a] px-1.5 py-0.5 text-[10px] text-[#36c9c0] hover:border-[#a98ae8]"
                                    >
                                      <FolderKanban className="w-2.5 h-2.5" />
                                      <span className="truncate max-w-[110px]">{p.name}</span>
                                    </Link>
                                  ))}
                                </div>
                              )}
                              {pmDroppable && (
                                <p className="mt-2 rounded-lg border border-dashed border-[#a98ae8]/50 py-1 text-center text-[10px] text-[#a98ae8]">
                                  Drop here to assign under {pm.name}
                                </p>
                              )}
                            </div>

                            {/* Level 2: Team Boxes (with Team Lead inside -> Engineers below) under this PM */}
                            <AnimatePresence initial={false}>
                            {(tls.length > 0 || directEmps.length > 0) && !isCollapsed(`pm:${pm.id}`) && (
                              <motion.ul
                                initial={{ opacity: 0, y: -6 }}
                                animate={{ opacity: 1, y: 0 }}
                                exit={{ opacity: 0, y: -6 }}
                                transition={{ duration: 0.18 }}
                              >
                                {tls.map((tl) => {
                                  const tlTeams = tl.teams ?? [];
                                  const tlDirectEmps = tl.direct_employees ?? [];
                                  // If this Team Lead leads named team(s), render each Team Box with the Team Lead inside at top and Engineers below
                                  if (tlTeams.length > 0) {
                                    return (
                                      <React.Fragment key={tl.id}>
                                        {tlTeams.map((t, idx) => (
                                          <li key={t.id}>
                                            {renderTeamBox(t, idx === 0 ? tl : null)}
                                            {idx === 0 && tlDirectEmps.length > 0 && (
                                              <ul>
                                                <li>
                                                  <div className="w-64 rounded-2xl border-2 border-cyan-500/60 bg-[#0b1220] p-3 space-y-1.5 text-left">
                                                    <p className="text-[11px] font-semibold text-cyan-300">
                                                      Direct Reports ({tlDirectEmps.length})
                                                    </p>
                                                    {tlDirectEmps.map((emp) => renderChip(emp, 'emp', 'Engineer'))}
                                                  </div>
                                                </li>
                                              </ul>
                                            )}
                                          </li>
                                        ))}
                                      </React.Fragment>
                                    );
                                  }

                                  // Fallback when a Team Lead has no named team yet: show Team Lead + Engineers inside a clean team box
                                  return (
                                    <li key={tl.id}>
                                      <div
                                        onDragOver={
                                          canDropOn('tl')
                                            ? (e) => {
                                                e.preventDefault();
                                                setOverKey(`tl:${tl.id}`);
                                              }
                                            : undefined
                                        }
                                        onDragLeave={() => setOverKey('')}
                                        onDrop={canDropOn('tl') ? handleDrop({ type: 'tl', id: tl.id }) : undefined}
                                        className={`w-64 rounded-2xl border-2 border-dashed border-cyan-500/50 bg-[#0b1220] p-3.5 text-left shadow-lg ${
                                          overKey === `tl:${tl.id}` ? 'ring-2 ring-cyan-400/60' : ''
                                        }`}
                                      >
                                        <p className="text-[9px] font-bold uppercase tracking-widest text-blue-400 mb-1">
                                          Team Lead
                                        </p>
                                        {renderChip(tl, 'tl', 'Team Lead')}
                                        <div className="mx-auto my-1.5 h-4 w-0.5 bg-cyan-500/40 rounded-full" />
                                        <p className="text-[9px] font-bold uppercase tracking-widest text-slate-500 mb-1">
                                          Engineers ({tlDirectEmps.length})
                                        </p>
                                        <div className="space-y-1.5">
                                          {tlDirectEmps.map((emp) => renderChip(emp, 'emp', 'Engineer'))}
                                          {tlDirectEmps.length === 0 && (
                                            <p className="rounded-xl border border-white/10 px-3 py-3 text-center text-[11px] text-slate-500">
                                              Drag engineers here or click &ldquo;New Team&rdquo;.
                                            </p>
                                          )}
                                        </div>
                                      </div>
                                    </li>
                                  );
                                })}

                                {directEmps.length > 0 && (
                                  <li>
                                    <div className="w-64 rounded-2xl border-2 border-dashed border-white/15 bg-[#0b1220] p-3 space-y-1.5 text-left">
                                      <p className="text-[11px] font-semibold text-slate-300">
                                        Direct Reports ({directEmps.length})
                                      </p>
                                      {directEmps.map((emp) => renderChip(emp, 'emp', 'Engineer'))}
                                    </div>
                                  </li>
                                )}
                              </motion.ul>
                            )}
                            </AnimatePresence>
                          </li>
                        );
                      })}
                    </motion.ul>
                    )}
                    </AnimatePresence>
                  </li>
                </ul>

                {pms.length === 0 && (
                  <p className="mt-6 flex items-center justify-center gap-2 text-xs text-slate-500">
                    <Users className="w-4 h-4" /> No active Project Managers yet.
                  </p>
                )}
              </div>
            </div>
          </>
        )}
      </div>

      {/* Create New Team Modal */}
      {newTeamOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="w-full max-w-md bg-[#141520] border border-[#25273a] rounded-xl shadow-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-[#25273a] flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-100">Create Team / Squad</h3>
              <button type="button" onClick={() => setNewTeamOpen(false)} className="text-slate-400 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!newTeamName.trim()) return;
                createTeamMutation.mutate();
              }}
              className="p-5 space-y-4"
            >
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Team Name</label>
                <input
                  type="text"
                  value={newTeamName}
                  onChange={(e) => setNewTeamName(e.target.value)}
                  placeholder="e.g., Engineering Team, CAD Team"
                  className="w-full rounded-md bg-[#101116] border border-[#25273a] px-3 py-2 text-xs text-slate-200"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Team Lead (Optional)</label>
                <select
                  value={newTeamLeadId}
                  onChange={(e) => setNewTeamLeadId(e.target.value)}
                  className="w-full rounded-md bg-[#101116] border border-[#25273a] px-3 py-2 text-xs text-slate-200"
                >
                  <option value="">— No Team Lead yet —</option>
                  {tlOptions.map((tl) => (
                    <option key={tl.id} value={tl.id}>
                      {tl.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setNewTeamOpen(false)}
                  className="px-3.5 py-2 rounded-md bg-[#101116] border border-[#25273a] text-slate-300 text-xs"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={createTeamMutation.isPending || !newTeamName.trim()}
                  className="px-4 py-2 rounded-md bg-[#a98ae8] hover:bg-[#9a78e0] text-white text-xs font-semibold disabled:opacity-50"
                >
                  {createTeamMutation.isPending ? 'Creating...' : 'Create Team'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Confirm Move / Change Team Lead Modal */}
      {plan && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="w-full max-w-md bg-[#141520] border border-[#25273a] rounded-xl shadow-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-[#25273a] flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-100">
                {plan.kind === 'tl'
                  ? `Move ${plan.user.name} to another Project Manager`
                  : plan.kind === 'emp'
                  ? `Move ${plan.user.name}`
                  : `Change Team Lead of ${plan.team.name}`}
              </h3>
              <button type="button" onClick={() => !busy && setPlan(null)} className="text-slate-400 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              {plan.kind === 'tl' && (
                <div>
                  <label className="block text-[11px] uppercase tracking-wider text-slate-400 mb-1.5">
                    New Project Manager
                  </label>
                  <select
                    value={plan.toPmId}
                    onChange={(e) => setPlan({ ...plan, toPmId: e.target.value })}
                    className="w-full rounded-md bg-[#101116] border border-[#25273a] px-3 py-2 text-xs text-slate-200"
                  >
                    <option value="">— No Project Manager (Unassigned) —</option>
                    {pmOptions.map((pm) => (
                      <option key={pm.id} value={pm.id}>
                        {pm.name} ({pm.role})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {plan.kind === 'emp' && (
                <div className="space-y-3">
                  {teamOptions.length > 0 && (
                    <div>
                      <label className="block text-[11px] uppercase tracking-wider text-slate-400 mb-1.5">
                        Assign to Team
                      </label>
                      <select
                        value={plan.toTeamId}
                        onChange={(e) => {
                          const tid = e.target.value;
                          const t = teamOptions.find((x) => x.id === tid);
                          setPlan({
                            ...plan,
                            toTeamId: tid,
                            toManagerId: t?.team_lead_id || plan.toManagerId,
                          });
                        }}
                        className="w-full rounded-md bg-[#101116] border border-[#25273a] px-3 py-2 text-xs text-slate-200"
                      >
                        <option value="">— No Team —</option>
                        {teamOptions.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.name}
                            {t.team_lead_name ? ` · ${t.team_lead_name}` : ''}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                  <div>
                    <label className="block text-[11px] uppercase tracking-wider text-slate-400 mb-1.5">
                      Direct Manager (Team Lead / PM)
                    </label>
                    <select
                      value={plan.toManagerId}
                      onChange={(e) => setPlan({ ...plan, toManagerId: e.target.value })}
                      className="w-full rounded-md bg-[#101116] border border-[#25273a] px-3 py-2 text-xs text-slate-200"
                    >
                      <option value="">— Unassigned —</option>
                      {[...tlOptions, ...pmOptions].map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name} ({m.role})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}

              {plan.kind === 'lead' && (
                <div>
                  <label className="block text-[11px] uppercase tracking-wider text-slate-400 mb-1.5">
                    New Team Lead
                  </label>
                  <select
                    value={plan.toLeadId}
                    onChange={(e) => setPlan({ ...plan, toLeadId: e.target.value })}
                    className="w-full rounded-md bg-[#101116] border border-[#25273a] px-3 py-2 text-xs text-slate-200"
                  >
                    <option value="">— No Team Lead —</option>
                    {tlOptions.map((tl) => (
                      <option key={tl.id} value={tl.id}>
                        {tl.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <ul className="space-y-1.5 rounded-xl border border-[#25273a] bg-[#101116] p-3.5 text-xs text-slate-300">
                <li className="flex gap-2">
                  <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[#a98ae8]" />
                  <span>Existing projects, work orders, boards, and QC records stay completely intact.</span>
                </li>
                <li className="flex gap-2">
                  <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[#36c9c0]" />
                  <span>New project assignments and reporting will follow the updated structure.</span>
                </li>
              </ul>

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setPlan(null)}
                  className="px-3.5 py-2 rounded-md bg-[#101116] border border-[#25273a] text-slate-300 text-xs"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={confirmPlan}
                  className="px-4 py-2 rounded-md bg-[#a98ae8] hover:bg-[#9a78e0] text-white text-xs font-semibold disabled:opacity-50"
                >
                  {busy ? 'Saving...' : 'Confirm Change'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </DashboardLayout>
  );
}
