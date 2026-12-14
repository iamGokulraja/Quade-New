import React, { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  Calendar,
  Check,
  Clock,
  Download,
  GitBranch,
  Upload,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import DashboardLayout from '../../layouts/DashboardLayout';
import DailyQuoteBanner from '../../components/DailyQuoteBanner';
import { adminUsersBulkAPI, hrLeaveAPI, hrReportsAPI } from '../../lib/api';

export default function HRDashboardPage() {
  const queryClient = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [importModalOpen, setImportModalOpen] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [importResult, setImportResult] = useState<{
    success_count: number;
    failed_count: number;
    errors: string[];
    credentials?: Array<{ name: string; email: string; role: string; temp_password: string }>;
  } | null>(null);
  const [actionBanner, setActionBanner] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const { data: summary, isLoading } = useQuery({
    queryKey: ['hr', 'dashboard-summary'],
    queryFn: () => hrReportsAPI.getDashboardSummary(),
    staleTime: 20_000,
  });

  const decideLeaveMutation = useMutation({
    mutationFn: ({ leaveId, decision }: { leaveId: string; decision: 'Approved' | 'Rejected' }) =>
      hrLeaveAPI.approve(leaveId, decision),
    onSuccess: (_res, vars) => {
      setActionError(null);
      setActionBanner(`Leave request ${vars.decision.toLowerCase()}.`);
      void queryClient.invalidateQueries({ queryKey: ['hr', 'dashboard-summary'] });
      void queryClient.invalidateQueries({ queryKey: ['hr', 'leave'] });
    },
    onError: (err: Error) => {
      setActionError(err.message || 'Could not update leave request.');
    },
  });

  const bulkImportMutation = useMutation({
    mutationFn: (file: File) => adminUsersBulkAPI.bulkImport(file),
    onSuccess: (res) => {
      setImportResult({
        success_count: res.success_count,
        failed_count: res.failed_count,
        errors: res.errors,
      });
      setSelectedFile(null);
      void queryClient.invalidateQueries({ queryKey: ['hr', 'dashboard-summary'] });
    },
    onError: (err: Error) => {
      setActionError(err.message || 'Bulk employee import failed.');
    },
  });

  const trend = summary?.attendance_trend_7d ?? [];
  const pendingLeaves = summary?.pending_leave_requests ?? [];
  const newHires = summary?.new_hires ?? [];

  return (
    <DashboardLayout title="HR & People Operations Dashboard">
      <DailyQuoteBanner />
      <div className="space-y-5">
        {/* Quick Actions Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 bg-[#141520] border border-[#25273a] rounded-xl px-4 py-3">
          <div>
            <h2 className="text-sm font-semibold text-white">HR Command Center</h2>
            <p className="text-[11px] text-slate-400">
              Monitor daily attendance, approve team leave, onboard new hires, and manage reporting structure.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setImportResult(null);
                setSelectedFile(null);
                setImportModalOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#a98ae8] hover:bg-[#9a78e0] text-white text-xs font-semibold transition-colors"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>Add Employee</span>
            </button>
            <Link
              to="/dashboard/hr/hierarchy"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#101116] border border-[#25273a] hover:border-[#a98ae8]/60 text-slate-200 text-xs font-semibold transition-colors"
            >
              <GitBranch className="w-3.5 h-3.5 text-[#a98ae8]" />
              <span>Manage Hierarchy</span>
            </Link>
            <Link
              to="/dashboard/hr/reports"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#101116] border border-[#25273a] hover:border-[#a98ae8]/60 text-slate-200 text-xs font-semibold transition-colors"
            >
              <Download className="w-3.5 h-3.5 text-emerald-400" />
              <span>Download HR Reports</span>
            </Link>
          </div>
        </div>

        {actionBanner && (
          <div className="p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-300">
            {actionBanner}
          </div>
        )}
        {actionError && (
          <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300">
            {actionError}
          </div>
        )}

        {/* Top Row: 4 Summary KPI Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <Link
            to="/dashboard/hr/people"
            className="bg-[#141520] border border-[#25273a] hover:border-[#a98ae8]/60 rounded-xl p-4 transition-colors"
          >
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>Total Employees</span>
              <Users className="w-4 h-4 text-[#a98ae8]" />
            </div>
            <div className="mt-2 text-2xl font-bold font-mono text-white">
              {isLoading ? '—' : summary?.total_employees ?? 0}
            </div>
            <div className="mt-1 text-[11px] text-slate-500">Active internal workforce</div>
          </Link>

          <Link
            to="/dashboard/hr/attendance"
            className="bg-[#141520] border border-[#25273a] hover:border-emerald-500/60 rounded-xl p-4 transition-colors"
          >
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>Present Today</span>
              <UserCheck className="w-4 h-4 text-emerald-400" />
            </div>
            <div className="mt-2 text-2xl font-bold font-mono text-emerald-300">
              {isLoading ? '—' : summary?.present_today ?? 0}
            </div>
            <div className="mt-1 text-[11px] text-slate-500">Checked in today (IST)</div>
          </Link>

          <Link
            to="/dashboard/hr/leave"
            className="bg-[#141520] border border-[#25273a] hover:border-blue-500/60 rounded-xl p-4 transition-colors"
          >
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>On Leave Today</span>
              <Calendar className="w-4 h-4 text-blue-400" />
            </div>
            <div className="mt-2 text-2xl font-bold font-mono text-blue-300">
              {isLoading ? '—' : summary?.on_leave_today ?? 0}
            </div>
            <div className="mt-1 text-[11px] text-slate-500">Approved leaves active today</div>
          </Link>

          <Link
            to="/dashboard/hr/leave"
            className="bg-[#141520] border border-[#25273a] hover:border-amber-500/60 rounded-xl p-4 transition-colors"
          >
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>Pending Leave Approvals</span>
              <Clock className="w-4 h-4 text-amber-400" />
            </div>
            <div className="mt-2 text-2xl font-bold font-mono text-amber-300">
              {isLoading ? '—' : summary?.pending_leaves_count ?? 0}
            </div>
            <div className="mt-1 text-[11px] text-slate-500">Awaiting HR action</div>
          </Link>
        </div>

        {/* Main Area: Attendance Trend Chart (7 Days) */}
        <div className="bg-[#141520] border border-[#25273a] rounded-xl p-5">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-sm font-semibold text-white">Attendance Trend (Last 7 Days)</h3>
              <p className="text-[11px] text-slate-400">Daily Present, Late, and Approved Leave headcount</p>
            </div>
          </div>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={trend} margin={{ top: 8, right: 16, left: -12, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#25273a" />
                <XAxis dataKey="label" tick={{ fill: '#94a3b8', fontSize: 11 }} />
                <YAxis allowDecimals={false} tick={{ fill: '#94a3b8', fontSize: 11 }} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#101116',
                    border: '1px solid #25273a',
                    borderRadius: '8px',
                    fontSize: '12px',
                    color: '#e2e8f0',
                  }}
                />
                <Legend wrapperStyle={{ fontSize: '11px' }} />
                <Bar dataKey="present" name="Present" fill="#10b981" radius={[4, 4, 0, 0]} />
                <Bar dataKey="late" name="Late" fill="#f59e0b" radius={[4, 4, 0, 0]} />
                <Bar dataKey="on_leave" name="On Leave" fill="#3b82f6" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Bottom Grid: Pending Leave Requests + New Hires (Last 30 Days) */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* Pending Leave Requests */}
          <div className="bg-[#141520] border border-[#25273a] rounded-xl p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-white">Pending Leave Requests</h3>
              <Link to="/dashboard/hr/leave" className="text-[11px] text-[#a98ae8] hover:underline">
                View All →
              </Link>
            </div>

            {pendingLeaves.length === 0 ? (
              <p className="text-xs text-slate-500 py-6 text-center">
                No pending leave requests. All caught up!
              </p>
            ) : (
              <div className="space-y-2.5">
                {pendingLeaves.slice(0, 6).map((lv) => (
                  <div
                    key={lv.id}
                    className="p-3 rounded-lg bg-[#101116] border border-[#25273a] flex items-start justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-semibold text-white truncate">{lv.user_name}</span>
                        <span className="px-2 py-0.5 rounded-full text-[10px] bg-blue-500/15 text-blue-300 border border-blue-500/30">
                          {lv.leave_type}
                        </span>
                      </div>
                      <p className="text-[11px] font-mono text-slate-400 mt-0.5">
                        {lv.start_date} → {lv.end_date}
                      </p>
                      <p className="text-[11px] text-slate-400 mt-1 line-clamp-2">{lv.reason}</p>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={decideLeaveMutation.isPending}
                        onClick={() => decideLeaveMutation.mutate({ leaveId: lv.id, decision: 'Approved' })}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold disabled:opacity-50"
                        title="Approve Leave"
                      >
                        <Check className="w-3 h-3" />
                        <span>Approve</span>
                      </button>
                      <button
                        type="button"
                        disabled={decideLeaveMutation.isPending}
                        onClick={() => decideLeaveMutation.mutate({ leaveId: lv.id, decision: 'Rejected' })}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-rose-600/80 hover:bg-rose-500 text-white text-[11px] font-semibold disabled:opacity-50"
                        title="Reject Leave"
                      >
                        <X className="w-3 h-3" />
                        <span>Reject</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* New Hires (Last 30 Days) */}
          <div className="bg-[#141520] border border-[#25273a] rounded-xl p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-white">New Hires (Last 30 Days)</h3>
              <Link to="/dashboard/hr/people" className="text-[11px] text-[#a98ae8] hover:underline">
                People Directory →
              </Link>
            </div>

            {newHires.length === 0 ? (
              <p className="text-xs text-slate-500 py-6 text-center">
                No new employees onboarded in the last 30 days.
              </p>
            ) : (
              <div className="space-y-2">
                {newHires.slice(0, 8).map((u) => (
                  <div
                    key={u.id}
                    className="px-3 py-2.5 rounded-lg bg-[#101116] border border-[#25273a] flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-white truncate">{u.name}</div>
                      <div className="text-[11px] text-slate-400 truncate">{u.email}</div>
                    </div>
                    <div className="text-right shrink-0">
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[#a98ae8]/15 text-[#d1beff] border border-[#a98ae8]/30">
                        {u.role}
                      </span>
                      <div className="text-[10px] text-slate-500 font-mono mt-0.5">
                        {new Date(u.created_at).toLocaleDateString()}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Add Employee / Bulk Import Modal */}
      {importModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="w-full max-w-md bg-[#141520] border border-[#25273a] rounded-xl shadow-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-[#25273a] flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Upload className="w-4 h-4 text-[#a98ae8]" />
                <h3 className="text-sm font-semibold text-white">Add Employees (Bulk CSV / Excel Import)</h3>
              </div>
              <button
                type="button"
                onClick={() => setImportModalOpen(false)}
                className="text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <p className="text-xs text-slate-400">
                  Upload a CSV or Excel (<code className="text-slate-200">.xlsx</code>) file with columns{' '}
                  <code className="text-slate-200">name, email, phone, role, temp_password</code>. If{' '}
                  <code className="text-slate-200">temp_password</code> is left blank, a temporary password is auto-generated. New employees must set a new password on their first login.
                </p>
              </div>
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => void adminUsersBulkAPI.downloadTemplateXlsx()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0d0e17] border border-[#25273a] hover:border-[#a98ae8] text-[11px] font-medium text-[#d1beff]"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download Excel Template (.xlsx with temp_password)
                </button>
              </div>
              <input
                ref={fileInputRef}
                type="file"
                accept=".csv,.xlsx,.xls"
                onChange={(e) => setSelectedFile(e.target.files?.[0] || null)}
                className="block w-full text-xs text-slate-300 file:mr-3 file:py-1.5 file:px-3 file:rounded-md file:border-0 file:bg-[#25273a] file:text-slate-200 hover:file:bg-[#a98ae8] hover:file:text-white"
              />
              {importResult && (
                <div className="p-3 rounded-lg bg-[#101116] border border-[#25273a] text-xs space-y-2">
                  <div className="flex items-center gap-3">
                    <span className="text-emerald-300 font-semibold">Created: {importResult.success_count}</span>
                    {importResult.failed_count > 0 && (
                      <span className="text-rose-300 font-semibold">Failed: {importResult.failed_count}</span>
                    )}
                  </div>
                  {importResult.credentials && importResult.credentials.length > 0 && (
                    <div className="max-h-40 overflow-y-auto border border-[#25273a] rounded-md divide-y divide-[#25273a]">
                      {importResult.credentials.map((c) => (
                        <div key={c.email} className="px-2.5 py-1.5 flex items-center justify-between gap-2 text-[11px]">
                          <div className="min-w-0">
                            <div className="text-white font-medium truncate">{c.name}</div>
                            <div className="text-slate-400 truncate">{c.email}</div>
                          </div>
                          <span className="px-2 py-0.5 rounded bg-[#a98ae8]/15 text-[#e6dcff] font-mono shrink-0">
                            {c.temp_password}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                  {importResult.errors.slice(0, 3).map((err, idx) => (
                    <div key={idx} className="text-[11px] text-rose-400">{err}</div>
                  ))}
                </div>
              )}
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setImportModalOpen(false)}
                  className="px-3.5 py-2 rounded-md bg-[#101116] border border-[#25273a] text-slate-300 text-xs"
                >
                  Close
                </button>
                <button
                  type="button"
                  disabled={!selectedFile || bulkImportMutation.isPending}
                  onClick={() => selectedFile && bulkImportMutation.mutate(selectedFile)}
                  className="px-4 py-2 rounded-md bg-[#a98ae8] hover:bg-[#9a78e0] text-white text-xs font-semibold disabled:opacity-50"
                >
                  {bulkImportMutation.isPending ? 'Importing...' : 'Upload & Import'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </DashboardLayout>
  );
}
