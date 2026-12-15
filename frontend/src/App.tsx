import React, { Suspense, lazy } from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import { tokenManager } from './lib/api';

const LandingPage = lazy(() => import('./pages/LandingPage'));
const LoginPage = lazy(() => import('./pages/auth/LoginPage'));
const RegisterPage = lazy(() => import('./pages/auth/RegisterPage'));
const OTPVerificationPage = lazy(() => import('./pages/auth/OTPVerificationPage'));
const RoleSelectionPage = lazy(() => import('./pages/auth/RoleSelectionPage'));
const ChangePasswordPage = lazy(() => import('./pages/auth/ChangePasswordPage'));
const AdminDashboard = lazy(() => import('./pages/dashboard/AdminDashboard'));
const AnalyticsDashboard = lazy(() => import('./pages/dashboard/AnalyticsDashboard'));
const ClientDashboard = lazy(() => import('./pages/dashboard/ClientDashboard'));
const PEDashboard = lazy(() => import('./pages/dashboard/PEDashboard'));
const EngineerDashboard = lazy(() => import('./pages/dashboard/EngineerDashboard'));
const QCDashboard = lazy(() => import('./pages/dashboard/QCDashboard'));
const ProjectWorkspace = lazy(() => import('./pages/dashboard/ProjectWorkspace'));
const WorkOrderDetailPage = lazy(() => import('./pages/dashboard/WorkOrderDetailPage'));
const EngineerWorkOrderDetail = lazy(() => import('./pages/dashboard/EngineerWorkOrderDetail'));
const EmployeeDashboard = lazy(() => import('./pages/dashboard/EmployeeDashboard'));
const CalendarPage = lazy(() => import('./pages/dashboard/CalendarPage'));
const LearningCenterPage = lazy(() => import('./pages/dashboard/LearningCenterPage'));
const DocumentsPage = lazy(() => import('./pages/dashboard/DocumentsPage'));
const QCFormulaSettingsPage = lazy(() => import('./pages/dashboard/QCFormulaSettingsPage'));
const HRTeamsPage = lazy(() => import('./pages/hr/HRTeamsPage'));
const QuadeAiPetChatbot = lazy(() => import('./components/QuadeAiPetChatbot'));
const HRDashboardPage = lazy(() => import('./pages/hr/HRDashboardPage'));
const AttendancePage = lazy(() => import('./pages/hr/AttendancePage'));
const LeavePage = lazy(() => import('./pages/hr/LeavePage'));
const HRKpiPage = lazy(() => import('./pages/hr/HRKpiPage'));
const KpiSettingsPage = lazy(() => import('./pages/hr/KpiSettingsPage'));
const TeamConnectPage = lazy(() => import('./pages/collaboration/TeamConnectPage'));
const SpotlightPage = lazy(() => import('./pages/collaboration/SpotlightPage'));
const MomentsPage = lazy(() => import('./pages/collaboration/MomentsPage'));
const DailyWorklogPage = lazy(() => import('./pages/hr/DailyWorklogPage'));
const HRReportsPage = lazy(() => import('./pages/hr/HRReportsPage'));
const PeoplePage = lazy(() => import('./pages/hr/PeoplePage'));
const HierarchyPage = lazy(() => import('./pages/hr/HierarchyPage'));
const ProfilePage = lazy(() => import('./pages/ProfilePage'));

function PageLoader() {
  return (
    <div className="min-h-screen bg-[#101116] text-slate-300 flex items-center justify-center">
      <div className="flex items-center gap-2.5 text-xs font-medium">
        <span className="w-2 h-2 rounded-full bg-indigo-500 animate-ping" />
        <span>Loading workspace...</span>
      </div>
    </div>
  );
}

export function resolveHomeRouteForRole(rawRole?: string | null): string {
  const role = (rawRole || '').trim().toLowerCase();
  if (role === 'client') return '/dashboard/client';
  if (role === 'hr') return '/dashboard/hr';
  if (role === 'engineer') return '/dashboard/engineer';
  if (role === 'user' || role === 'field' || role === 'sales' || role === 'finance') return '/dashboard/employee';
  if (role === 'qc' || role === 'qc_reviewer') return '/dashboard/qc';
  if (role === 'product_engineer' || role === 'team_lead' || role === 'pm' || role === 'project_manager') {
    return '/dashboard/product-engineer';
  }
  return '/dashboard/admin';
}

const INTERNAL_EMPLOYEE_ROLES = [
  'ADMIN',
  'HR',
  'PROJECT_MANAGER',
  'PRODUCT_ENGINEER',
  'TEAM_LEAD',
  'ENGINEER',
  'QC_REVIEWER',
  'OPERATIONS_HEAD',
  'FIELD',
  'FINANCE',
  'SALES',
  'USER',
];

const SPOTLIGHT_ALLOWED_ROLES = [...INTERNAL_EMPLOYEE_ROLES, 'CLIENT'];

const ROLE_ALIASES: Record<string, string[]> = {
  qc: ['qc', 'qc_reviewer'],
  qc_reviewer: ['qc', 'qc_reviewer'],
  pm: ['pm', 'project_manager'],
  project_manager: ['pm', 'project_manager'],
};

function ProtectedRoute({
  children,
  allowedRoles,
}: {
  children: React.ReactNode;
  allowedRoles?: string[];
}) {
  const token = tokenManager.get();
  if (!token) {
    return <Navigate to="/auth/login" replace />;
  }
  if (allowedRoles && allowedRoles.length > 0) {
    const role = (tokenManager.getUserRole() || '').trim().toLowerCase();
    const expandedAllowed = new Set<string>();
    allowedRoles.forEach((r) => {
      const low = r.trim().toLowerCase();
      expandedAllowed.add(low);
      (ROLE_ALIASES[low] || []).forEach((alias) => expandedAllowed.add(alias));
    });
    if (role && !expandedAllowed.has(role)) {
      return <Navigate to={resolveHomeRouteForRole(role)} replace />;
    }
  }
  return <>{children}</>;
}

function DashboardRedirect() {
  const role = tokenManager.getUserRole();
  return <Navigate to={resolveHomeRouteForRole(role)} replace />;
}

export default function App() {
  return (
    <Suspense fallback={<PageLoader />}>
      <Routes>
      {/* Public Landing & Marketing */}
      <Route path="/" element={<LandingPage />} />

      {/* Production Auth Flow */}
      <Route path="/auth/login" element={<LoginPage />} />
      <Route path="/auth/register" element={<RegisterPage />} />
      <Route path="/auth/verify-otp" element={<OTPVerificationPage />} />
      <Route
        path="/auth/select-role"
        element={
          <ProtectedRoute>
            <RoleSelectionPage />
          </ProtectedRoute>
        }
      />

      {/* Admin Dashboard (strictly guarded; Engineers redirect to /dashboard/engineer) */}
      <Route
        path="/auth/change-password"
        element={
          <ProtectedRoute>
            <ChangePasswordPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/dashboard/admin"
        element={
          <ProtectedRoute
            allowedRoles={[
              'admin',
              'operations_head',
              'finance',
              'product_engineer',
              'team_lead',
              'pm',
              'project_manager',
            ]}
          >
            <AdminDashboard />
          </ProtectedRoute>
        }
      />

      {/* Phase 7: Executive Analytics Hub (strictly Admin & Product Engineer only) */}
      <Route
        path="/dashboard/admin/analytics"
        element={
          <ProtectedRoute allowedRoles={['admin', 'product_engineer']}>
            <AnalyticsDashboard />
          </ProtectedRoute>
        }
      />

      {/* Product Engineer Command Center */}
      <Route
        path="/dashboard/product-engineer"
        element={
          <ProtectedRoute
            allowedRoles={[
              'admin',
              'product_engineer',
              'team_lead',
              'pm',
              'project_manager',
            ]}
          >
            <PEDashboard />
          </ProtectedRoute>
        }
      />

      {/* Engineer Dashboard */}
      <Route
        path="/dashboard/engineer"
        element={
          <ProtectedRoute
            allowedRoles={[
              'engineer',
              'admin',
              'product_engineer',
              'team_lead',
              'pm',
              'project_manager',
            ]}
          >
            <EngineerDashboard />
          </ProtectedRoute>
        }
      />

      {/* QC Dashboard (QC & QC Reviewer Only) */}
      <Route
        path="/dashboard/qc"
        element={
          <ProtectedRoute
            allowedRoles={['qc', 'qc_reviewer']}
          >
            <QCDashboard />
          </ProtectedRoute>
        }
      />

      {/* Client Dashboard: 1:1 Figma Clients Portal */}
      <Route
        path="/dashboard/client"
        element={
          <ProtectedRoute>
            <ClientDashboard />
          </ProtectedRoute>
        }
      />

      {/* Unified 5-Tab Project Workspace for ALL Authenticated Roles */}
      <Route
        path="/projects/:projectId/workspace"
        element={
          <ProtectedRoute>
            <ProjectWorkspace />
          </ProtectedRoute>
        }
      />

      {/* Full-Page Work Order Detail Workspace (Engineers get the strict 6-tab EngineerWorkOrderDetail) */}
      <Route
        path="/projects/:projectId/work-orders/:workOrderId"
        element={
          <ProtectedRoute>
            {(tokenManager.getUserRole() || '').toLowerCase() === 'engineer' ? (
              <EngineerWorkOrderDetail />
            ) : (
              <WorkOrderDetailPage />
            )}
          </ProtectedRoute>
        }
      />

      {/* Direct Phase 5 6-Tab Engineer Work Order Workspace Route */}
      <Route
        path="/engineer/work-orders/:workOrderId"
        element={
          <ProtectedRoute
            allowedRoles={[
              'engineer',
              'admin',
              'product_engineer',
              'team_lead',
              'pm',
              'project_manager',
            ]}
          >
            <EngineerWorkOrderDetail />
          </ProtectedRoute>
        }
      />

      {/* Unified Calendar (Team Leave, Project & Work Order Deadlines, Public Holidays) */}
      <Route
        path="/dashboard/calendar"
        element={
          <ProtectedRoute>
            <CalendarPage />
          </ProtectedRoute>
        }
      />

      {/* Company & Project Documents Center */}
      <Route
        path="/dashboard/documents"
        element={
          <ProtectedRoute allowedRoles={INTERNAL_EMPLOYEE_ROLES}>
            <DocumentsPage />
          </ProtectedRoute>
        }
      />

      {/* HR Organization Teams Management */}
      <Route
        path="/dashboard/hr/teams"
        element={
          <ProtectedRoute allowedRoles={['hr', 'admin']}>
            <HRTeamsPage />
          </ProtectedRoute>
        }
      />

      {/* QC Grading Formula Settings */}
      <Route
        path="/dashboard/qc/formula-settings"
        element={
          <ProtectedRoute allowedRoles={['qc', 'qc_reviewer', 'admin']}>
            <QCFormulaSettingsPage />
          </ProtectedRoute>
        }
      />

      {/* Dedicated Employee Self-Service Portal Routes (/dashboard/employee/*) */}
      <Route
        path="/dashboard/employee"
        element={
          <ProtectedRoute allowedRoles={INTERNAL_EMPLOYEE_ROLES}>
            <EmployeeDashboard />
          </ProtectedRoute>
        }
      />
      <Route
        path="/dashboard/employee/attendance"
        element={
          <ProtectedRoute allowedRoles={INTERNAL_EMPLOYEE_ROLES}>
            <AttendancePage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/dashboard/employee/leave"
        element={
          <ProtectedRoute allowedRoles={INTERNAL_EMPLOYEE_ROLES}>
            <LeavePage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/dashboard/employee/worklogs"
        element={
          <ProtectedRoute allowedRoles={['engineer', 'user', 'qc_reviewer', 'qc', 'team_lead', 'project_manager', 'pm', 'product_engineer']}>
            <DailyWorklogPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/dashboard/employee/kpi"
        element={
          <ProtectedRoute allowedRoles={INTERNAL_EMPLOYEE_ROLES}>
            <HRKpiPage />
          </ProtectedRoute>
        }
      />

      {/* Learning Center (Internal Employee Roles Only) */}
      <Route
        path="/dashboard/learning"
        element={
          <ProtectedRoute allowedRoles={INTERNAL_EMPLOYEE_ROLES}>
            <LearningCenterPage />
          </ProtectedRoute>
        }
      />

      {/* Isolated HR Dashboard (HR Portal Only; Admin is redirected to /dashboard/admin) */}
      <Route
        path="/dashboard/hr"
        element={
          <ProtectedRoute allowedRoles={['HR']}>
            <HRDashboardPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/dashboard/hr/attendance"
        element={
          <ProtectedRoute>
            <AttendancePage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/dashboard/hr/leave"
        element={
          <ProtectedRoute>
            <LeavePage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/dashboard/hr/worklogs"
        element={
          <ProtectedRoute allowedRoles={['engineer', 'user', 'qc_reviewer', 'qc', 'team_lead', 'project_manager', 'pm', 'product_engineer']}>
            <DailyWorklogPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/dashboard/hr/kpi"
        element={
          <ProtectedRoute allowedRoles={INTERNAL_EMPLOYEE_ROLES}>
            <HRKpiPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/dashboard/hr/kpi-settings"
        element={
          <ProtectedRoute allowedRoles={['HR', 'ADMIN']}>
            <KpiSettingsPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/dashboard/hr/reports"
        element={
          <ProtectedRoute allowedRoles={['admin', 'hr']}>
            <HRReportsPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/dashboard/hr/people"
        element={
          <ProtectedRoute allowedRoles={['admin', 'hr']}>
            <PeoplePage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/dashboard/hr/hierarchy"
        element={
          <ProtectedRoute allowedRoles={['admin', 'hr']}>
            <HierarchyPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/dashboard/profile"
        element={
          <ProtectedRoute>
            <ProfilePage />
          </ProtectedRoute>
        }
      />

      {/* Social & Collaboration Routes (Phase 14 Role-Based Access Control) */}
      <Route
        path="/dashboard/collaboration/team-connect"
        element={
          <ProtectedRoute allowedRoles={INTERNAL_EMPLOYEE_ROLES}>
            <TeamConnectPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/dashboard/collaboration/spotlight"
        element={
          <ProtectedRoute allowedRoles={SPOTLIGHT_ALLOWED_ROLES}>
            <SpotlightPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/dashboard/collaboration/moments"
        element={
          <ProtectedRoute allowedRoles={INTERNAL_EMPLOYEE_ROLES}>
            <MomentsPage />
          </ProtectedRoute>
        }
      />

      {/* Dashboard Root Redirection */}
      <Route
        path="/dashboard"
        element={
          <ProtectedRoute>
            <DashboardRedirect />
          </ProtectedRoute>
        }
      />

        {/* Fallback */}
        <Route path="*" element={<Navigate to="/auth/login" replace />} />
      </Routes>
      <Suspense fallback={null}>
        <QuadeAiPetChatbot />
      </Suspense>
    </Suspense>
  );
}
