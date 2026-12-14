import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  ArrowRight,
  Briefcase,
  Building2,
  ClipboardCheck,
  Crown,
  Layers,
  Loader2,
  LogOut,
  Shield,
  Users,
  Wrench,
} from 'lucide-react';
import { authAPI, tokenManager } from '../../lib/api';

interface PortalRoleCard {
  id: string;
  label: string;
  subtitle: string;
  icon: React.ComponentType<{ className?: string }>;
  iconBg: string;
}

const PORTAL_CARDS: Record<string, PortalRoleCard> = {
  ADMIN: {
    id: 'ADMIN',
    label: 'Admin',
    subtitle: 'Project operations, work orders, QC oversight, and executive analytics.',
    icon: Shield,
    iconBg: 'bg-violet-100 text-violet-700',
  },
  HR: {
    id: 'HR',
    label: 'HR',
    subtitle: 'Dedicated HR portal for People, Attendance, Leave, KPIs, and Reporting Hierarchy.',
    icon: Users,
    iconBg: 'bg-amber-100 text-amber-700',
  },
  PROJECT_MANAGER: {
    id: 'PROJECT_MANAGER',
    label: 'Project Manager',
    subtitle: 'Manage schedules, team allocations, and client milestones.',
    icon: Briefcase,
    iconBg: 'bg-indigo-100 text-indigo-700',
  },
  PRODUCT_ENGINEER: {
    id: 'PRODUCT_ENGINEER',
    label: 'Product Engineer',
    subtitle: 'Review project intakes, estimate hours, and launch builds.',
    icon: Layers,
    iconBg: 'bg-purple-100 text-purple-700',
  },
  TEAM_LEAD: {
    id: 'TEAM_LEAD',
    label: 'Team Lead',
    subtitle: 'Coordinate engineering squads, work orders, and daily plans.',
    icon: Crown,
    iconBg: 'bg-blue-100 text-blue-700',
  },
  ENGINEER: {
    id: 'ENGINEER',
    label: 'Engineer',
    subtitle: 'Execute assigned millwork work orders, timers, and shop drawings.',
    icon: Wrench,
    iconBg: 'bg-cyan-100 text-cyan-700',
  },
  QC: {
    id: 'QC',
    label: 'QC',
    subtitle: 'Inspect drawings, run QC checklists, and issue approvals or redlines.',
    icon: ClipboardCheck,
    iconBg: 'bg-emerald-100 text-emerald-700',
  },
  QC_REVIEWER: {
    id: 'QC_REVIEWER',
    label: 'QC Reviewer',
    subtitle: 'Inspect drawings, run QC checklists, and issue approvals or redlines.',
    icon: ClipboardCheck,
    iconBg: 'bg-emerald-100 text-emerald-700',
  },
  CLIENT: {
    id: 'CLIENT',
    label: 'Client',
    subtitle: 'Submit projects, track progress, and view company Spotlight updates.',
    icon: Building2,
    iconBg: 'bg-sky-100 text-sky-700',
  },
};

function getCardMeta(roleId: string): PortalRoleCard {
  const key = roleId.trim().toUpperCase();
  if (PORTAL_CARDS[key]) return PORTAL_CARDS[key];
  return {
    id: key,
    label: key.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
    subtitle: 'Enter your assigned QUADE CONNECT workspace.',
    icon: Layers,
    iconBg: 'bg-slate-100 text-slate-700',
  };
}

export default function RoleSelectionPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [switchingRole, setSwitchingRole] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!tokenManager.get()) {
      navigate('/auth/login', { replace: true });
    }
  }, [navigate]);

  const { data: me, isLoading, error } = useQuery({
    queryKey: ['auth', 'me'],
    queryFn: () => authAPI.me(),
    retry: false,
  });

  const authorizedRoles = useMemo(() => {
    if (!me) return [];
    if (Array.isArray(me.roles) && me.roles.length > 0) return me.roles;
    return me.role ? [me.role] : [];
  }, [me]);

  const handleSelectRole = async (roleId: string) => {
    setErrorMsg(null);
    setSwitchingRole(roleId);
    try {
      const res = await authAPI.switchRole(roleId);
      tokenManager.set(res.access_token);
      if (res.refresh_token) {
        tokenManager.setRefresh(res.refresh_token);
      }
      tokenManager.setUserRole(res.role);
      if (me?.name) {
        tokenManager.setUserName(me.name);
      }
      queryClient.clear();
      navigate(res.dashboard_url || (res.role.toUpperCase() === 'HR' ? '/dashboard/hr' : '/dashboard/admin'), {
        replace: true,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to switch role portal.');
    } finally {
      setSwitchingRole(null);
    }
  };

  const handleSignOut = async () => {
    try {
      await authAPI.logout();
    } catch {
      // Ignore logout network error
    }
    tokenManager.clearAll();
    queryClient.clear();
    navigate('/auth/login', { replace: true });
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col items-center justify-center px-4 py-10">
      <div className="w-full max-w-4xl space-y-6">
        {/* Light-Mode Portal Header */}
        <div className="flex flex-wrap items-center justify-between gap-4 bg-white border border-slate-200 rounded-2xl px-6 py-5 shadow-sm">
          <div className="flex items-center gap-3.5">
            <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-violet-600 to-indigo-600 flex items-center justify-center text-white shadow-sm">
              <Layers className="w-5 h-5" />
            </div>
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-widest text-violet-600">
                QUADE CONNECT · Portal Selection
              </p>
              <h1 className="text-lg font-bold text-slate-900">
                {me ? `Welcome, ${me.name}` : 'Choose Your Workspace Portal'}
              </h1>
              {me?.email && <p className="text-xs text-slate-500">{me.email}</p>}
            </div>
          </div>

          <button
            type="button"
            onClick={() => void handleSignOut()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-100 hover:bg-rose-50 border border-slate-200 hover:border-rose-200 text-xs font-semibold text-slate-700 hover:text-rose-600 transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Sign Out</span>
          </button>
        </div>

        {(error || errorMsg) && (
          <div className="flex items-center gap-2.5 p-4 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{errorMsg || (error as Error).message}</span>
          </div>
        )}

        {/* Role Cards Grid */}
        <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-sm space-y-5">
          <div>
            <h2 className="text-sm font-bold text-slate-900">Select Your Authorized Portal</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Choose a role assigned to your account to continue into its dedicated dashboard.
            </p>
          </div>

          {isLoading ? (
            <div className="py-14 flex flex-col items-center justify-center gap-3 text-xs text-slate-500">
              <Loader2 className="w-6 h-6 text-violet-600 animate-spin" />
              <span>Loading your portals...</span>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {authorizedRoles.map((roleId) => {
                const meta = getCardMeta(roleId);
                const Icon = meta.icon;
                const isBusy = switchingRole === roleId;
                return (
                  <button
                    key={roleId}
                    type="button"
                    disabled={switchingRole !== null}
                    onClick={() => void handleSelectRole(roleId)}
                    className="group text-left rounded-xl border border-slate-200 hover:border-violet-400 bg-white hover:bg-violet-50/40 p-5 shadow-xs hover:shadow-md transition-all flex flex-col justify-between gap-4 disabled:opacity-60"
                  >
                    <div className="space-y-3">
                      <div className={`w-11 h-11 rounded-xl flex items-center justify-center ${meta.iconBg}`}>
                        <Icon className="w-5 h-5" />
                      </div>
                      <div>
                        <h3 className="text-sm font-bold text-slate-900">{meta.label}</h3>
                        <p className="text-[11px] font-mono text-slate-400 mt-0.5">{meta.id}</p>
                        <p className="text-xs text-slate-600 mt-2 leading-relaxed">{meta.subtitle}</p>
                      </div>
                    </div>

                    <div className="pt-3 border-t border-slate-100 flex items-center justify-between text-xs font-semibold text-violet-700 group-hover:text-violet-900">
                      <span>{isBusy ? 'Opening portal...' : `Enter ${meta.label} Portal`}</span>
                      {isBusy ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <ArrowRight className="w-4 h-4 group-hover:translate-x-0.5 transition-transform" />
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
