import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Network,
  Pencil,
  Plus,
  Save,
  Search,
  Shield,
  Trash2,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import DashboardLayout from '../../layouts/DashboardLayout';
import { hierarchyAPI } from '../../lib/api';

interface EditingTeamState {
  id: string;
  name: string;
  team_lead_id: string;
  member_ids: string[];
}

export default function HRTeamsPage() {
  const queryClient = useQueryClient();
  const [teamName, setTeamName] = useState('');
  const [selectedLeadId, setSelectedLeadId] = useState('');
  const [searchQ, setSearchQ] = useState('');
  const [editingTeam, setEditingTeam] = useState<EditingTeamState | null>(null);
  const [memberSearch, setMemberSearch] = useState('');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ['hierarchy'],
    queryFn: () => hierarchyAPI.getTree(),
    staleTime: 20_000,
  });

  const teams = data?.manager_options?.teams || [];
  const allUsers = useMemo(() => {
    const collected: Array<{ id: string; name: string; role: string; team_id?: string | null }> = [];
    const seen = new Set<string>();
    const pushNode = (node: any) => {
      if (!node || !node.id || seen.has(node.id)) return;
      seen.add(node.id);
      collected.push({
        id: node.id,
        name: node.name,
        role: node.role,
        team_id: node.team_id,
      });
      (node.team_leads || []).forEach(pushNode);
      (node.employees || []).forEach(pushNode);
      (node.direct_reports || []).forEach(pushNode);
    };
    (data?.tree || []).forEach(pushNode);
    (data?.unassigned_team_leads || []).forEach(pushNode);
    (data?.unassigned_employees || []).forEach(pushNode);
    (data?.admins_hr || []).forEach(pushNode);
    return collected;
  }, [data]);

  const teamLeads = useMemo(
    () => [
      ...(data?.manager_options?.team_leads || []),
      ...(data?.manager_options?.project_managers || []),
    ],
    [data]
  );

  const assignableMembers = useMemo(
    () =>
      allUsers.filter((u) => {
        const r = String(u.role || '').toUpperCase();
        return !['ADMIN', 'HR', 'CLIENT'].includes(r);
      }),
    [allUsers]
  );

  const filteredTeams = useMemo(() => {
    const term = searchQ.trim().toLowerCase();
    if (!term) return teams;
    return teams.filter((t: any) => {
      const lead = allUsers.find((u) => u.id === t.team_lead_id);
      return (
        (t.name || '').toLowerCase().includes(term) ||
        (lead?.name || '').toLowerCase().includes(term)
      );
    });
  }, [teams, searchQ, allUsers]);

  const createTeamMutation = useMutation({
    mutationFn: () =>
      hierarchyAPI.createTeam({
        name: teamName.trim(),
        team_lead_id: selectedLeadId || undefined,
      }),
    onSuccess: () => {
      setTeamName('');
      setSelectedLeadId('');
      setFeedback({ type: 'ok', text: 'Team created successfully.' });
      void queryClient.invalidateQueries({ queryKey: ['hierarchy'] });
    },
    onError: (err: any) => {
      setFeedback({ type: 'err', text: err?.message || 'Failed to create team.' });
    },
  });

  const updateTeamMutation = useMutation({
    mutationFn: () => {
      if (!editingTeam) throw new Error('No team selected');
      return hierarchyAPI.updateTeam(editingTeam.id, {
        name: editingTeam.name.trim(),
        team_lead_id: editingTeam.team_lead_id || '',
        member_ids: editingTeam.member_ids,
      });
    },
    onSuccess: () => {
      setEditingTeam(null);
      setFeedback({ type: 'ok', text: 'Team updated successfully.' });
      void queryClient.invalidateQueries({ queryKey: ['hierarchy'] });
    },
    onError: (err: any) => {
      setFeedback({ type: 'err', text: err?.message || 'Failed to update team.' });
    },
  });

  const deleteTeamMutation = useMutation({
    mutationFn: (teamId: string) => hierarchyAPI.deleteTeam(teamId),
    onSuccess: () => {
      setFeedback({ type: 'ok', text: 'Team deleted.' });
      void queryClient.invalidateQueries({ queryKey: ['hierarchy'] });
    },
    onError: (err: any) => {
      setFeedback({ type: 'err', text: err?.message || 'Failed to delete team.' });
    },
  });

  const openEditModal = (team: any) => {
    const currentMemberIds = allUsers
      .filter((u) => u.team_id === team.id && u.id !== team.team_lead_id)
      .map((u) => u.id);
    setMemberSearch('');
    setEditingTeam({
      id: team.id,
      name: team.name || '',
      team_lead_id: team.team_lead_id || '',
      member_ids: currentMemberIds,
    });
  };

  const toggleMember = (userId: string) => {
    setEditingTeam((prev) => {
      if (!prev) return prev;
      const exists = prev.member_ids.includes(userId);
      return {
        ...prev,
        member_ids: exists
          ? prev.member_ids.filter((id) => id !== userId)
          : [...prev.member_ids, userId],
      };
    });
  };

  return (
    <DashboardLayout title="HR Teams">
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h2 className="text-xl font-bold text-white flex items-center gap-2">
              <Users className="w-5 h-5 text-[#a98ae8]" />
              Organization Teams ({teams.length})
            </h2>
            <p className="text-sm text-slate-400 mt-1">
              View existing teams, create new squads, edit team names, Team Leads, and member rosters.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQ}
                onChange={(e) => setSearchQ(e.target.value)}
                placeholder="Search teams or leads..."
                className="pl-8 pr-3 py-2 rounded-lg bg-[#141520] border border-[#25273a] text-xs text-white placeholder:text-slate-500 focus:border-[#a98ae8] focus:outline-none"
              />
            </div>
            <Link
              to="/dashboard/hr/hierarchy"
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-[#141520] border border-[#25273a] hover:border-[#a98ae8]/50 text-xs font-medium text-[#d1beff]"
            >
              <Network className="w-4 h-4" />
              Reporting Hierarchy
            </Link>
          </div>
        </div>

        {/* Create New Team Form */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!teamName.trim()) return;
            setFeedback(null);
            createTeamMutation.mutate();
          }}
          className="bg-[#141520] border border-[#25273a] rounded-xl p-4 grid grid-cols-1 md:grid-cols-3 gap-3 items-end"
        >
          <div>
            <label className="block text-xs font-medium text-slate-400 mb-1">New Team Name</label>
            <input
              type="text"
              required
              value={teamName}
              onChange={(e) => setTeamName(e.target.value)}
              placeholder="e.g., Millwork Shop Drawings - Team A"
              className="w-full px-3 py-2 rounded-lg bg-[#0d0e17] border border-[#25273a] focus:border-[#a98ae8] text-sm text-white focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-400 mb-1">
              Assign Team Lead (Optional)
            </label>
            <select
              value={selectedLeadId}
              onChange={(e) => setSelectedLeadId(e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-[#0d0e17] border border-[#25273a] focus:border-[#a98ae8] text-sm text-slate-200 focus:outline-none"
            >
              <option value="">Unassigned</option>
              {teamLeads.map((u: any) => (
                <option key={u.id} value={u.id}>
                  {u.name} ({u.role})
                </option>
              ))}
            </select>
          </div>
          <button
            type="submit"
            disabled={createTeamMutation.isPending || !teamName.trim()}
            className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-[#a98ae8] hover:bg-[#9775df] disabled:opacity-50 text-[#0d0e17] text-sm font-semibold transition-colors"
          >
            <Plus className="w-4 h-4" />
            Create Team
          </button>
        </form>

        {feedback && (
          <div
            className={`p-3 rounded-lg text-xs border ${
              feedback.type === 'ok'
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                : 'bg-red-500/10 border-red-500/30 text-red-300'
            }`}
          >
            {feedback.text}
          </div>
        )}

        {/* Existing Teams Grid */}
        {isLoading ? (
          <div className="p-10 text-center text-sm text-slate-400">Loading existing teams...</div>
        ) : filteredTeams.length === 0 ? (
          <div className="bg-[#141520] border border-[#25273a] rounded-xl p-12 text-center">
            <Users className="w-10 h-10 text-slate-600 mx-auto mb-3" />
            <div className="text-sm font-medium text-slate-300">No teams found</div>
            <p className="text-xs text-slate-500 mt-1">
              Create your first team above to group engineers under Team Leads.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {filteredTeams.map((team: any) => {
              const members = allUsers.filter((u) => u.team_id === team.id);
              const lead = allUsers.find((u) => u.id === team.team_lead_id);
              return (
                <div
                  key={team.id}
                  className="bg-[#141520] border border-[#25273a] hover:border-[#a98ae8]/40 rounded-xl p-5 flex flex-col justify-between gap-4 transition-colors"
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="text-base font-semibold text-white">{team.name}</h3>
                      <span className="px-2 py-0.5 rounded bg-[#a98ae8]/15 text-[#d1beff] text-[11px] font-medium shrink-0">
                        {members.length} members
                      </span>
                    </div>

                    <div className="mt-2.5 text-xs text-slate-400 flex items-center gap-1.5">
                      {lead ? (
                        <>
                          <UserCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                          <span>
                            Team Lead: <strong className="text-slate-200">{lead.name}</strong>
                          </span>
                        </>
                      ) : (
                        <>
                          <Shield className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                          <span>No Team Lead assigned</span>
                        </>
                      )}
                    </div>

                    {members.length > 0 && (
                      <div className="mt-3 flex flex-wrap gap-1.5">
                        {members.slice(0, 6).map((m) => (
                          <span
                            key={m.id}
                            className="px-2 py-0.5 rounded bg-[#0d0e17] border border-[#25273a] text-[11px] text-slate-300"
                          >
                            {m.name}
                          </span>
                        ))}
                        {members.length > 6 && (
                          <span className="px-2 py-0.5 text-[11px] text-slate-500">
                            +{members.length - 6} more
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Card Actions: Edit Team & Delete Team */}
                  <div className="border-t border-[#25273a] pt-3 flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => openEditModal(team)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#a98ae8]/15 hover:bg-[#a98ae8]/25 border border-[#a98ae8]/35 text-xs font-semibold text-[#e6dcff] transition-colors"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                      Edit Team
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (window.confirm(`Delete team "${team.name}"? Members will be unassigned from this team.`)) {
                          deleteTeamMutation.mutate(team.id);
                        }
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-600 border border-rose-500/30 text-xs text-rose-300 hover:text-white transition-colors"
                      title="Delete team"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Delete
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Edit Team Modal (Name, Team Lead, and Member Roster) */}
      {editingTeam && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="w-full max-w-lg bg-[#141520] border border-[#25273a] rounded-2xl shadow-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-[#25273a] flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Pencil className="w-4 h-4 text-[#a98ae8]" />
                <h3 className="text-sm font-semibold text-white">Edit Team</h3>
              </div>
              <button
                type="button"
                onClick={() => setEditingTeam(null)}
                className="text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!editingTeam.name.trim()) return;
                updateTeamMutation.mutate();
              }}
              className="p-5 space-y-4 text-xs"
            >
              <div>
                <label className="block text-slate-400 mb-1">Team Name *</label>
                <input
                  type="text"
                  required
                  value={editingTeam.name}
                  onChange={(e) => setEditingTeam({ ...editingTeam, name: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg bg-[#0d0e17] border border-[#25273a] text-sm text-white focus:border-[#a98ae8] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-slate-400 mb-1">Team Lead</label>
                <select
                  value={editingTeam.team_lead_id}
                  onChange={(e) =>
                    setEditingTeam({ ...editingTeam, team_lead_id: e.target.value })
                  }
                  className="w-full px-3 py-2 rounded-lg bg-[#0d0e17] border border-[#25273a] text-sm text-slate-200 focus:border-[#a98ae8] focus:outline-none"
                >
                  <option value="">Unassigned</option>
                  {teamLeads.map((u: any) => (
                    <option key={u.id} value={u.id}>
                      {u.name} ({u.role})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-slate-400">
                    Team Members ({editingTeam.member_ids.length} selected)
                  </label>
                  <input
                    type="text"
                    value={memberSearch}
                    onChange={(e) => setMemberSearch(e.target.value)}
                    placeholder="Filter people..."
                    className="px-2.5 py-1 rounded bg-[#0d0e17] border border-[#25273a] text-[11px] text-white w-44"
                  />
                </div>
                <div className="max-h-52 overflow-y-auto rounded-lg border border-[#25273a] bg-[#0d0e17] divide-y divide-[#25273a]">
                  {assignableMembers
                    .filter(
                      (u) =>
                        u.id !== editingTeam.team_lead_id &&
                        (!memberSearch.trim() ||
                          u.name.toLowerCase().includes(memberSearch.toLowerCase()) ||
                          u.role.toLowerCase().includes(memberSearch.toLowerCase()))
                    )
                    .map((u) => {
                      const checked = editingTeam.member_ids.includes(u.id);
                      return (
                        <label
                          key={u.id}
                          className="flex items-center justify-between gap-2 px-3 py-2 cursor-pointer hover:bg-[#141520]"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleMember(u.id)}
                              className="accent-[#a98ae8]"
                            />
                            <span className="text-slate-200 truncate">{u.name}</span>
                          </div>
                          <span className="px-1.5 py-0.5 rounded bg-[#25273a] text-[10px] uppercase text-slate-400 shrink-0">
                            {u.role}
                          </span>
                        </label>
                      );
                    })}
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingTeam(null)}
                  className="px-4 py-2 rounded-lg border border-[#25273a] text-slate-300 hover:text-white"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={updateTeamMutation.isPending || !editingTeam.name.trim()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#a98ae8] hover:bg-[#9775df] text-[#0d0e17] font-semibold disabled:opacity-50"
                >
                  <Save className="w-3.5 h-3.5" />
                  {updateTeamMutation.isPending ? 'Saving...' : 'Save Team'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </DashboardLayout>
  );
}
