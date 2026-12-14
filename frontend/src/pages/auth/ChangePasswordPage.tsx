import React, { useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Eye, EyeOff, KeyRound, ShieldCheck, ArrowRight } from 'lucide-react';
import { authAPI, tokenManager } from '../../lib/api';

export default function ChangePasswordPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const navState = (location.state as { tempPassword?: string; roles?: string[] } | null) || null;

  const [currentPassword, setCurrentPassword] = useState(navState?.tempPassword || '');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const userName = tokenManager.getUserName() || 'Team Member';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!currentPassword.trim()) {
      setError('Please enter your temporary password.');
      return;
    }
    if (newPassword.length < 8) {
      setError('New password must be at least 8 characters long.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('New password and confirmation do not match.');
      return;
    }
    if (newPassword === currentPassword) {
      setError('New password must be different from your temporary password.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await authAPI.changePassword({
        current_password: currentPassword,
        new_password: newPassword,
      });

      const role = res.user?.role || tokenManager.getUserRole() || 'ENGINEER';
      const userRoles: string[] = Array.isArray((res as any).roles)
        ? (res as any).roles
        : [role];

      tokenManager.set(res.access_token);
      if ((res as any).refresh_token) tokenManager.setRefresh((res as any).refresh_token);
      tokenManager.setUserRole(role);
      if (res.user?.name) tokenManager.setUserName(res.user.name);

      // Route to Role Selection if multi-role, otherwise straight to their workspace
      if (userRoles.length > 1) {
        navigate('/auth/select-role', { replace: true });
      } else {
        const r = String(role).toUpperCase();
        if (r === 'HR') navigate('/dashboard/hr', { replace: true });
        else if (r === 'ADMIN') navigate('/dashboard/admin', { replace: true });
        else if (r === 'CLIENT') navigate('/dashboard/client', { replace: true });
        else if (r === 'QC' || r === 'QC_REVIEWER') navigate('/dashboard/qc', { replace: true });
        else if (r === 'PROJECT_MANAGER' || r === 'PM' || r === 'PRODUCT_ENGINEER' || r === 'TEAM_LEAD')
          navigate('/dashboard/product-engineer', { replace: true });
        else navigate('/dashboard/engineer', { replace: true });
      }
    } catch (err: any) {
      setError(err?.message || 'Could not update password. Please verify your temporary password.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#070b14] text-white flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-[#111C32] border border-slate-700/80 rounded-2xl shadow-2xl overflow-hidden">
        <div className="px-6 py-5 border-b border-slate-700/70 bg-gradient-to-r from-[#17243d] to-[#111C32]">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-blue-600/20 border border-blue-500/40 flex items-center justify-center text-blue-300">
              <KeyRound className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-base font-bold text-white">Set Your New Password</h1>
              <p className="text-xs text-slate-400">
                Welcome, {userName} · First-time login security step
              </p>
            </div>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          <div className="p-3 rounded-xl bg-blue-500/10 border border-blue-500/25 text-xs text-blue-200 flex items-start gap-2">
            <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-blue-300" />
            <span>
              Your account was onboarded with a temporary password. Please create a personal password (minimum 8 characters) to access your QUADE CONNECT workspace.
            </span>
          </div>

          {error && (
            <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/30 text-xs text-red-300">
              {error}
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Temporary Password
            </label>
            <div className="relative">
              <input
                type={showCurrent ? 'text' : 'password'}
                required
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                placeholder="Enter temporary password from HR"
                className="w-full px-3.5 py-2.5 pr-10 rounded-xl bg-[#0B1120] border border-slate-700 text-sm text-white focus:border-blue-500 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setShowCurrent((v) => !v)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
              >
                {showCurrent ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              New Password
            </label>
            <div className="relative">
              <input
                type={showNew ? 'text' : 'password'}
                required
                minLength={8}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Minimum 8 characters"
                className="w-full px-3.5 py-2.5 pr-10 rounded-xl bg-[#0B1120] border border-slate-700 text-sm text-white focus:border-blue-500 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setShowNew((v) => !v)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
              >
                {showNew ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Confirm New Password
            </label>
            <input
              type={showNew ? 'text' : 'password'}
              required
              minLength={8}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="Re-enter your new password"
              className="w-full px-3.5 py-2.5 rounded-xl bg-[#0B1120] border border-slate-700 text-sm text-white focus:border-blue-500 focus:outline-none"
            />
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full mt-2 inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-sm font-semibold shadow-lg shadow-blue-600/25 disabled:opacity-50 transition"
          >
            <span>{submitting ? 'Updating Password...' : 'Save New Password & Continue'}</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </form>
      </div>
    </div>
  );
}
