import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Calendar, Check, Eye, Plus, Send, X } from 'lucide-react';
import DashboardLayout from '../../layouts/DashboardLayout';
import { hrLeaveAPI, LeaveRequestRecord } from '../../lib/api';

const LEAVE_TYPES = ['Casual', 'Sick', 'Annual', 'Emergency', 'Unpaid'];

function computeDays(start: string, end: string): number {
  if (!start || !end) return 1;
  const s = new Date(start);
  const e = new Date(end);
  const diff = Math.floor((e.getTime() - s.getTime()) / (1000 * 60 * 60 * 24)) + 1;
  return Number.isNaN(diff) ? 1 : Math.max(1, diff);
}

function normalizeStatus(status?: string | null): 'Pending' | 'Approved' | 'Rejected' {
  const low = (status || '').toLowerCase();
  if (low === 'approved') return 'Approved';
  if (low === 'rejected') return 'Rejected';
  return 'Pending';
}

export default function LeavePage() {
  const queryClient = useQueryClient();
  const todayStr = new Date().toISOString().slice(0, 10);

  const [activeTab, setActiveTab] = useState<'my' | 'pending'>('my');
  const [modalOpen, setModalOpen] = useState(false);

  const [leaveType, setLeaveType] = useState('Casual');
  const [startDate, setStartDate] = useState(todayStr);
  const [endDate, setEndDate] = useState(todayStr);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);

  const { data: myLeavesData, isLoading: loadingMyLeaves } = useQuery({
    queryKey: ['hr', 'leave', 'my'],
    queryFn: () => hrLeaveAPI.list(false),
    staleTime: 15_000,
  });

  const canApprove = Boolean(myLeavesData?.can_approve);

  const { data: teamLeavesData, isLoading: loadingTeamLeaves } = useQuery({
    queryKey: ['hr', 'leave', 'team-pending'],
    queryFn: () => hrLeaveAPI.getTeamLeaves(),
    enabled: canApprove,
    staleTime: 15_000,
  });

  const isHrMonitor = Boolean(myLeavesData?.is_hr_monitor || teamLeavesData?.is_hr_monitor);

  const applyMutation = useMutation({
    mutationFn: () =>
      hrLeaveAPI.apply({
        leave_type: leaveType,
        start_date: startDate,
        end_date: endDate,
        reason: reason.trim(),
      }),
    onSuccess: () => {
      setReason('');
      setError(null);
      setModalOpen(false);
      void queryClient.invalidateQueries({ queryKey: ['hr', 'leave'] });
    },
    onError: (err: Error) => setError(err.message || 'Failed to submit leave request.'),
  });

  const decideMutation = useMutation({
    mutationFn: ({ id, status }: { id: string; status: 'Approved' | 'Rejected' }) =>
      hrLeaveAPI.approve(id, status),
    onSuccess: () => {
      setError(null);
      void queryClient.invalidateQueries({ queryKey: ['hr', 'leave'] });
    },
    onError: (err: Error) => setError(err.message || 'Failed to update leave request.'),
  });

  const previewDays = useMemo(() => computeDays(startDate, endDate), [startDate, endDate]);

  const myItems: LeaveRequestRecord[] = myLeavesData?.items ?? [];
  const pendingItems: LeaveRequestRecord[] = teamLeavesData?.items ?? [];
  const displayedItems = activeTab === 'pending' && canApprove ? pendingItems : myItems;
  const isLoading = activeTab === 'pending' ? loadingTeamLeaves : loadingMyLeaves;

  return (
    <DashboardLayout title="Leave Management">
      <div className="space-y-5">
        {/* Header & Apply Leave Trigger */}
        <div className="bg-[#141520] border border-[#25273a] rounded-lg p-5 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-[#a98ae8]/15 border border-[#a98ae8]/30 flex items-center justify-center">
              <Calendar className="w-4 h-4 text-[#a98ae8]" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-slate-200">Leave Requests &amp; Approvals</h2>
              <p className="text-xs text-slate-400">
                Submit time-off requests and track manager/HR approvals in real time.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Link
              to="/dashboard/calendar"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#25273a] bg-[#101116] hover:border-[#a98ae8]/50 text-slate-200 text-xs font-medium transition-colors"
            >
              <Calendar className="w-3.5 h-3.5 text-[#a98ae8]" />
              <span>Leave Calendar</span>
            </Link>
            <button
              type="button"
              onClick={() => {
                setError(null);
                setModalOpen(true);
              }}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#a98ae8] hover:bg-[#9a78e0] text-white text-xs font-semibold transition-colors"
            >
              <Plus className="w-4 h-4" />
              <span>Apply Leave</span>
            </button>
          </div>
        </div>

        {error && !modalOpen && (
          <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300">
            {error}
          </div>
        )}

        {/* Leave Requests Table with Tabs */}
        <div className="bg-[#141520] border border-[#25273a] rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-[#25273a] flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setActiveTab('my')}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors ${
                  activeTab === 'my'
                    ? 'bg-[#a98ae8] text-white'
                    : 'bg-[#101116] text-slate-400 hover:text-slate-200 border border-[#25273a]'
                }`}
              >
                My Leaves ({myItems.length})
              </button>
              {canApprove && (
                <button
                  type="button"
                  onClick={() => setActiveTab('pending')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors ${
                    activeTab === 'pending'
                      ? 'bg-[#a98ae8] text-white'
                      : 'bg-[#101116] text-slate-400 hover:text-slate-200 border border-[#25273a]'
                  }`}
                >
                  {isHrMonitor && <Eye className="w-3.5 h-3.5" />}
                  <span>{isHrMonitor ? 'Org Leave Monitor' : 'Pending Approvals'}</span>
                  <span
                    className={`px-1.5 py-0.5 rounded text-[10px] font-mono ${
                      activeTab === 'pending'
                        ? 'bg-white/20 text-white'
                        : 'bg-amber-500/20 text-amber-300'
                    }`}
                  >
                    {pendingItems.length}
                  </span>
                </button>
              )}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-[#101116] border-b border-[#25273a] text-[11px] uppercase text-slate-400">
                  <th className="py-2.5 px-4">Employee</th>
                  <th className="py-2.5 px-4">Type</th>
                  <th className="py-2.5 px-4">Dates</th>
                  <th className="py-2.5 px-4 text-center">Days</th>
                  <th className="py-2.5 px-4">Reason</th>
                  <th className="py-2.5 px-4">Approver</th>
                  <th className="py-2.5 px-4 text-right">Status</th>
                  {canApprove && activeTab === 'pending' && (
                    <th className="py-2.5 px-4 text-right">Action</th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#25273a]">
                {isLoading ? (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-slate-500">
                      Loading leave requests...
                    </td>
                  </tr>
                ) : displayedItems.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-slate-500">
                      {activeTab === 'pending'
                        ? 'No pending team leave requests to review.'
                        : 'No leave requests yet. Click "Apply Leave" to submit one.'}
                    </td>
                  </tr>
                ) : (
                  displayedItems.map((req) => {
                    const st = normalizeStatus(req.status);
                    const totalDays = req.total_days ?? req.days ?? 1;
                    return (
                      <tr key={req.id} className="hover:bg-slate-800/30">
                        <td className="py-2.5 px-4 font-medium text-slate-200">
                          {req.user_name || 'You'}
                        </td>
                        <td className="py-2.5 px-4 text-slate-300">{req.leave_type}</td>
                        <td className="py-2.5 px-4 font-mono text-slate-300">
                          {req.start_date} → {req.end_date}
                        </td>
                        <td className="py-2.5 px-4 text-center font-mono text-slate-200">
                          {totalDays}d
                        </td>
                        <td className="py-2.5 px-4 text-slate-400 max-w-xs truncate" title={req.reason}>
                          {req.reason}
                        </td>
                        <td className="py-2.5 px-4 text-slate-300">
                          {st === 'Pending'
                            ? req.required_approver_name || 'Reporting Manager'
                            : req.approver_name || req.required_approver_name || '—'}
                        </td>
                        <td className="py-2.5 px-4 text-right">
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-semibold uppercase ${
                              st === 'Approved'
                                ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                                : st === 'Rejected'
                                ? 'bg-rose-500/15 text-rose-300 border border-rose-500/30'
                                : 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                            }`}
                          >
                            {st}
                          </span>
                        </td>
                        {canApprove && activeTab === 'pending' && (
                          <td className="py-2.5 px-4 text-right">
                            {req.can_current_user_approve && st === 'Pending' ? (
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={decideMutation.isPending}
                                  onClick={() =>
                                    decideMutation.mutate({ id: req.id, status: 'Approved' })
                                  }
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-600/20 text-emerald-300 border border-emerald-500/40 hover:bg-emerald-600/30 text-[11px] font-semibold disabled:opacity-50"
                                >
                                  <Check className="w-3.5 h-3.5" />
                                  Approve
                                </button>
                                <button
                                  type="button"
                                  disabled={decideMutation.isPending}
                                  onClick={() =>
                                    decideMutation.mutate({ id: req.id, status: 'Rejected' })
                                  }
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-rose-600/20 text-rose-300 border border-rose-500/40 hover:bg-rose-600/30 text-[11px] font-semibold disabled:opacity-50"
                                >
                                  <X className="w-3.5 h-3.5" />
                                  Reject
                                </button>
                              </div>
                            ) : (
                              <span className="text-[11px] text-slate-500">
                                {st === 'Pending'
                                  ? `Awaiting ${req.required_approver_name || 'Approver'}`
                                  : `By ${req.approver_name || 'Approver'}`}
                              </span>
                            )}
                          </td>
                        )}
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Apply Leave Modal (Dark Theme) */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-md bg-[#141520] border border-[#25273a] rounded-xl shadow-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-[#25273a] flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Calendar className="w-4 h-4 text-[#a98ae8]" />
                <h3 className="text-sm font-semibold text-slate-200">Apply for Leave</h3>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="text-slate-400 hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!reason.trim()) {
                  setError('Please enter a reason for your leave request.');
                  return;
                }
                applyMutation.mutate();
              }}
              className="p-5 space-y-4"
            >
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Leave Type</label>
                <select
                  value={leaveType}
                  onChange={(e) => setLeaveType(e.target.value)}
                  className="w-full rounded-md bg-[#101116] border border-[#25273a] px-3 py-2 text-xs text-slate-200"
                >
                  {LEAVE_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Start Date</label>
                  <input
                    type="date"
                    value={startDate}
                    onChange={(e) => {
                      setStartDate(e.target.value);
                      if (e.target.value > endDate) setEndDate(e.target.value);
                    }}
                    className="w-full rounded-md bg-[#101116] border border-[#25273a] px-3 py-2 text-xs text-slate-200"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">End Date</label>
                  <input
                    type="date"
                    value={endDate}
                    min={startDate}
                    onChange={(e) => setEndDate(e.target.value)}
                    className="w-full rounded-md bg-[#101116] border border-[#25273a] px-3 py-2 text-xs text-slate-200"
                  />
                </div>
              </div>

              <div className="px-3 py-2 rounded-md bg-[#101116] border border-[#25273a] flex items-center justify-between text-xs">
                <span className="text-slate-400">Calculated Duration</span>
                <span className="font-mono font-semibold text-[#a98ae8]">
                  {previewDays} {previewDays === 1 ? 'day' : 'days'}
                </span>
              </div>

              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Reason</label>
                <textarea
                  rows={3}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Briefly explain your leave request..."
                  className="w-full rounded-md bg-[#101116] border border-[#25273a] px-3 py-2 text-xs text-slate-200 placeholder:text-slate-500"
                />
              </div>

              {error && (
                <div className="p-2.5 rounded bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300">
                  {error}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-3.5 py-2 rounded-md bg-[#101116] border border-[#25273a] text-slate-300 hover:text-white text-xs font-medium"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={applyMutation.isPending}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-[#a98ae8] hover:bg-[#9a78e0] text-white text-xs font-semibold disabled:opacity-50"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>{applyMutation.isPending ? 'Submitting...' : 'Submit Request'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </DashboardLayout>
  );
}
