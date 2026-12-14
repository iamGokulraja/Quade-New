import React, { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Briefcase, CheckCircle2, Download, FileSpreadsheet, Pencil, Plus, Search, Trash2, Upload, Users, X } from 'lucide-react';
import DashboardLayout from '../../layouts/DashboardLayout';
import { adminUsersAPI, adminUsersBulkAPI, type AdminEmployeeRecord } from '../../lib/api';

const SAMPLE_TEMPLATE_CSV = `name,email,role,phone,temp_password
Aarav Sharma,aarav.sharma@quade.io,engineer,+919876543210,Quade@4821
Meera Nair,meera.nair@quade.io,qc,+919876543211,Quade@5932
Riya Patel,riya.patel@quade.io,hr,+919876543212,Quade@6043
`;

export default function PeoplePage() {
  const queryClient = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [searchQ, setSearchQ] = useState('');
  const [importOpen, setImportOpen] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [importResult, setImportResult] = useState<{
    success_count: number;
    failed_count: number;
    errors: string[];
    credentials?: Array<{ name: string; email: string; role: string; temp_password: string }>;
  } | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [editingUser, setEditingUser] = useState<AdminEmployeeRecord | null>(null);
  const [deletingUser, setDeletingUser] = useState<AdminEmployeeRecord | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [empCode, setEmpCode] = useState('');
  const [empDept, setEmpDept] = useState('');
  const [empDesig, setEmpDesig] = useState('');
  const [workSavedMsg, setWorkSavedMsg] = useState<string | null>(null);

  const { data: users = [], isLoading } = useQuery({
    queryKey: ['admin', 'users'],
    queryFn: () => adminUsersAPI.list(),
    staleTime: 15_000,
  });

  const bulkMutation = useMutation({
    mutationFn: (file: File) => adminUsersBulkAPI.bulkImport(file),
    onSuccess: (res) => {
      setImportError(null);
      setImportResult(res);
      setSelectedFile(null);
      void queryClient.invalidateQueries({ queryKey: ['admin', 'users'] });
    },
    onError: (err: Error) => {
      setImportError(err.message || 'Bulk import failed.');
    },
  });

  const workDetailsMutation = useMutation({
    mutationFn: () =>
      adminUsersAPI.updateWorkDetails(editingUser!.id, {
        employee_code: empCode.trim(),
        department: empDept.trim(),
        designation: empDesig.trim(),
      }),
    onSuccess: (updated) => {
      setWorkSavedMsg(`Updated HR work details for ${updated.name}.`);
      setEditingUser(null);
      void queryClient.invalidateQueries({ queryKey: ['admin', 'users'] });
      window.setTimeout(() => setWorkSavedMsg(null), 3500);
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (userId: string) => adminUsersAPI.deleteUser(userId),
    onSuccess: (res) => {
      setDeleteError(null);
      setDeletingUser(null);
      setWorkSavedMsg(`Permanently removed ${res.name} (${res.email}) from QUADE CONNECT.`);
      void queryClient.invalidateQueries({ queryKey: ['admin', 'users'] });
      void queryClient.invalidateQueries({ queryKey: ['hr', 'dashboard-summary'] });
      void queryClient.invalidateQueries({ queryKey: ['hierarchy'] });
      window.setTimeout(() => setWorkSavedMsg(null), 4000);
    },
    onError: (err: Error) => {
      setDeleteError(err.message || 'Could not permanently delete this person.');
    },
  });

  const openWorkDetailsModal = (u: AdminEmployeeRecord) => {
    setEditingUser(u);
    setEmpCode(u.employee_code || '');
    setEmpDept(u.department || '');
    setEmpDesig(u.designation || '');
  };

  const downloadTemplate = async () => {
    try {
      await adminUsersBulkAPI.downloadTemplateXlsx();
    } catch {
      const blob = new Blob([SAMPLE_TEMPLATE_CSV], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'quade_users_import_template.csv';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    }
  };

  const filteredUsers = users.filter((u) => {
    if (!searchQ.trim()) return true;
    const q = searchQ.toLowerCase();
    return (
      u.name.toLowerCase().includes(q) ||
      u.email.toLowerCase().includes(q) ||
      u.role.toLowerCase().includes(q)
    );
  });

  return (
    <DashboardLayout title="People Directory & Bulk Import">
      <div className="space-y-5">
        {/* Header */}
        <div className="bg-[#141520] border border-[#25273a] rounded-lg p-5 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-[#a98ae8]/15 border border-[#a98ae8]/30 flex items-center justify-center">
              <Users className="w-4 h-4 text-[#a98ae8]" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-slate-200">People Directory ({users.length})</h2>
              <p className="text-xs text-slate-400">
                Manage internal team members or bulk-onboard employees via CSV / Excel.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQ}
                onChange={(e) => setSearchQ(e.target.value)}
                placeholder="Filter by name, email, role..."
                className="pl-8 pr-3 py-1.5 rounded-md bg-[#101116] border border-[#25273a] text-xs text-slate-200 placeholder:text-slate-500 w-56"
              />
            </div>

            <button
              type="button"
              onClick={() => {
                setImportResult(null);
                setImportError(null);
                setSelectedFile(null);
                setImportOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#a98ae8] hover:bg-[#9a78e0] text-white text-xs font-semibold transition-colors"
            >
              <Plus className="w-4 h-4" />
              <span>Import Users</span>
            </button>
          </div>
        </div>

        {workSavedMsg && (
          <div className="flex items-center gap-2 p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-300">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{workSavedMsg}</span>
          </div>
        )}

        {/* Directory Table */}
        <div className="bg-[#141520] border border-[#25273a] rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-[#101116] border-b border-[#25273a] text-[11px] uppercase text-slate-400">
                  <th className="py-2.5 px-4">Name</th>
                  <th className="py-2.5 px-4">Email</th>
                  <th className="py-2.5 px-4">Role</th>
                  <th className="py-2.5 px-4">Work Details (HR)</th>
                  <th className="py-2.5 px-4 text-right">Status</th>
                  <th className="py-2.5 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#25273a]">
                {isLoading ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-slate-500">
                      Loading team directory...
                    </td>
                  </tr>
                ) : filteredUsers.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-slate-500">
                      No matching employees found.
                    </td>
                  </tr>
                ) : (
                  filteredUsers.map((u) => (
                    <tr key={u.id} className="hover:bg-slate-800/30">
                      <td className="py-2.5 px-4">
                        <div className="font-medium text-slate-200">{u.name}</div>
                        <div className="text-[10px] font-mono text-slate-500">{u.phone || '—'}</div>
                      </td>
                      <td className="py-2.5 px-4 text-slate-300">{u.email}</td>
                      <td className="py-2.5 px-4">
                        <span className="px-2 py-0.5 rounded bg-[#a98ae8]/15 border border-[#a98ae8]/30 text-[#a98ae8] text-[10px] font-semibold uppercase">
                          {u.role}
                        </span>
                      </td>
                      <td className="py-2.5 px-4 text-[11px] text-slate-300">
                        <div>
                          <span className="font-mono text-slate-400">{u.employee_code || 'No code'}</span>
                          {u.department ? ` · ${u.department}` : ''}
                        </div>
                        {u.designation && <div className="text-[10px] text-slate-500">{u.designation}</div>}
                      </td>
                      <td className="py-2.5 px-4 text-right">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-semibold uppercase ${
                            u.is_active
                              ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                              : 'bg-rose-500/15 text-rose-300 border border-rose-500/30'
                          }`}
                        >
                          {u.is_active ? 'Active' : 'Inactive'}
                        </span>
                      </td>
                      <td className="py-2.5 px-4 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openWorkDetailsModal(u)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#101116] border border-[#25273a] hover:border-[#a98ae8] text-[11px] text-slate-200"
                          >
                            <Pencil className="w-3 h-3 text-[#a98ae8]" />
                            <span>Work Details</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setDeleteError(null);
                              setDeletingUser(u);
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-rose-500/10 border border-rose-500/30 hover:bg-rose-600 hover:text-white text-[11px] text-rose-300 transition-colors"
                            title={`Permanently remove ${u.name}`}
                          >
                            <Trash2 className="w-3 h-3" />
                            <span>Remove</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Permanently Remove Person Confirmation Modal */}
      {deletingUser && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="w-full max-w-md bg-[#141520] border border-rose-500/40 rounded-xl shadow-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-[#25273a] flex items-center justify-between">
              <div className="flex items-center gap-2 text-rose-400">
                <AlertTriangle className="w-4 h-4" />
                <h3 className="text-sm font-semibold text-white">Permanently Remove Person</h3>
              </div>
              <button type="button" onClick={() => setDeletingUser(null)} className="text-slate-400 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4 text-xs">
              <p className="text-slate-300 leading-relaxed">
                Are you sure you want to <strong className="text-rose-300">permanently delete</strong>{' '}
                <strong className="text-white">{deletingUser.name}</strong> ({deletingUser.email}) from QUADE CONNECT?
                This completely removes their account and cannot be undone.
              </p>
              {deleteError && (
                <div className="p-2.5 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-300">
                  {deleteError}
                </div>
              )}
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setDeletingUser(null)}
                  className="px-3.5 py-2 rounded-md bg-[#101116] border border-[#25273a] text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={deleteMutation.isPending}
                  onClick={() => deleteMutation.mutate(deletingUser.id)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-rose-600 hover:bg-rose-500 text-white font-semibold disabled:opacity-50"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>{deleteMutation.isPending ? 'Removing...' : 'Delete Permanently'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Edit Employee Work Details Modal (HR Managed) */}
      {editingUser && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="w-full max-w-md bg-[#141520] border border-[#25273a] rounded-xl shadow-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-[#25273a] flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Briefcase className="w-4 h-4 text-[#a98ae8]" />
                <h3 className="text-sm font-semibold text-white">HR Work Details — {editingUser.name}</h3>
              </div>
              <button type="button" onClick={() => setEditingUser(null)} className="text-slate-400 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                workDetailsMutation.mutate();
              }}
              className="p-5 space-y-3.5"
            >
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Employee Code</label>
                <input
                  type="text"
                  value={empCode}
                  onChange={(e) => setEmpCode(e.target.value)}
                  placeholder="e.g., QC-EMP-014"
                  className="w-full rounded-md bg-[#101116] border border-[#25273a] px-3 py-2 text-xs text-white focus:outline-none focus:border-[#a98ae8]"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Department</label>
                <input
                  type="text"
                  value={empDept}
                  onChange={(e) => setEmpDept(e.target.value)}
                  placeholder="e.g., Millwork Engineering, Quality Control"
                  className="w-full rounded-md bg-[#101116] border border-[#25273a] px-3 py-2 text-xs text-white focus:outline-none focus:border-[#a98ae8]"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Designation</label>
                <input
                  type="text"
                  value={empDesig}
                  onChange={(e) => setEmpDesig(e.target.value)}
                  placeholder="e.g., Senior CAD Engineer"
                  className="w-full rounded-md bg-[#101116] border border-[#25273a] px-3 py-2 text-xs text-white focus:outline-none focus:border-[#a98ae8]"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingUser(null)}
                  className="px-3.5 py-2 rounded-md bg-[#101116] border border-[#25273a] text-slate-300 text-xs"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={workDetailsMutation.isPending}
                  className="px-4 py-2 rounded-md bg-[#a98ae8] hover:bg-[#9a78e0] text-white text-xs font-semibold disabled:opacity-50"
                >
                  {workDetailsMutation.isPending ? 'Saving...' : 'Save Work Details'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Bulk Import Modal (Dark Theme) */}
      {importOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="w-full max-w-lg bg-[#141520] border border-[#25273a] rounded-xl shadow-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-[#25273a] flex items-center justify-between">
              <div className="flex items-center gap-2">
                <FileSpreadsheet className="w-4 h-4 text-[#a98ae8]" />
                <h3 className="text-sm font-semibold text-slate-200">Bulk Import Users (CSV / Excel)</h3>
              </div>
              <button
                type="button"
                onClick={() => setImportOpen(false)}
                className="text-slate-400 hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
                <span>
                  Columns: <code className="text-slate-200">name, email, role, phone, temp_password</code>
                </span>
                <button
                  type="button"
                  onClick={() => void downloadTemplate()}
                  className="inline-flex items-center gap-1 text-[#a98ae8] hover:underline font-medium"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download Excel Template (.xlsx)
                </button>
              </div>
              <p className="text-[11px] text-slate-500">
                Include a temporary password in <code className="text-slate-300">temp_password</code> (or leave blank to auto-generate). New users will be required to set a new password on their first login.
              </p>

              <input
                ref={fileInputRef}
                type="file"
                accept=".csv,.xlsx,.xls"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) setSelectedFile(f);
                  e.target.value = '';
                }}
              />

              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragOver(true);
                }}
                onDragLeave={() => setDragOver(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragOver(false);
                  const f = e.dataTransfer.files?.[0];
                  if (f) setSelectedFile(f);
                }}
                onClick={() => fileInputRef.current?.click()}
                className={`p-8 rounded-lg border-2 border-dashed text-center cursor-pointer transition-colors ${
                  dragOver
                    ? 'border-[#a98ae8] bg-[#a98ae8]/10'
                    : 'border-[#25273a] bg-[#101116] hover:border-[#a98ae8]/60'
                }`}
              >
                <Upload className="w-6 h-6 text-[#a98ae8] mx-auto mb-2" />
                {selectedFile ? (
                  <p className="text-xs text-slate-200 font-medium">{selectedFile.name}</p>
                ) : (
                  <p className="text-xs text-slate-400">
                    Drag &amp; drop a <span className="text-slate-200 font-medium">.csv</span> or{' '}
                    <span className="text-slate-200 font-medium">.xlsx</span> file here, or click to browse
                  </p>
                )}
              </div>

              {importError && (
                <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300">
                  {importError}
                </div>
              )}

              {importResult && (
                <div className="p-3.5 rounded-lg bg-[#101116] border border-[#25273a] space-y-2.5 text-xs">
                  <div className="flex items-center gap-2 font-semibold text-emerald-300">
                    <CheckCircle2 className="w-4 h-4" />
                    <span>
                      Imported {importResult.success_count} user(s) · {importResult.failed_count} failed
                    </span>
                  </div>
                  {importResult.credentials && importResult.credentials.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="text-[11px] text-slate-400">
                        Temporary Login Credentials (users must change password on first login):
                      </div>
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
                    </div>
                  )}
                  {importResult.errors.length > 0 && (
                    <ul className="list-disc list-inside text-[11px] text-rose-300 space-y-0.5 max-h-28 overflow-y-auto">
                      {importResult.errors.map((e, i) => (
                        <li key={i}>{e}</li>
                      ))}
                    </ul>
                  )}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setImportOpen(false)}
                  className="px-3.5 py-2 rounded-md bg-[#101116] border border-[#25273a] text-slate-300 text-xs font-medium"
                >
                  Close
                </button>
                <button
                  type="button"
                  disabled={!selectedFile || bulkMutation.isPending}
                  onClick={() => selectedFile && bulkMutation.mutate(selectedFile)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-[#a98ae8] hover:bg-[#9a78e0] text-white text-xs font-semibold disabled:opacity-50"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>{bulkMutation.isPending ? 'Uploading...' : 'Upload & Import'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </DashboardLayout>
  );
}
