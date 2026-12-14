import React from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  Award,
  BarChart3,
  Bell,
  BookOpen,
  Calendar,
  Camera,
  CheckCheck,
  Clock,
  FileText,
  LayoutDashboard,
  ListChecks,
  LogOut,
  MessageSquare,
  Moon,
  Network,
  Search,
  SlidersHorizontal,
  Sparkles,
  User as UserIcon,
  UserPlus,
  Users,
  UsersRound,
  ArrowLeftRight,
} from 'lucide-react';
import CommandPaletteModal from '../components/CommandPaletteModal';
import { EodCheckOutModal, MorningCheckInModal } from '../components/DailyLogModals';

interface HRNavItem {
  label: string;
  to: string;
  icon: React.ComponentType<{ className?: string }>;
  matchPaths?: string[];
}

interface HRNavSection {
  title: string;
  items: HRNavItem[];
}

const HR_NAV_SECTIONS: HRNavSection[] = [
  {
    title: 'OVERVIEW',
    items: [
      {
        label: 'HR Dashboard',
        to: '/dashboard/hr',
        icon: LayoutDashboard,
        matchPaths: ['/dashboard/hr'],
      },
      {
        label: 'Unified Calendar',
        to: '/dashboard/calendar',
        icon: Calendar,
        matchPaths: ['/dashboard/calendar'],
      },
    ],
  },
  {
    title: 'WORKFORCE',
    items: [
      {
        label: 'People & Onboarding',
        to: '/dashboard/hr/people',
        icon: Users,
        matchPaths: ['/dashboard/hr/people'],
      },
      {
        label: 'Teams',
        to: '/dashboard/hr/teams',
        icon: UsersRound,
        matchPaths: ['/dashboard/hr/teams'],
      },
      {
        label: 'Org Attendance',
        to: '/dashboard/hr/attendance',
        icon: Clock,
        matchPaths: ['/dashboard/hr/attendance'],
      },
      {
        label: 'Leave Approvals',
        to: '/dashboard/hr/leave',
        icon: Calendar,
        matchPaths: ['/dashboard/hr/leave'],
      },
    ],
  },
  {
    title: 'PERFORMANCE & ORG',
    items: [
      {
        label: 'KPI Monitoring',
        to: '/dashboard/hr/kpi',
        icon: Award,
        matchPaths: ['/dashboard/hr/kpi', '/dashboard/hr/kpi-settings'],
      },
      {
        label: 'Reporting Hierarchy',
        to: '/dashboard/hr/hierarchy',
        icon: Network,
        matchPaths: ['/dashboard/hr/hierarchy'],
      },
      {
        label: 'HR Reports',
        to: '/dashboard/hr/reports',
        icon: BarChart3,
        matchPaths: ['/dashboard/hr/reports'],
      },
    ],
  },
  {
    title: 'COMPANY FEED',
    items: [
      {
        label: 'Documents & Learning',
        to: '/dashboard/documents',
        icon: FileText,
        matchPaths: ['/dashboard/documents', '/dashboard/learning'],
      },
      {
        label: 'My Moments',
        to: '/dashboard/collaboration/moments',
        icon: Camera,
        matchPaths: ['/dashboard/collaboration/moments'],
      },
      {
        label: 'Spotlight',
        to: '/dashboard/collaboration/spotlight',
        icon: Sparkles,
        matchPaths: ['/dashboard/collaboration/spotlight'],
      },
      {
        label: 'Team Connect',
        to: '/dashboard/collaboration/team-connect',
        icon: MessageSquare,
        matchPaths: ['/dashboard/collaboration/team-connect'],
      },
    ],
  },
];

export interface HRPortalLayoutProps {
  children: React.ReactNode;
  resolvedTitle: string;
  displayName: string;
  displayEmail: string;
  initials: string;
  activeRole: string;
  unreadCount: number;
  notifications: Array<{
    id: string;
    title: string;
    message?: string | null;
    is_read?: boolean;
    action_url?: string | null;
    entity_type?: string | null;
    entity_id?: string | null;
    created_at?: string | null;
  }>;
  notifOpen: boolean;
  setNotifOpen: React.Dispatch<React.SetStateAction<boolean>>;
  userMenuOpen: boolean;
  setUserMenuOpen: React.Dispatch<React.SetStateAction<boolean>>;
  cmdOpen: boolean;
  setCmdOpen: React.Dispatch<React.SetStateAction<boolean>>;
  checkOutOpen: boolean;
  setCheckOutOpen: React.Dispatch<React.SetStateAction<boolean>>;
  todayLog: {
    status?: string;
    tasks_completed_today?: number;
    logged_hours_today?: number;
    total_hours?: number;
  } | null;
  checkInTimeFormatted: string | null;
  shouldPromptCheckIn: boolean;
  onOpenCheckIn: () => void;
  onDismissCheckIn: () => void;
  onCheckInSuccess: () => void;
  onCheckOutSuccess: () => void;
  onMarkAllRead: () => Promise<void>;
  onMarkOneRead: (id: string) => Promise<void>;
  onLogout: () => Promise<void>;
}

export default function HRPortalLayout({
  children,
  resolvedTitle,
  displayName,
  displayEmail,
  initials,
  activeRole,
  unreadCount,
  notifications,
  notifOpen,
  setNotifOpen,
  userMenuOpen,
  setUserMenuOpen,
  cmdOpen,
  setCmdOpen,
  checkOutOpen,
  setCheckOutOpen,
  todayLog,
  checkInTimeFormatted,
  shouldPromptCheckIn,
  onOpenCheckIn,
  onDismissCheckIn,
  onCheckInSuccess,
  onCheckOutSuccess,
  onMarkAllRead,
  onMarkOneRead,
  onLogout,
}: HRPortalLayoutProps) {
  const location = useLocation();
  const navigate = useNavigate();

  const isNavItemActive = (item: HRNavItem) => {
    const currentFull = `${location.pathname}${location.search}`;
    if (item.to.includes('?')) {
      return currentFull === item.to;
    }
    if (item.matchPaths?.includes(location.pathname) && !location.search) {
      return true;
    }
    return currentFull === item.to;
  };

  return (
    <div className="min-h-screen bg-[#0d0e17] text-slate-100 font-sans flex">
      {/* Dedicated Standalone HR Portal Sidebar (260px) */}
      <aside className="fixed inset-y-0 left-0 w-[260px] bg-[#141520] border-r border-[#25273a] flex flex-col z-40">
        {/* Distinct HR Portal Brand Header */}
        <div className="h-16 px-4 border-b border-[#25273a] flex items-center justify-between gap-2 bg-gradient-to-r from-[#1a1830] via-[#141520] to-[#141520]">
          <Link to="/dashboard/hr" className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-gradient-to-br from-[#a98ae8] to-emerald-500 flex items-center justify-center text-[#0d0e17] shadow-lg shadow-[#a98ae8]/20 shrink-0">
              <Users className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="text-sm font-bold tracking-tight text-white truncate">
                  QUADE HR
                </span>
                <span className="px-1.5 py-0.5 rounded bg-[#a98ae8]/15 border border-[#a98ae8]/35 text-[9px] font-bold uppercase tracking-wider text-[#d1beff]">
                  Portal
                </span>
              </div>
              <div className="text-[11px] text-slate-400 truncate">
                People &amp; Operations
              </div>
            </div>
          </Link>
        </div>

        {/* Grouped HR Navigation */}
        <nav className="flex-1 overflow-y-auto py-4 px-3 space-y-5">
          {HR_NAV_SECTIONS.map((section) => (
            <div key={section.title}>
              <div className="px-2.5 mb-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-500">
                {section.title}
              </div>
              <div className="space-y-0.5">
                {section.items.map((item) => {
                  const Icon = item.icon;
                  const active = isNavItemActive(item);
                  return (
                    <Link
                      key={item.to}
                      to={item.to}
                      className={`group relative flex items-center gap-2.5 px-3 py-2 rounded-lg text-[13px] font-medium transition-all ${
                        active
                          ? 'bg-[#a98ae8]/15 text-[#e6dcff] border border-[#a98ae8]/30 shadow-sm'
                          : 'text-slate-400 hover:text-slate-100 hover:bg-[#1c1e2e] border border-transparent'
                      }`}
                    >
                      {active && (
                        <span className="absolute left-0 top-1.5 bottom-1.5 w-1 rounded-r bg-[#a98ae8]" />
                      )}
                      <Icon
                        className={`w-4 h-4 shrink-0 ${
                          active ? 'text-[#a98ae8]' : 'text-slate-500 group-hover:text-slate-300'
                        }`}
                      />
                      <span className="truncate">{item.label}</span>
                    </Link>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        {/* Compact HR Daily Attendance Widget */}
        <div className="mx-3 mb-3 p-2.5 rounded-lg bg-[#0d0e17] border border-[#25273a] space-y-1">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-[#a98ae8] flex items-center gap-1">
              <Clock className="w-3 h-3" /> Today&apos;s Log
            </span>
            <span
              className={`text-[10px] px-1.5 py-0.5 rounded font-medium ${
                todayLog?.status === 'Completed'
                  ? 'bg-emerald-500/10 text-emerald-400'
                  : todayLog
                  ? 'bg-[#a98ae8]/15 text-[#d1beff]'
                  : 'bg-amber-500/10 text-amber-400'
              }`}
            >
              {todayLog?.status || 'Pending'}
            </span>
          </div>
          {todayLog ? (
            <div className="text-[11px] text-slate-400 leading-snug">
              In at <span className="font-mono text-slate-200">{checkInTimeFormatted || 'Today'}</span> ·{' '}
              <span className="text-slate-200">{todayLog.tasks_completed_today ?? 0}</span> tasks ·{' '}
              <span className="font-mono text-slate-200">
                {(todayLog.logged_hours_today || todayLog.total_hours || 0).toFixed(1)}h
              </span>
            </div>
          ) : (
            <button
              type="button"
              onClick={onOpenCheckIn}
              className="w-full mt-1 py-1 rounded-md bg-[#a98ae8]/20 hover:bg-[#a98ae8]/30 text-[#e6dcff] border border-[#a98ae8]/30 text-[11px] font-medium transition-colors"
            >
              Log My Day
            </button>
          )}
        </div>

        {/* HR Sidebar Footer */}
        <div className="px-4 py-3 border-t border-[#25273a] bg-[#11121c] text-xs text-slate-400">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate font-medium text-slate-200">{displayName}</span>
            <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 text-[10px] font-medium shrink-0">
              HR Active
            </span>
          </div>
          {displayEmail && <div className="truncate text-[11px] text-slate-500 mt-0.5">{displayEmail}</div>}
        </div>
      </aside>

      {/* Main HR Workspace Column */}
      <div className="flex-1 ml-[260px] flex flex-col min-w-0">
        {/* Dedicated HR Portal Top Navigation Bar */}
        <header className="sticky top-0 z-30 h-16 bg-[#141520]/95 backdrop-blur border-b border-[#25273a] px-6 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <span className="hidden md:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#a98ae8]/15 border border-[#a98ae8]/30 text-[11px] font-semibold text-[#d1beff] shrink-0">
              <Users className="w-3 h-3 text-[#a98ae8]" />
              HR Portal
            </span>
            <span className="hidden md:inline text-slate-600">/</span>
            <h1 className="text-base font-semibold tracking-tight text-white truncate">
              {resolvedTitle}
            </h1>
          </div>

          <div className="flex items-center gap-2.5 relative">
            {/* Quick Add Employee Shortcut */}
            <Link
              to="/dashboard/hr/people"
              className="hidden lg:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#a98ae8] hover:bg-[#9b7ae0] text-[#0d0e17] text-xs font-semibold transition-colors"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>People Directory</span>
            </Link>

            {/* Quick Command Palette Trigger (Ctrl+K) */}
            <button
              type="button"
              onClick={() => setCmdOpen(true)}
              className="hidden sm:inline-flex items-center gap-2 px-2.5 py-1.5 rounded-lg border border-[#25273a] bg-[#0d0e17] text-xs text-slate-400 hover:text-white hover:border-[#393c57] transition-colors"
              title="Open Command Palette (Ctrl+K)"
            >
              <Search className="w-3.5 h-3.5 text-slate-400" />
              <span>Search</span>
              <kbd className="px-1 py-0.5 rounded bg-[#1d1f30] text-[10px] font-mono text-slate-300">
                Ctrl+K
              </kbd>
            </button>

            {/* Notification Bell */}
            <div className="relative">
              <button
                type="button"
                aria-label="Notifications"
                onClick={() => {
                  setNotifOpen((prev) => !prev);
                  setUserMenuOpen(false);
                }}
                className="relative p-2 rounded-lg border border-[#25273a] bg-[#0d0e17] text-slate-300 hover:text-white hover:border-[#393c57] transition-colors focus:outline-none focus:ring-2 focus:ring-[#a98ae8]"
              >
                <Bell className="w-4 h-4" />
                {unreadCount > 0 && (
                  <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-red-500 text-white text-[10px] font-semibold flex items-center justify-center">
                    {unreadCount > 99 ? '99+' : unreadCount}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div className="absolute right-0 mt-2 w-80 bg-[#141520] border border-[#25273a] rounded-xl shadow-2xl z-50 overflow-hidden">
                  <div className="px-4 py-2.5 border-b border-[#25273a] flex items-center justify-between">
                    <span className="text-xs font-semibold text-white uppercase tracking-wider">
                      HR Notifications
                    </span>
                    <button
                      type="button"
                      onClick={onMarkAllRead}
                      className="text-xs text-[#a98ae8] hover:text-[#cbb5f5] inline-flex items-center gap-1"
                    >
                      <CheckCheck className="w-3.5 h-3.5" />
                      Mark all read
                    </button>
                  </div>
                  <div className="max-h-72 overflow-y-auto divide-y divide-[#25273a]">
                    {notifications.length === 0 ? (
                      <div className="p-4 text-xs text-slate-400 text-center">
                        No notifications yet.
                      </div>
                    ) : (
                      notifications.map((n) => (
                        <button
                          key={n.id}
                          type="button"
                          onClick={async () => {
                            await onMarkOneRead(n.id);
                            if (n.action_url) {
                              navigate(n.action_url);
                            }
                          }}
                          className={`w-full text-left px-4 py-2.5 hover:bg-[#1c1e2e] transition-colors ${
                            n.is_read ? 'bg-black/20' : 'bg-[#a98ae8]/5'
                          }`}
                        >
                          <div className={`text-xs truncate flex items-center gap-1.5 ${n.is_read ? 'font-medium text-slate-300' : 'font-semibold text-white'}`}>
                            {!n.is_read && (
                              <span className="w-1.5 h-1.5 rounded-full bg-[#a98ae8] shrink-0" />
                            )}
                            <span className="truncate">{n.title}</span>
                          </div>
                          {n.message && (
                            <div className={`text-[11px] mt-0.5 line-clamp-2 ${n.is_read ? 'text-slate-500' : 'text-slate-400'}`}>
                              {n.message}
                            </div>
                          )}
                          {n.created_at && !Number.isNaN(new Date(n.created_at).getTime()) && (
                            <div className="text-[10px] text-slate-500 mt-1">
                              {new Date(n.created_at).toLocaleString('en-IN', {
                                day: '2-digit', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit',
                              })}{n.is_read ? ' · Read' : ' · Unread'}
                            </div>
                          )}
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* User Profile Dropdown (My Profile renders inline below topbar) */}
            <div className="relative">
              <button
                type="button"
                aria-label="User menu"
                onClick={() => {
                  setUserMenuOpen((prev) => !prev);
                  setNotifOpen(false);
                }}
                className="flex items-center gap-2 pl-2 pr-3 py-1.5 rounded-lg border border-[#25273a] bg-[#0d0e17] hover:border-[#393c57] transition-colors focus:outline-none focus:ring-2 focus:ring-[#a98ae8]"
              >
                <div className="w-6 h-6 rounded-md bg-gradient-to-br from-[#a98ae8] to-emerald-500 text-[#0d0e17] text-xs font-bold flex items-center justify-center">
                  {initials}
                </div>
                <span className="text-xs font-medium text-slate-200 max-w-[120px] truncate">
                  {displayName}
                </span>
              </button>

              {userMenuOpen && (
                <div className="absolute right-0 mt-2 w-56 bg-[#141520] border border-[#25273a] rounded-xl shadow-2xl z-50 py-1">
                  <div className="px-3.5 py-2.5 border-b border-[#25273a]">
                    <div className="text-xs font-semibold text-white truncate">{displayName}</div>
                    <div className="text-[11px] text-slate-400 truncate">{displayEmail}</div>
                    <div className="mt-1 inline-flex items-center px-1.5 py-0.5 rounded bg-[#a98ae8]/15 text-[#d1beff] text-[10px] font-semibold">
                      HR Manager Portal
                    </div>
                  </div>
                  <Link
                    to="/dashboard/hr"
                    onClick={() => setUserMenuOpen(false)}
                    className="flex items-center gap-2 px-3.5 py-2 text-xs text-slate-300 hover:bg-[#1c1e2e] hover:text-white"
                  >
                    <LayoutDashboard className="w-3.5 h-3.5 text-[#a98ae8]" />
                    HR Dashboard
                  </Link>
                  <Link
                    to="/dashboard/profile"
                    onClick={() => setUserMenuOpen(false)}
                    className="flex items-center gap-2 px-3.5 py-2 text-xs text-slate-300 hover:bg-[#1c1e2e] hover:text-white"
                  >
                    <UserIcon className="w-3.5 h-3.5 text-slate-400" />
                    My Profile
                  </Link>
                  <Link
                    to="/auth/select-role"
                    onClick={() => setUserMenuOpen(false)}
                    className="flex items-center gap-2 px-3.5 py-2 text-xs text-slate-300 hover:bg-[#1c1e2e] hover:text-white"
                  >
                    <ArrowLeftRight className="w-3.5 h-3.5 text-slate-400" />
                    Switch Role
                  </Link>
                  <div className="my-1 border-t border-[#25273a]" />
                  <button
                    type="button"
                    onClick={onLogout}
                    className="w-full flex items-center gap-2 px-3.5 py-2 text-xs text-red-400 hover:bg-red-500/10"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    Sign Out
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Main Content Canvas */}
        <main className="flex-1 p-6 min-w-0">{children}</main>
      </div>

      {/* Command Palette (Ctrl+K) */}
      <CommandPaletteModal
        open={cmdOpen}
        onOpenChange={setCmdOpen}
        role={activeRole}
        onOpenCheckOut={() => setCheckOutOpen(true)}
      />

      {/* Daily Log Check-In & Check-Out Modals */}
      <MorningCheckInModal
        open={shouldPromptCheckIn}
        userName={displayName}
        onDismiss={onDismissCheckIn}
        onSuccess={onCheckInSuccess}
      />
      <EodCheckOutModal
        open={checkOutOpen}
        onClose={() => setCheckOutOpen(false)}
        onSuccess={onCheckOutSuccess}
      />
    </div>
  );
}
